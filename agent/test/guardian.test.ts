import { describe, it, expect } from "vitest";
import { step, DEFAULTS } from "../src/guardian/policy.js";
import type { EvidenceVerdict, Observation } from "../src/guardian/types.js";

function obs(p: Partial<Observation> = {}): Observation {
  return {
    nowMs: 10_000_000,
    currentScheme: "wots-xmss-keccak",
    rollingGasPerSig: 100_000,
    pendingSigs: 0,
    oldestPendingMs: 0,
    leavesUsed: 0,
    leavesTotal: 1024,
    aggregateVerifyFailed: false,
    evidence: [],
    humanReset: false,
    ...p,
  };
}

const COLD = 0; // lastMigrationMs far in the past -> cooldown elapsed

// A CIRG-grade, corroborated, practical downgrade of the current scheme (SIMULATED in the demo).
const downgrade: EvidenceVerdict[] = [
  { id: "e1", source: "cirg", provenance: "cirg", scheme: "wots-xmss-keccak", direction: "lowers", practical: true },
  { id: "e2", source: "lattice-list", provenance: "peer-reviewed", scheme: "wots-xmss-keccak", direction: "lowers", practical: true },
];

describe("guardian policy", () => {
  it("routes direct under the gas threshold (NORMAL)", () => {
    const d = step("NORMAL", obs({ rollingGasPerSig: 100_000 }), COLD);
    expect(d.to).toBe("NORMAL");
    expect(d.actions).toContainEqual({ kind: "route", via: "direct" });
  });

  it("aggregates over the gas threshold (AGGREGATING, route pool)", () => {
    const d = step("NORMAL", obs({ rollingGasPerSig: 400_000 }), COLD);
    expect(d.to).toBe("AGGREGATING");
    expect(d.actions).toContainEqual({ kind: "route", via: "pool" });
  });

  it("flags a flush once the batch is full or stale", () => {
    const d = step("AGGREGATING", obs({ rollingGasPerSig: 400_000, pendingSigs: 20 }), COLD);
    expect(d.rule).toBe("R1:aggregate-flush");
  });

  it("migrates on a corroborated CIRG-grade downgrade once the cooldown has elapsed", () => {
    const d = step("NORMAL", obs({ evidence: downgrade }), COLD);
    expect(d.to).toBe("MIGRATING");
    expect(d.actions).toContainEqual({ kind: "migrate", to: "lean-sphincs" });
    expect(d.actions.some((a) => a.kind === "rotate-keys")).toBe(true);
  });

  it("does not migrate while the cooldown is active (no thrash)", () => {
    const now = 10_000_000;
    const d = step("NORMAL", obs({ nowMs: now, evidence: downgrade }), now - 1000); // 1s ago, cooldown 1h
    expect(d.to).not.toBe("MIGRATING");
  });

  it("does not migrate on a galactic (practical=false) result — the real Nov 30 CIRG statement", () => {
    const realCirg: EvidenceVerdict[] = [
      { id: "cirg1", source: "cirg", provenance: "cirg", scheme: "module-lattice", direction: "lowers", practical: false },
    ];
    const d = step("NORMAL", obs({ evidence: realCirg }), COLD);
    expect(d.to).toBe("NORMAL");
  });

  it("does not migrate on a single uncorroborated source", () => {
    const one: EvidenceVerdict[] = [
      { id: "e1", source: "cirg", provenance: "cirg", scheme: "wots-xmss-keccak", direction: "lowers", practical: true },
    ];
    const d = step("NORMAL", obs({ evidence: one }), COLD);
    expect(d.to).toBe("NORMAL");
  });

  it("goes to ALERT on aggregate verification failure, from any state", () => {
    for (const s of ["NORMAL", "AGGREGATING", "MIGRATING"] as const) {
      const d = step(s, obs({ aggregateVerifyFailed: true }), COLD);
      expect(d.to).toBe("ALERT");
      expect(d.actions).toContainEqual({ kind: "page-human", reason: "aggregate proof failed verification" });
    }
  });

  it("verification failure takes precedence over a warranted migration", () => {
    const d = step("NORMAL", obs({ aggregateVerifyFailed: true, evidence: downgrade }), COLD);
    expect(d.to).toBe("ALERT");
  });

  it("holds ALERT until an authorized human reset", () => {
    expect(step("ALERT", obs(), COLD).to).toBe("ALERT");
    expect(step("ALERT", obs({ humanReset: true }), COLD).to).toBe("NORMAL");
  });

  it("advises key rotation at the leaf margin", () => {
    const d = step("NORMAL", obs({ leavesUsed: 950, leavesTotal: 1024 }), COLD); // 7% remaining <= 10%
    expect(d.actions.some((a) => a.kind === "rotate-keys")).toBe(true);
  });

  it("uses the documented defaults", () => {
    expect(DEFAULTS.gasThreshold).toBe(300_000);
    expect(DEFAULTS.leafMarginPct).toBe(10);
  });
});
