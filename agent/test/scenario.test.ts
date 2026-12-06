import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { keccak256, toUtf8Bytes } from "ethers";
import { keygen } from "../src/crypto/xmss.js";
import { verify } from "../src/crypto/xmss.js";
import { SimulatedChain } from "../src/swarm/chain.js";
import { runScenario, DEMO_GAS, type ScenarioDeps } from "../src/swarm/scenario.js";
import { SCENARIOS } from "../src/swarm/events.js";
import { MockTreasuryAdapter } from "../src/defi/types.js";

const key = keygen(keccak256(toUtf8Bytes("scn/seed")), keccak256(toUtf8Bytes("scn/master")), 8);
const downgrade = JSON.parse(readFileSync(new URL("../src/evidence/fixtures/simulated-downgrade.json", import.meta.url), "utf8"));

function deps(): ScenarioDeps {
  let leaf = 0;
  return {
    chain: new SimulatedChain(),
    key,
    reserveLeaf: () => leaf++,
    agentAddress: "0xA6E5",
    merchant: "0x7E5F4552091A69125d5DfCb7b8C2659029395Bdf",
    gas: DEMO_GAS,
    simulatedDowngrade: downgrade,
    treasury: new MockTreasuryAdapter(400_000_000n),
  };
}

const kinds = (es: { kind: string }[]) => es.map((e) => e.kind);

describe("swarm scenarios", () => {
  it("every scenario produces a well-formed trace with a gas summary", async () => {
    for (const s of SCENARIOS) {
      const r = await runScenario(s, deps());
      expect(r.events.length).toBeGreaterThan(0);
      expect(r.gas.direct.perPaymentGas).toBeGreaterThan(0);
      for (const e of r.events) {
        expect(e.scenario).toBe(s);
        if (e.txId) expect(e.hashscan).toContain(e.txId);
        else expect(e.hashscan).toBeNull();
      }
    }
  });
  it("payment scenarios emit a real payment with a 1 HBAR amount and a verifiable bundle", async () => {
    for (const [s, state] of [["honest", "released"], ["substitute", "refunded"], ["overcharge", "refunded"]] as const) {
      const r = await runScenario(s, deps());
      expect(r.payments).toHaveLength(1);
      const p = r.payments![0];
      expect(p.amountTinybar).toBe(100_000_000); // 1 HBAR, not 0.001
      expect(p.state).toBe(state);
      expect(p.createdMs).toBeGreaterThan(1_700_000_000_000); // real wall-clock, not the BASE constant
      expect(verify(p.verify.seed, p.verify.root, p.verify.message, { leaf: p.verify.leaf, sig: p.verify.sig, path: p.verify.path })).toBe(true);
    }
  });

  it("non-payment scenarios emit no payments", async () => {
    for (const s of ["cirg_downgrade", "aggregator_fraud", "treasury_rebalance"] as const) {
      const r = await runScenario(s, deps());
      expect(r.payments ?? []).toHaveLength(0);
    }
  });


  it("honest: locks, endorses, releases directly", async () => {
    const r = await runScenario("honest", deps());
    expect(kinds(r.events)).toEqual(["guardian", "lock", "sign", "release-direct"]);
    expect(r.events.every((e) => e.guardianState === "NORMAL")).toBe(true);
  });

  it("substitute and overcharge refund and slash", async () => {
    for (const s of ["substitute", "overcharge"] as const) {
      const r = await runScenario(s, deps());
      expect(kinds(r.events)).toContain("refund");
      expect(kinds(r.events)).toContain("slash");
    }
  });

  it("cirg_downgrade drives the guardian to MIGRATING with a simulated trigger", async () => {
    const r = await runScenario("cirg_downgrade", deps());
    expect(r.events.some((e) => e.kind === "migrate" && e.simulated)).toBe(true);
    expect(r.events.at(-1)!.guardianState).toBe("MIGRATING");
  });

  it("aggregator_fraud posts a batch, is challenged, and is slashed", async () => {
    const r = await runScenario("aggregator_fraud", deps());
    expect(kinds(r.events)).toEqual(["guardian", "batch-post", "challenge", "slash"]);
    expect(r.events[0].guardianState).toBe("AGGREGATING");
  });

  it("treasury_rebalance supplies idle then unwinds on migration with a PQ-endorsed approval", async () => {
    const r = await runScenario("treasury_rebalance", deps());
    const treasury = r.events.filter((e) => e.kind === "treasury");
    expect(treasury.some((e) => e.detail?.op === "deposit")).toBe(true);
    expect(treasury.some((e) => e.detail?.op === "withdraw")).toBe(true);
    expect(treasury.find((e) => e.detail?.op === "deposit")!.simulated).toBe(true); // Bonzo testnet deposit is modeled, not confirmed
    expect(treasury.some((e) => typeof e.detail?.approvalLeaf === "number")).toBe(true); // above-cap unwind needs approval
    expect(r.events.at(-1)!.guardianState).toBe("MIGRATING");
  });
});
