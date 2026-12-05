import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { verify } from "../src/crypto/xmss.js";
import { node } from "../src/crypto/wots.js";
import { sigHashOf, claimLeaf } from "../src/crypto/merkle.js";
import { buildSnapshot } from "../src/swarm/snapshot.js";
import type { RawFeedItem } from "../src/evidence/feed.js";

const load = (n: string): RawFeedItem[] =>
  JSON.parse(readFileSync(new URL(`../src/evidence/fixtures/${n}`, import.meta.url), "utf8"));

function rootFromProof(leafHash: string, index: number, proof: string[]): string {
  let n = leafHash;
  let idx = index;
  for (const sib of proof) { n = (idx & 1) === 0 ? node(n, sib) : node(sib, n); idx >>= 1; }
  return n;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function snap(): any {
  return buildSnapshot({
    mode: "REPLAY",
    deployment: { hcsTopicId: null, contracts: { Escrow: "0xabc" }, mirrorBase: "https://m" },
    cirgFixture: load("cirg-statement-1.json"),
    downgradeFixture: load("simulated-downgrade.json"),
  });
}

describe("roster snapshot", () => {
  it("has the roster, guardian trace and evidence the UI needs", () => {
    const s = snap();
    expect(s.agents.length).toBeGreaterThan(0);
    expect(s.merchants.some((m: { honest: boolean }) => !m.honest)).toBe(true);
    expect(s.payments.length).toBeGreaterThan(0);
    expect(s.guardian.trace.length).toBeGreaterThanOrEqual(4);
    expect(s.evidence.length).toBeGreaterThanOrEqual(2);
    expect(s.status.mode).toBe("REPLAY");
    expect(s.deployment.contracts.Escrow).toBe("0xabc");
  }, 60_000);

  it("guardian trace migrates only on the simulated downgrade, not the real CIRG statement", () => {
    const s = snap();
    const migrate = s.guardian.trace.find((t: { to: string }) => t.to === "MIGRATING");
    expect(migrate.simulated).toBe(true);
    expect(s.guardian.state).toBe("MIGRATING");
  }, 60_000);

  it("every payment's WOTS+ bundle verifies; pooled payments' inclusion reconstructs the claims root", () => {
    const s = snap();
    for (const p of s.payments) {
      const v = p.verify;
      expect(verify(v.seed, v.root, v.message, { leaf: v.leaf, sig: v.sig, path: v.path })).toBe(true);
      if (v.pool) {
        const leafHash = claimLeaf(v.leaf, v.message, sigHashOf(v.sig, v.path));
        expect(rootFromProof(leafHash, v.pool.index, v.pool.proof)).toBe(v.pool.claimsRoot);
      }
    }
  }, 60_000);
});
