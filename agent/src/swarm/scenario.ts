// Scenario engine. Composes the real guardian policy, evidence grading, WOTS+/XMSS signer and the
// aggregator against a ChainAdapter to run each demo scenario end to end, emitting the RunEvent trace the
// dashboard renders (docs/API.md §4). Works identically on SimulatedChain (offline, for tests and
// replay.json) and on the live ethers/HCS adapter the runner supplies.
import { keccak256, toUtf8Bytes, AbiCoder } from "ethers";
import type { XmssKey } from "../crypto/xmss.js";
import { signLeaf } from "../crypto/xmss.js";
import { Aggregator } from "../aggregator/aggregator.js";
import { step, DEFAULTS, type PolicyConfig } from "../guardian/policy.js";
import { grade } from "../evidence/feed.js";
import { migrationWarranted } from "../evidence/grade.js";
import { decideTreasury } from "../defi/treasuryPolicy.js";
import type { TreasuryAdapter } from "../defi/types.js";
import type { GuardianState, Observation } from "../guardian/types.js";
import type { ChainAdapter } from "./chain.js";
import type { GasSummary, RunEvent, RunResult, Scenario } from "./events.js";

export interface ScenarioDeps {
  chain: ChainAdapter;
  key: XmssKey;
  reserveLeaf: () => number;
  agentAddress: string;
  merchant: string;
  gas: GasSummary;
  simulatedDowngrade: unknown[]; // raw evidence feed items (SIMULATED fixture) for cirg_downgrade
  guardianCfg?: PolicyConfig;
  // Live path only: produce the merchant's ECDSA signatures. Omitted on SimulatedChain (sent as "0x").
  signPrice?: (requestDigest: string, maxPrice: bigint) => Promise<string>;
  signServed?: (id: string, servedDigest: string) => Promise<string>;
  signCharge?: (id: string, charged: bigint) => Promise<string>;
  treasury?: TreasuryAdapter; // required for the treasury_rebalance scenario
}

class Trace {
  private events: RunEvent[] = [];
  private t = 0;
  constructor(private readonly scenario: Scenario, private readonly simulated: boolean) {}
  push(e: Omit<RunEvent, "t" | "scenario">): void {
    this.t += 400;
    this.events.push({ t: this.t, scenario: this.scenario, ...e });
  }
  all(): RunEvent[] { return this.events; }
}

function baseObs(nowMs: number, scheme: Observation["currentScheme"]): Observation {
  return {
    nowMs, currentScheme: scheme, rollingGasPerSig: 100_000, pendingSigs: 0, oldestPendingMs: 0,
    leavesUsed: 0, leavesTotal: 1024, aggregateVerifyFailed: false, evidence: [], humanReset: false,
  };
}

export async function runScenario(name: Scenario, deps: ScenarioDeps): Promise<RunResult> {
  const cfg = deps.guardianCfg ?? DEFAULTS;
  const tr = new Trace(name, deps.chain.simulated);
  const scheme = "wots-xmss-keccak" as const;
  let state: GuardianState = "NORMAL";

  const guardian = (obs: Observation, note: string) => {
    const d = step(state, obs, 0, cfg);
    state = d.to;
    tr.push({ kind: "guardian", simulated: false, guardianState: state, rule: d.rule, txId: null, hashscan: null, summary: note });
    return d;
  };

  if (name === "honest" || name === "substitute" || name === "overcharge") {
    guardian(baseObs(Date.now(), scheme), "gas below threshold: route payments directly");
    const requestDigest = keccak256(toUtf8Bytes(`req/${name}`));
    const priceSig = deps.signPrice ? await deps.signPrice(requestDigest, 1000n) : "0x";
    const locked = await deps.chain.lock({
      merchant: deps.merchant, requestDigest, maxPrice: 1000n, deadline: Math.floor(Date.now() / 1000) + 86400,
      priceSig, amountTinybar: 100_000_000n,
    });
    tr.push({ kind: "lock", simulated: deps.chain.simulated, guardianState: state, rule: null, txId: locked.txId, hashscan: locked.hashscan, summary: `agent escrowed payment, bound to request ${requestDigest.slice(0, 10)}` });

    if (name === "honest") {
      const leaf = deps.reserveLeaf();
      const s = signLeaf(deps.key, leaf, locked.id);
      tr.push({ kind: "sign", simulated: false, guardianState: state, rule: null, txId: null, hashscan: null, summary: `agent endorsed the payment with one-time leaf ${leaf}` });
      const r = await deps.chain.releaseDirect({ id: locked.id, leaf, sig: s.sig, path: s.path });
      tr.push({ kind: "release-direct", simulated: deps.chain.simulated, guardianState: state, rule: null, txId: r.txId, hashscan: r.hashscan, summary: "endorsement verified on-chain; payment released to merchant" });
    } else if (name === "substitute") {
      const servedDigest = keccak256(toUtf8Bytes("req/other-resource"));
      const merchantSig = deps.signServed ? await deps.signServed(locked.id, servedDigest) : "0x";
      const r = await deps.chain.proveSubstitution({ id: locked.id, servedDigest, merchantSig });
      tr.push({ kind: "refund", simulated: deps.chain.simulated, guardianState: state, rule: null, txId: r.txId, hashscan: r.hashscan, summary: "merchant served the wrong resource (I3): agent refunded, merchant bond slashed" });
      tr.push({ kind: "slash", simulated: deps.chain.simulated, guardianState: state, rule: null, txId: r.txId, hashscan: r.hashscan, summary: "merchant bond slashed to the agent" });
    } else {
      const merchantSig = deps.signCharge ? await deps.signCharge(locked.id, 1001n) : "0x";
      const r = await deps.chain.proveOvercharge({ id: locked.id, charged: 1001n, merchantSig });
      tr.push({ kind: "refund", simulated: deps.chain.simulated, guardianState: state, rule: null, txId: r.txId, hashscan: r.hashscan, summary: "merchant charged above its commitment (I2): agent refunded, merchant bond slashed" });
      tr.push({ kind: "slash", simulated: deps.chain.simulated, guardianState: state, rule: null, txId: r.txId, hashscan: r.hashscan, summary: "merchant bond slashed to the agent" });
    }
  } else if (name === "cirg_downgrade") {
    const evidence = grade(deps.simulatedDowngrade as never);
    const warranted = migrationWarranted(evidence, scheme);
    const obs = { ...baseObs(Date.now(), scheme), evidence };
    const d = guardian(obs, warranted
      ? "SIMULATED corroborated CIRG-grade downgrade of the current scheme — migration warranted"
      : "evidence does not meet the migration bar");
    if (d.to === "MIGRATING") {
      const mig = d.actions.find((a) => a.kind === "migrate");
      const to = mig && mig.kind === "migrate" ? mig.to : "lean-sphincs";
      tr.push({ kind: "migrate", simulated: true, guardianState: state, rule: "R2:migrate", txId: null, hashscan: null, summary: `migrating signature scheme to ${to} (SIMULATED trigger)` });
      tr.push({ kind: "rotate", simulated: true, guardianState: state, rule: null, txId: null, hashscan: null, summary: "rotating to a fresh key epoch for the new scheme" });
    }
  } else if (name === "aggregator_fraud") {
    guardian({ ...baseObs(Date.now(), scheme), rollingGasPerSig: 450_000 }, "gas above threshold: route through the aggregation pool");
    const agg = new Aggregator({ minFlush: 1, maxWaitMs: 0 });
    const good = signLeaf(deps.key, deps.reserveLeaf(), keccak256(toUtf8Bytes("pay/good")));
    agg.add({ agent: deps.agentAddress, leaf: good.leaf, message: keccak256(toUtf8Bytes("pay/good")), sig: good.sig, path: good.path });
    const bad = signLeaf(deps.key, deps.reserveLeaf(), keccak256(toUtf8Bytes("pay/bad")));
    const tampered = bad.sig.slice();
    tampered[0] = keccak256(toUtf8Bytes("tampered")); // aggregator commits an invalid claim
    agg.add({ agent: deps.agentAddress, leaf: bad.leaf, message: keccak256(toUtf8Bytes("pay/bad")), sig: tampered, path: bad.path });
    const batch = agg.build();
    const posted = await deps.chain.postBatch({ claimsRoot: batch.claimsRoot, count: batch.count, proofDigest: batch.proofDigest });
    tr.push({ kind: "batch-post", simulated: deps.chain.simulated, guardianState: state, rule: null, txId: posted.txId, hashscan: posted.hashscan, summary: `aggregator posted a ${batch.count}-claim batch, root ${batch.claimsRoot.slice(0, 10)}` });
    const fraud = batch.claims[1];
    const ch = await deps.chain.challenge({ batchId: posted.batchId, claimIndex: fraud.index, claimBytes: fraud.claimBytes, inclusion: fraud.inclusion, signatureBytes: fraud.signatureBytes });
    tr.push({ kind: "challenge", simulated: deps.chain.simulated, guardianState: state, rule: null, txId: ch.txId, hashscan: ch.hashscan, summary: `challenger revealed the invalid committed signature for claim ${fraud.index}` });
    tr.push({ kind: "slash", simulated: deps.chain.simulated, guardianState: state, rule: null, txId: ch.txId, hashscan: ch.hashscan, summary: "aggregator bond slashed to the challenger" });
  } else if (name === "treasury_rebalance") {
    const treasury = deps.treasury;
    if (!treasury) throw new Error("treasury adapter required for treasury_rebalance");

    // NORMAL: supply the idle surplus above the floor to earn yield.
    guardian({ ...baseObs(Date.now(), scheme), rollingGasPerSig: 100_000 }, "idle balance above floor — supply to Bonzo");
    const idle = 300_000_000n; // 3 HBAR idle (SIMULATED balance)
    const dep = decideTreasury("NORMAL", { idleTinybar: idle, suppliedTinybar: await treasury.supplied() });
    if (dep?.op === "deposit") {
      const r = await treasury.deposit(dep.amountTinybar);
      tr.push({ kind: "treasury", simulated: deps.chain.simulated, guardianState: state, rule: null, txId: r.txId, hashscan: r.hashscan, summary: `supplied ${dep.amountTinybar} tinybar to ${treasury.protocol}`, detail: { op: "deposit", amountTinybar: dep.amountTinybar.toString() } });
    }

    // MIGRATING: a SIMULATED downgrade unwinds the whole position.
    const d = guardian({ ...baseObs(Date.now(), scheme), evidence: grade(deps.simulatedDowngrade as never) }, "SIMULATED downgrade — unwind treasury exposure");
    if (d.to === "MIGRATING") {
      const wd = decideTreasury("MIGRATING", { idleTinybar: 0n, suppliedTinybar: await treasury.supplied() });
      if (wd?.op === "withdraw") {
        if (wd.needsApproval) {
          const leaf = deps.reserveLeaf();
          const digest = keccak256(AbiCoder.defaultAbiCoder().encode(["string", "string", "uint256", "uint256"], ["0xgeez/treasury/v1", wd.op, wd.amountTinybar, leaf]));
          signLeaf(deps.key, leaf, digest); // WOTS+ approval over the action, recorded on HCS by the runner
          tr.push({ kind: "treasury", simulated: true, guardianState: state, rule: null, txId: null, hashscan: null, summary: `above-cap withdraw: PQ-endorsed (WOTS) approval recorded on HCS (leaf ${leaf})`, detail: { approvalLeaf: leaf, digest } });
        }
        const r = await treasury.withdraw(wd.amountTinybar);
        tr.push({ kind: "treasury", simulated: deps.chain.simulated, guardianState: state, rule: null, txId: r.txId, hashscan: r.hashscan, summary: `unwound ${wd.amountTinybar} tinybar from ${treasury.protocol}`, detail: { op: "withdraw", amountTinybar: wd.amountTinybar.toString() } });
      }
    }
  }

  return {
    label: deps.chain.simulated ? "REPLAY" : "LIVE",
    recordedAtIso: new Date().toISOString(),
    network: "hedera-testnet",
    gas: deps.gas,
    events: tr.all(),
  };
}

export const DEMO_GAS: GasSummary = {
  direct: { perPaymentGas: 108_000, samples: 1000 }, // measured median, keccak WOTS+ verify (bench/results/gas-wots.json)
  pool: { perPaymentGas: 2_742, batchSize: 64, samples: 1000 }, // measured amortized at N=64 (~62x, bench/results/cost-curve.json)
};
