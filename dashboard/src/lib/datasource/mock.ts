import { keccak256, toUtf8Bytes } from "ethers";
import { makeKey, signPayments } from "../crypto";
import { BENCH } from "../bench";
import type {
  Agent,
  BatchProof,
  DataSource,
  EvidenceItem,
  GuardianSnapshot,
  Merchant,
  Payment,
  ScenarioName,
  ScenarioRun,
  ScenarioStep,
  Snapshot,
  VerifyBundle,
} from "./types";
import { hashscanTopic, hashscanTx } from "../format";

const now = () => Date.now();
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const HEX = (s: string) => keccak256(toUtf8Bytes(s));
const fakeTxId = (seed: string) => {
  const h = HEX(seed);
  return `0.0.${1000 + (parseInt(h.slice(10, 14), 16) % 9000)}@${1733300000 + (parseInt(h.slice(2, 10), 16) % 9999999)}.${parseInt(h.slice(14, 20), 16)}`;
};
const root12 = (root: string) => root.slice(0, 12);

const AGENTS: Agent[] = [
  { id: "agt-pricer", label: "pricer.agent", scheme: "wots-xmss-keccak", leavesUsed: 42, leavesTotal: 1024 },
  { id: "agt-scout", label: "scout.agent", scheme: "wots-xmss-keccak", leavesUsed: 61, leavesTotal: 1024 },
  { id: "agt-quill", label: "quill.agent", scheme: "wots-xmss-keccak", leavesUsed: 18, leavesTotal: 1024 },
  { id: "agt-atlas", label: "atlas.agent", scheme: "wots-xmss-keccak", leavesUsed: 77, leavesTotal: 1024 },
  { id: "agt-echo", label: "echo.agent", scheme: "wots-xmss-keccak", leavesUsed: 9, leavesTotal: 1024 },
];

const MERCHANTS: Merchant[] = [
  { id: "mrc-infer", label: "inference.api", honest: true, bondTinybar: 5_000_000_000 },
  { id: "mrc-data", label: "data.feed", honest: true, bondTinybar: 3_000_000_000 },
  { id: "mrc-gpu", label: "cheap.gpu", honest: false, bondTinybar: 2_000_000_000 },
];

interface PayDef {
  id: string;
  agentId: string;
  merchantId: string;
  amountTinybar: number;
  state: Payment["state"];
  route: Payment["route"];
  text: string;
  ageS: number;
  note?: string;
}

const SEED: PayDef[] = [
  { id: "pay-1001", agentId: "agt-pricer", merchantId: "mrc-infer", amountTinybar: 50_000_000, state: "released", route: "direct", text: "POST /v1/complete", ageS: 420 },
  { id: "pay-1002", agentId: "agt-scout", merchantId: "mrc-data", amountTinybar: 20_000_000, state: "released", route: "direct", text: "GET /feed/eth-usd", ageS: 360 },
  { id: "pay-1003", agentId: "agt-quill", merchantId: "mrc-infer", amountTinybar: 48_000_000, state: "released", route: "pool", text: "POST /v1/complete", ageS: 300 },
  { id: "pay-1004", agentId: "agt-atlas", merchantId: "mrc-infer", amountTinybar: 51_000_000, state: "released", route: "pool", text: "POST /v1/complete", ageS: 280 },
  { id: "pay-1005", agentId: "agt-echo", merchantId: "mrc-infer", amountTinybar: 49_000_000, state: "released", route: "pool", text: "POST /v1/complete", ageS: 260 },
  { id: "pay-1006", agentId: "agt-pricer", merchantId: "mrc-data", amountTinybar: 22_000_000, state: "locked", route: "pool", text: "GET /feed/btc-usd", ageS: 40 },
  { id: "pay-1007", agentId: "agt-scout", merchantId: "mrc-gpu", amountTinybar: 80_000_000, state: "refunded", route: "direct", text: "POST /v1/render", ageS: 150, note: "substitution caught (I3): served a different resource than paid for" },
];

export class MockDataSource implements DataSource {
  readonly kind = "mock" as const;
  private payments: Payment[] = [];
  private evidence: EvidenceItem[] = [];
  private guardian: GuardianSnapshot;
  private proofs = new Map<string, BatchProof>();
  private seq = 0;
  private busy = false;

  constructor(private live = true) {
    this.payments = this.seedPayments();
    this.evidence = this.seedEvidence();
    this.guardian = this.seedGuardian();
  }

  canRunScenarios(): boolean {
    return this.live && !this.busy;
  }

  async getSnapshot(): Promise<Snapshot> {
    const hb = this.live ? now() - 4_000 : null;
    return {
      status: {
        mode: this.live ? "LIVE" : "REPLAY",
        online: this.live,
        lastHeartbeatMs: hb,
        queueDepth: this.busy ? 1 : 0,
        network: "testnet",
        degradedReason: this.live ? null : "demo recording — connect a runner for live scenarios",
      },
      agents: AGENTS,
      merchants: MERCHANTS,
      payments: [...this.payments].sort((a, b) => b.createdMs - a.createdMs),
      guardian: { ...this.guardian, trace: [...this.guardian.trace] },
      evidence: [...this.evidence],
      deployment: {
        hcsTopicId: "0.0.4590211",
        contracts: { WotsVerifier: "0.0.4590222", Escrow: "0.0.4590233", AggregationPool: "0.0.4590244" },
        mirrorBase: "https://testnet.mirrornode.hedera.com/api/v1",
      },
    };
  }

  async getProof(batchId: string): Promise<BatchProof | null> {
    return this.proofs.get(batchId) ?? null;
  }

  // --- seed -----------------------------------------------------------------

  private registerBatch(batchId: string, indices: number[], honest: boolean, simulated = false) {
    const n = Math.max(indices.length, 1);
    const near = BENCH.agg.reduce((a, b) => (Math.abs(b.n - n) < Math.abs(a.n - n) ? b : a), BENCH.agg[0]);
    const digest = HEX(`proof/${batchId}`);
    this.proofs.set(batchId, {
      batchId,
      scheme: "lean-xmss",
      n,
      proofBytes: (near?.proofKB ?? 175) * 1024,
      sha256: digest,
      hcsMessageSha256: honest ? digest : HEX(`tampered/${batchId}`),
      proveMs: Math.round((near?.aggSec ?? 22) * 1000),
      claimIndices: indices,
      hcsUrl: hashscanTopic("0.0.4590211"),
      simulated,
    });
  }

  private seedPayments(): Payment[] {
    const t = now();
    const direct = SEED.filter((d) => d.route === "direct");
    const pooled = SEED.filter((d) => d.route === "pool");

    const directBundles = signPayments(
      makeKey("seed-direct"),
      direct.map((d, i) => ({ id: d.id, leaf: i, text: d.text })),
      false,
    );
    const poolKey = makeKey("batch-alpha");
    const poolBundles = signPayments(
      poolKey,
      pooled.map((d, i) => ({ id: d.id, leaf: i, text: d.text })),
      true,
    );
    const batchId = root12(poolKey.root);
    this.registerBatch(batchId, pooled.map((_, i) => i), true);

    const toPayment = (d: PayDef, bundle: VerifyBundle): Payment => ({
      id: d.id,
      agentId: d.agentId,
      merchantId: d.merchantId,
      amountTinybar: d.amountTinybar,
      state: d.state,
      route: d.route,
      leaf: bundle.leaf,
      createdMs: t - d.ageS * 1000,
      note: d.note,
      hashscanUrl: hashscanTx(fakeTxId(d.id)),
      batchId: d.route === "pool" ? batchId : undefined,
      verify: bundle,
    });

    return SEED.map((d) =>
      toPayment(d, (d.route === "pool" ? poolBundles : directBundles).get(d.id)!),
    );
  }

  private seedEvidence(): EvidenceItem[] {
    const t = now();
    return [
      { id: "cirg-statement-1-2026-11-30", source: "cirg.org", provenance: "cirg", scheme: "module-lattice", direction: "lowers", practical: false, simulated: false, hcsUrl: hashscanTopic("0.0.4590211"), url: "https://cirg.org/statements/1", fetchedAtMs: t - 2 * 3600_000,
        summary: "CIRG Statement 1 (2026-11-30): Anthropic's galactic quasi-polynomial quantum algorithm against Module-LWE has astronomical constants and does not threaten ML-KEM or ML-DSA at current parameters. Long-term confidence slightly reduced; no practical break." },
      { id: "anthropic-lattice-monograph", source: "anthropics/formal-math", provenance: "lean-checked", scheme: "module-lattice", direction: "lowers", practical: false, simulated: false, url: "https://github.com/anthropics/formal-math", fetchedAtMs: t - 3 * 3600_000,
        summary: "Anthropic lattice monograph (Nov 30), Lean 4 proofs in anthropics/formal-math. Quasi-polynomial algorithm for module lattices with galactic constants. Lean-checked, not a practical break." },
      { id: "ethresearch-pq-aggregation", source: "ethresear.ch", provenance: "peer-reviewed", scheme: "lean-xmss", direction: "raises", practical: false, simulated: false, url: "https://ethresear.ch/t/leanvm-xmss-aggregation", fetchedAtMs: t - 5 * 3600_000,
        summary: "ethresear.ch measurements corroborate leanVM XMSS aggregation sizes and strengthen the case for hash-based signatures as the conservative PQ fallback." },
      { id: "preprint-wots-multitarget", source: "eprint.iacr.org", provenance: "preprint", scheme: "wots-xmss-keccak", direction: "neutral", practical: false, simulated: false, url: "https://eprint.iacr.org/2026/1337", fetchedAtMs: t - 26 * 3600_000,
        summary: "Preprint revisiting multi-target attacks on WOTS+. Addressed by per-position tweakable hashing; informational only, cannot trigger a migration on its own." },
      { id: "social-panic-thread", source: "x.com", provenance: "social", scheme: "module-lattice", direction: "lowers", practical: true, simulated: false, url: "https://x.com/search?q=lattice%20broken", fetchedAtMs: t - 30 * 60_000,
        summary: "Viral thread claiming 'lattice crypto is broken'. Social-tier provenance: logged for awareness, deliberately ignored by the migration rule." },
    ];
  }

  private seedGuardian(): GuardianSnapshot {
    const t = now();
    return {
      state: "AGGREGATING",
      scheme: "wots-xmss-keccak",
      rollingGasPerSig: 318_000,
      pendingSigs: 16,
      leavesUsed: 207,
      leavesTotal: 5120,
      treasury: {
        positions: [
          { venue: "Bonzo", asset: "USDC", amountTinybar: 120_000_000_000 },
          { venue: "wallet", asset: "HBAR", amountTinybar: 45_000_000_000 },
        ],
        lastAction: { summary: "parked idle USDC into Bonzo for yield", venue: "Bonzo", ts: t - 180_000, hashscanUrl: hashscanTx(fakeTxId("treasury-seed")) },
      },
      trace: [
        { id: "tr-4", ts: t - 30_000, from: "AGGREGATING", to: "AGGREGATING", rule: "R1:aggregate-flush", inputs: { rollingGasPerSig: 318_000, gasThreshold: 300_000, pendingSigs: 16, minBatch: 15 }, hcsUrl: hashscanTopic("0.0.4590211"),
          narration: "Direct payments cost 318k gas each, over the 300k threshold, and 16 endorsements are queued. I flushed a batch through the aggregation pool." },
        { id: "tr-3", ts: t - 95_000, from: "AGGREGATING", to: "AGGREGATING", rule: "R2:hold (no migration)", inputs: { topTier: "cirg", practical: false, corroboration: 1 }, hcsUrl: hashscanTopic("0.0.4590211"),
          narration: "CIRG Statement 1 lowers long-term confidence in module-lattices but calls the attack galactic — not practical. Migration needs a practical, corroborated downgrade, so I held. We sign with hash-based WOTS+ regardless." },
        { id: "tr-2", ts: t - 240_000, from: "NORMAL", to: "AGGREGATING", rule: "R1:aggregate-fill", inputs: { rollingGasPerSig: 318_000, gasThreshold: 300_000, pendingSigs: 3 }, hcsUrl: hashscanTopic("0.0.4590211"),
          narration: "Gas per direct payment crossed the threshold. I started filling an aggregation batch." },
        { id: "tr-1", ts: t - 600_000, from: "NORMAL", to: "NORMAL", rule: "R1:direct", inputs: { rollingGasPerSig: 150_000, gasThreshold: 300_000 },
          narration: "Gas was low enough to pay each merchant directly." },
      ],
    };
  }

  // --- scenarios ------------------------------------------------------------

  async runScenario(name: ScenarioName, onStep: (run: ScenarioRun) => void): Promise<ScenarioRun> {
    this.busy = true;
    const plan = SCENARIOS[name];
    const steps: ScenarioStep[] = plan.steps.map((label) => ({ label, status: "pending" }));
    const run: ScenarioRun = { name, steps, done: false, label: this.live ? "Live on Hedera testnet" : "Replay of a recorded testnet run" };
    try {
      for (let i = 0; i < steps.length; i++) {
        steps[i].status = "active";
        onStep({ ...run, steps: [...steps] });
        await sleep(620);
        steps[i].status = plan.failAt === i ? "fail" : "done";
        if (i === steps.length - 1) steps[i].hashscanUrl = hashscanTx(fakeTxId(`${name}/${this.seq}`));
        onStep({ ...run, steps: [...steps] });
        await sleep(160);
      }
      this.applyEffect(name);
      run.done = true;
      onStep({ ...run, steps: [...steps], done: true });
      return run;
    } finally {
      this.busy = false;
    }
  }

  private applyEffect(name: ScenarioName) {
    this.seq += 1;
    const id = `pay-${2000 + this.seq}`;
    const t = now();
    const mk = (over: Partial<Payment>): Payment => ({
      id, agentId: "agt-echo", merchantId: "mrc-infer", amountTinybar: 50_000_000, state: "released",
      route: "direct", leaf: 0, createdMs: t, hashscanUrl: hashscanTx(fakeTxId(`${name}/${this.seq}`)),
      verify: signPayments(makeKey(id), [{ id, leaf: 0, text: `${name}/${this.seq}` }], false).get(id)!,
      ...over,
    });

    if (name === "honest") this.payments.push(mk({ note: "delivered as paid; escrow released" }));
    if (name === "substitute") this.payments.push(mk({ merchantId: "mrc-gpu", state: "refunded", amountTinybar: 80_000_000, note: "substitution caught (I3); merchant bond slashed" }));
    if (name === "overcharge") this.payments.push(mk({ merchantId: "mrc-gpu", state: "refunded", amountTinybar: 60_000_000, note: "overcharge caught (I2); refunded to agent" }));
    if (name === "aggregator_fraud") {
      const key = makeKey(`fraud-${this.seq}`);
      const b = signPayments(key, [{ id, leaf: 0, text: `${name}/${this.seq}` }], true).get(id)!;
      if (b.pool) b.pool.claimsRoot = HEX(`bogus-root/${this.seq}`); // inclusion will fail by design
      const bid = root12(key.root);
      this.registerBatch(bid, [0], false); // honest proof sha != HCS message -> tier-2 catch
      this.payments.push(mk({ route: "pool", state: "slashed", batchId: bid, verify: b, note: "dishonest batch claim; aggregator bond slashed after challenge" }));
      this.pushTrace({ from: "AGGREGATING", to: "AGGREGATING", rule: "R3-watch: claim challenged", inputs: { challengedClaim: true, verifierGas: 147_000, slashed: true },
        narration: "A watcher caught a batch claim that no valid signature backs. The challenge verified on-chain and the aggregator's bond was slashed. Honest payments are unaffected." });
    }
    if (name === "treasury_rebalance") {
      const moved = 30_000_000_000;
      this.guardian = {
        ...this.guardian,
        treasury: {
          positions: [
            { venue: "Bonzo", asset: "USDC", amountTinybar: 120_000_000_000 + moved },
            { venue: "wallet", asset: "HBAR", amountTinybar: 45_000_000_000 - moved },
          ],
          lastAction: { summary: "rebalanced idle HBAR → USDC on SaucerSwap, deposited to Bonzo", venue: "SaucerSwap+Bonzo", ts: t, hashscanUrl: hashscanTx(fakeTxId(`${name}/${this.seq}`)) },
        },
      };
      this.pushTrace({ from: this.guardian.state, to: this.guardian.state, rule: "R5:treasury",
        inputs: { idleHbar: true, venue: "SaucerSwap+Bonzo", action: "swap+deposit", slippageBps: 30 },
        narration: "Idle HBAR was earning nothing and gas was calm, so I swapped a slice to USDC on SaucerSwap and deposited it to Bonzo for yield. The move was PQ-endorsed and logged to HCS." });
    }
    if (name === "cirg_downgrade") {
      this.evidence = [
        { id: "sim-wots-practical-weakness", source: "cirg", provenance: "cirg", scheme: "wots-xmss-keccak", direction: "lowers", practical: true, simulated: true,
          summary: "SIMULATED — NOT REAL. Demo CIRG-style classification of a practical weakness in the deployed WOTS+/keccak parameters, to exercise the guardian's migration path." },
        { id: "sim-lean-corroboration", source: "lean-pq-security", provenance: "lean-checked", scheme: "wots-xmss-keccak", direction: "lowers", practical: true, simulated: true,
          summary: "SIMULATED — NOT REAL. Independent Lean-checked corroboration, providing the second source the migration rule requires." },
        ...this.evidence,
      ];
      this.guardian = { ...this.guardian, state: "MIGRATING", scheme: "lean-sphincs" };
      this.pushTrace({ from: "AGGREGATING", to: "MIGRATING", rule: "R2:migrate", simulated: true,
        inputs: { topTier: "cirg+lean", practical: true, corroboration: 2, from: "wots-xmss-keccak", to: "lean-sphincs" },
        narration: "A SIMULATED practical, Lean-corroborated, CIRG-grade downgrade of the current scheme fired the migration rule. I rotated signing to the hash-based alternative lean-sphincs and logged it to HCS." });
    }
  }

  private pushTrace(e: Omit<GuardianSnapshot["trace"][number], "id" | "ts" | "hcsUrl">) {
    this.guardian.trace = [{ id: `tr-${now()}`, ts: now(), hcsUrl: hashscanTopic("0.0.4590211"), ...e }, ...this.guardian.trace];
  }
}

const SCENARIOS: Record<ScenarioName, { steps: string[]; failAt?: number }> = {
  honest: { steps: ["Agent binds request digest (method, path, body, price, nonce)", "Escrow locks payment to the digest", "Merchant delivers the matching resource", "WOTS+ endorsement over the payment id", "Escrow releases funds to merchant"] },
  substitute: { steps: ["Agent binds request digest", "Escrow locks payment", "Merchant serves a different resource", "proveSubstitution (I3) submitted on-chain", "Payment refunded; merchant bond slashed"], failAt: 2 },
  overcharge: { steps: ["Merchant signs a price commitment", "Escrow locks at the committed price", "Merchant charges above the commitment", "proveOvercharge (I2) submitted on-chain", "Payment refunded to the agent"], failAt: 2 },
  cirg_downgrade: { steps: ["Inject a SIMULATED CIRG-grade downgrade", "Grade evidence: 2 independent top-tier, practical", "Guardian rule R2 fires → MIGRATING", "Rotate signing keys to lean-sphincs", "Log decision to HCS"] },
  aggregator_fraud: { steps: ["Aggregator posts a batch claims root", "Watcher recomputes leanVM proof → mismatch", "Challenge: signature + inclusion proof on-chain", "Verifier rejects the claim (≈147k gas)", "Aggregator bond slashed"], failAt: 1 },
  treasury_rebalance: { steps: ["Guardian reads gas, balance and idle-funds signals", "Decide: move idle HBAR into yield", "Swap a slice HBAR→USDC on SaucerSwap", "Deposit USDC to Bonzo; PQ-endorse the tx", "Position updated; logged to HCS"] },
};
