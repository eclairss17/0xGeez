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
import { endorseDigest } from "../crypto/endorse.js";
import type { DualSigner, DualEndorsement } from "../crypto/dualSigner.js";
import { buildAndWatch } from "../watcher/dualBatch.js";
import type { TreasuryAdapter } from "../defi/types.js";
import type { GuardianState, Observation } from "../guardian/types.js";
import type { ChainAdapter } from "./chain.js";
import type { GasSummary, RunEvent, RunResult, Scenario, PaymentRecord } from "./events.js";

export interface ScenarioDeps {
  chain: ChainAdapter;
  key: XmssKey;
  reserveLeaf: () => number;
  agentAddress: string;
  merchant: string;
  gas: GasSummary;
  simulatedDowngrade: unknown[]; // raw evidence feed items (SIMULATED fixture) for cirg_downgrade
  cirgEvidence?: unknown[];      // raw real CIRG feed items (no migration) for cirg_downgrade
  guardianCfg?: PolicyConfig;
  // Live path only: produce the merchant's ECDSA signatures. Omitted on SimulatedChain (sent as "0x").
  signPrice?: (requestDigest: string, maxPrice: bigint) => Promise<string>;
  signServed?: (id: string, servedDigest: string) => Promise<string>;
  signCharge?: (id: string, charged: bigint) => Promise<string>;
  treasury?: TreasuryAdapter; // required for the treasury_rebalance scenario
  dualSigner?: DualSigner;    // required for payment scenarios: dual-signs the endorse digest e
  escrowAddr?: string;        // escrow address bound into e (defaults to a demo address off-chain)
  storeProof?: (batchId: number, payload: { proofBase64: string; proofSha256: string; n: number; proveMs: number }) => Promise<void>;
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

  const guardian = (obs: Observation, note: string, simulated = false) => {
    const d = step(state, obs, 0, cfg);
    state = d.to;
    tr.push({ kind: "guardian", simulated, guardianState: state, rule: d.rule, txId: null, hashscan: null, summary: note });
    return d;
  };

  const DEMO_ESCROW = deps.escrowAddr ?? "0x0000000000000000000000000000000000000001";
  const endorsements: DualEndorsement[] = [];
  const payments: PaymentRecord[] = [];
  let nonce = 0;
  // `verifiedOnChain`: Escrow.releaseDirect verifies the WOTS+ signature over the payment id itself, so the
  // direct-release path must endorse exactly that id (both tiers sign the same 32 bytes).
  const endorse = async (paymentId: string, requestDigest: string, amount: bigint, verifiedOnChain = false): Promise<{ wots: { leaf: number; sig: string[]; path: string[] }; leanLeaf?: number; e: string }> => {
    const e = verifiedOnChain ? paymentId : endorseDigest(296, DEMO_ESCROW, paymentId, requestDigest, amount, nonce++);
    if (deps.dualSigner) {
      const d = await deps.dualSigner.endorse(e);
      endorsements.push(d);
      return { wots: d.wots, leanLeaf: d.lean.leaf, e };
    }
    const leaf = deps.reserveLeaf();
    const s = signLeaf(deps.key, leaf, e);
    return { wots: { leaf, sig: s.sig, path: s.path }, e };
  };
  // Record a real payment with a verify bundle (seed/root are the agent key the signature is under).
  const recordPayment = (d: { wots: { leaf: number; sig: string[]; path: string[] }; e: string }, state: PaymentRecord["state"], hashscanUrl: string | null) => {
    payments.push({
      id: d.e, agentId: deps.agentAddress, merchantId: deps.merchant,
      amountTinybar: 100_000_000, createdMs: Date.now(), state, route: "direct", leaf: d.wots.leaf, hashscanUrl,
      verify: { seed: deps.key.seed, root: deps.key.root, message: d.e, leaf: d.wots.leaf, sig: d.wots.sig, path: d.wots.path },
    });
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
      const d = await endorse(locked.id, requestDigest, 100_000_000n, true);
      tr.push({ kind: "sign", simulated: false, guardianState: state, rule: null, txId: null, hashscan: null, summary: d.leanLeaf !== undefined ? `agent dual-endorsed the payment (WOTS+ leaf ${d.wots.leaf}, leanXMSS leaf ${d.leanLeaf})` : `agent endorsed the payment (WOTS+ leaf ${d.wots.leaf})`, detail: { wotsLeaf: d.wots.leaf, leanLeaf: d.leanLeaf, dual: d.leanLeaf !== undefined } });
      const r = await deps.chain.releaseDirect({ id: locked.id, leaf: d.wots.leaf, sig: d.wots.sig, path: d.wots.path });
      tr.push({ kind: "release-direct", simulated: deps.chain.simulated, guardianState: state, rule: null, txId: r.txId, hashscan: r.hashscan, summary: "endorsement verified on-chain; payment released to merchant" });
      recordPayment(d, "released", r.hashscan);
    } else if (name === "substitute") {
      const d = await endorse(locked.id, requestDigest, 100_000_000n);
      tr.push({ kind: "sign", simulated: false, guardianState: state, rule: null, txId: null, hashscan: null, summary: `agent endorsed the payment (WOTS+ leaf ${d.wots.leaf}${d.leanLeaf !== undefined ? `, leanXMSS leaf ${d.leanLeaf}` : ""})`, detail: { wotsLeaf: d.wots.leaf, leanLeaf: d.leanLeaf, dual: d.leanLeaf !== undefined } });
      const servedDigest = keccak256(toUtf8Bytes("req/other-resource"));
      const merchantSig = deps.signServed ? await deps.signServed(locked.id, servedDigest) : "0x";
      const r = await deps.chain.proveSubstitution({ id: locked.id, servedDigest, merchantSig });
      tr.push({ kind: "refund", simulated: deps.chain.simulated, guardianState: state, rule: null, txId: r.txId, hashscan: r.hashscan, summary: "merchant served the wrong resource (I3): agent refunded, merchant bond slashed" });
      tr.push({ kind: "slash", simulated: deps.chain.simulated, guardianState: state, rule: null, txId: r.txId, hashscan: r.hashscan, summary: "merchant bond slashed to the agent" });
      recordPayment(d, "refunded", r.hashscan);
    } else {
      const d = await endorse(locked.id, requestDigest, 100_000_000n);
      tr.push({ kind: "sign", simulated: false, guardianState: state, rule: null, txId: null, hashscan: null, summary: `agent endorsed the payment (WOTS+ leaf ${d.wots.leaf}${d.leanLeaf !== undefined ? `, leanXMSS leaf ${d.leanLeaf}` : ""})`, detail: { wotsLeaf: d.wots.leaf, leanLeaf: d.leanLeaf, dual: d.leanLeaf !== undefined } });
      const merchantSig = deps.signCharge ? await deps.signCharge(locked.id, 1001n) : "0x";
      const r = await deps.chain.proveOvercharge({ id: locked.id, charged: 1001n, merchantSig });
      tr.push({ kind: "refund", simulated: deps.chain.simulated, guardianState: state, rule: null, txId: r.txId, hashscan: r.hashscan, summary: "merchant charged above its commitment (I2): agent refunded, merchant bond slashed" });
      tr.push({ kind: "slash", simulated: deps.chain.simulated, guardianState: state, rule: null, txId: r.txId, hashscan: r.hashscan, summary: "merchant bond slashed to the agent" });
      recordPayment(d, "refunded", r.hashscan);
    }
  } else if (name === "cirg_downgrade") {
    // Real CIRG Statement 1 (galactic, not practically exploitable): guardian holds, no migration.
    const cirg = grade((deps.cirgEvidence ?? []) as never);
    guardian({ ...baseObs(Date.now(), scheme), evidence: cirg }, "real CIRG Statement 1 is galactic (not practically exploitable) — hold scheme, no migration", false);
    // SIMULATED corroborated downgrade of the current scheme: migration warranted.
    const evidence = grade(deps.simulatedDowngrade as never);
    const warranted = migrationWarranted(evidence, scheme);
    const obs = { ...baseObs(Date.now(), scheme), evidence };
    const d = guardian(obs, warranted
      ? "SIMULATED corroborated CIRG-grade downgrade of the current scheme — migration warranted"
      : "evidence does not meet the migration bar", true);
    if (d.to === "MIGRATING") {
      const mig = d.actions.find((a) => a.kind === "migrate");
      const to = mig && mig.kind === "migrate" ? mig.to : "lean-sphincs";
      tr.push({ kind: "migrate", simulated: true, guardianState: state, rule: "R2:migrate", txId: null, hashscan: null, summary: `migrating signature scheme to ${to} (SIMULATED trigger)` });
      tr.push({ kind: "rotate", simulated: true, guardianState: state, rule: null, txId: null, hashscan: null, summary: "rotating to a fresh key epoch for the new scheme" });
    }
  } else if (name === "aggregator_fraud") {
    guardian({ ...baseObs(Date.now(), scheme), rollingGasPerSig: 450_000 }, "gas above threshold: route through the aggregation pool");
    await endorse(keccak256(toUtf8Bytes("pay/agg-1")), keccak256(toUtf8Bytes("req/agg")), 100_000_000n);
    await endorse(keccak256(toUtf8Bytes("pay/agg-2")), keccak256(toUtf8Bytes("req/agg")), 100_000_000n);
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
      let r: { txId: string | null; hashscan: string | null };
      try { r = await treasury.deposit(dep.amountTinybar); }
      catch (e) { // Bonzo testnet reverts deposits: record it and continue SIMULATED rather than failing the job
        r = { txId: null, hashscan: null };
        tr.push({ kind: "treasury", simulated: true, guardianState: state, rule: null, txId: null, hashscan: null, summary: `Bonzo testnet deposit reverted (${String((e as Error).message).slice(0, 80)}); continuing SIMULATED`, detail: { op: "deposit-reverted" } });
      }
      const realDep = typeof r.txId === "string" && r.txId.startsWith("0x");
      tr.push({ kind: "treasury", simulated: !realDep, guardianState: state, rule: null, txId: r.txId, hashscan: r.hashscan,
        summary: realDep ? `supplied ${dep.amountTinybar} tinybar to ${treasury.protocol}` : `modeled supply of ${dep.amountTinybar} tinybar to ${treasury.protocol} (testnet deposit reverts — not executed)`,
        detail: { op: "deposit", amountTinybar: dep.amountTinybar.toString() } });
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
        const realWd = typeof r.txId === "string" && r.txId.startsWith("0x");
        tr.push({ kind: "treasury", simulated: !realWd, guardianState: state, rule: null, txId: r.txId, hashscan: r.hashscan,
          summary: realWd ? `unwound ${wd.amountTinybar} tinybar from ${treasury.protocol}` : `modeled unwind of ${wd.amountTinybar} tinybar from ${treasury.protocol} (not executed)`,
          detail: { op: "withdraw", amountTinybar: wd.amountTinybar.toString() } });
      }
    }
  }

  if (endorsements.length > 0 && deps.dualSigner) {
    const batchId = 1;
    const { batch, watcher } = await buildAndWatch(batchId, deps.agentAddress, endorsements);
    if (watcher.ok) {
      tr.push({ kind: "batch-post", simulated: deps.chain.simulated, guardianState: state, rule: null, txId: null, hashscan: null, summary: `leanVM proof over ${watcher.n} dual endorsements verified (${watcher.proofSha256.slice(0, 18)}…)`, detail: { proofSha256: watcher.proofSha256, n: watcher.n, proveMs: watcher.proveMs, claimsRoot: batch.claimsRoot } });
      await deps.storeProof?.(batchId, { proofBase64: watcher.proofBase64, proofSha256: watcher.proofSha256, n: watcher.n, proveMs: watcher.proveMs });
    } else {
      tr.push({ kind: "guardian", simulated: false, guardianState: "ALERT", rule: "R3:verify-failed", txId: null, hashscan: null, summary: "leanVM batch verification failed — guardian ALERT" });
    }
  }

  return {
    label: deps.chain.simulated ? "REPLAY" : "LIVE",
    recordedAtIso: new Date().toISOString(),
    network: "hedera-testnet",
    gas: deps.gas,
    events: tr.all(),
    payments,
  };
}

export const DEMO_GAS: GasSummary = {
  direct: { perPaymentGas: 108_000, samples: 1000 }, // measured median, keccak WOTS+ verify (bench/results/gas-wots.json)
  pool: { perPaymentGas: 2_742, batchSize: 64, samples: 1000 }, // measured amortized at N=64 (~62x, bench/results/cost-curve.json)
};
