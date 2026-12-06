// Roster snapshot for the dashboard — matches `Snapshot` in dashboard/src/lib/datasource/types.ts 1:1.
// genReplay writes it as dashboard/data/snapshot.json (REPLAY); the runner writes it live. Every payment
// carries a real VerifyBundle (WOTS+/XMSS signature, plus an RFC 6962 inclusion proof for pooled
// payments) so the in-browser verify panel genuinely passes and fails on tamper.
import { keccak256, toUtf8Bytes } from "ethers";
import { keygen, signLeaf } from "../crypto/xmss.js";
import { sigHashOf, claimLeaf, buildTree, inclusionProof } from "../crypto/merkle.js";
import { grade, type RawFeedItem } from "../evidence/feed.js";
import { step, DEFAULTS } from "../guardian/policy.js";
import type { GuardianState, Observation, Scheme } from "../guardian/types.js";

export interface Deployment { hcsTopicId: string | null; contracts: Record<string, string>; mirrorBase: string }

const BASE = 1765000000000;

export function buildSnapshot(opts: {
  mode: "LIVE" | "REPLAY";
  deployment: Deployment;
  cirgFixture: RawFeedItem[];
  downgradeFixture: RawFeedItem[];
  online?: boolean;
  lastHeartbeatMs?: number | null;
  /** HashScan links for payments that settled live on testnet (keyed by scenario). */
  liveLinks?: { honest?: string; substitute?: string; overcharge?: string };
}): unknown {
  const key = keygen(keccak256(toUtf8Bytes("snapshot/seed")), keccak256(toUtf8Bytes("snapshot/master")), 6);
  const scheme: Scheme = "wots-xmss-keccak";

  const agents = [0, 1, 2].map((i) => ({ id: `agent-${i}`, label: `Agent ${i}`, scheme, leavesUsed: 2 + i, leavesTotal: 64 }));
  const merchants = [
    { id: "m-honest", label: "Honest merchant", honest: true, bondTinybar: 10_000_000 },
    { id: "m-cheat", label: "Cheating merchant", honest: false, bondTinybar: 10_000_000 },
  ];

  // Build real endorsements; pooled payments share one aggregation batch.
  type P = { leaf: number; message: string; sig: string[]; path: string[] };
  const mk = (leaf: number, label: string): P => {
    const message = keccak256(toUtf8Bytes(`pay/${label}`));
    const s = signLeaf(key, leaf, message);
    return { leaf, message, sig: s.sig, path: s.path };
  };
  const pooled = [mk(1, "pool-a"), mk(2, "pool-b")];
  const tree = buildTree(pooled.map((p) => claimLeaf(p.leaf, p.message, sigHashOf(p.sig, p.path))));
  const poolBundle = (p: P, index: number) => ({
    seed: key.seed, root: key.root, message: p.message, leaf: p.leaf, sig: p.sig, path: p.path,
    pool: { claimsRoot: tree.root, index, proof: inclusionProof(tree, index) },
  });
  const directBundle = (p: P) => ({ seed: key.seed, root: key.root, message: p.message, leaf: p.leaf, sig: p.sig, path: p.path });

  const pHonest = mk(0, "honest");
  const pSub = mk(3, "substitute");
  const pOver = mk(4, "overcharge");

  const ll = opts.liveLinks ?? {};
  const liveNote = (base: string, url?: string) => (url ? `${base} — LIVE on testnet` : `${base} (SIMULATED)`);
  // A roster payment that carries a real HashScan link settled a real 1 HBAR escrow on testnet.
  const amt = (url?: string) => (url ? 100_000_000 : 100_000);

  const payments = [
    { id: pHonest.message, agentId: "agent-0", merchantId: "m-honest", amountTinybar: amt(ll.honest), state: "released", route: "direct", leaf: 0, createdMs: BASE + 400, note: liveNote("endorsed with WOTS+, released directly", ll.honest), hashscanUrl: ll.honest, verify: directBundle(pHonest) },
    { id: pooled[0].message, agentId: "agent-1", merchantId: "m-honest", amountTinybar: 100_000, state: "released", route: "pool", leaf: 1, createdMs: BASE + 900, batchId: "1", note: "folded into batch 1 (SIMULATED)", verify: poolBundle(pooled[0], 0) },
    { id: pooled[1].message, agentId: "agent-2", merchantId: "m-honest", amountTinybar: 100_000, state: "released", route: "pool", leaf: 2, createdMs: BASE + 1000, batchId: "1", note: "folded into batch 1 (SIMULATED)", verify: poolBundle(pooled[1], 1) },
    { id: pSub.message, agentId: "agent-0", merchantId: "m-cheat", amountTinybar: amt(ll.substitute), state: "refunded", route: "direct", leaf: 3, createdMs: BASE + 1500, note: liveNote("wrong resource (I3): refunded, bond slashed", ll.substitute), hashscanUrl: ll.substitute, verify: directBundle(pSub) },
    { id: pOver.message, agentId: "agent-1", merchantId: "m-cheat", amountTinybar: amt(ll.overcharge), state: "refunded", route: "direct", leaf: 4, createdMs: BASE + 2000, note: liveNote("overcharge (I2): refunded, bond slashed", ll.overcharge), hashscanUrl: ll.overcharge, verify: directBundle(pOver) },
  ];

  // Guardian trace from the real transition function.
  const obs = (p: Partial<Observation>): Observation => ({
    nowMs: BASE, currentScheme: scheme, rollingGasPerSig: 100_000, pendingSigs: 0, oldestPendingMs: 0,
    leavesUsed: 5, leavesTotal: 64, aggregateVerifyFailed: false, evidence: [], humanReset: false, ...p,
  });
  const cirg = grade(opts.cirgFixture);
  const downgrade = grade(opts.downgradeFixture);
  const trace: unknown[] = [];
  let state: GuardianState = "NORMAL";
  const record = (o: Observation, narration: string, inputs: Record<string, string | number | boolean>, ts: number) => {
    const d = step(state, o, 0, DEFAULTS);
    trace.push({ id: `g${trace.length}`, ts, from: d.from, to: d.to, rule: d.rule, inputs, narration, simulated: inputs.simulated === true });
    state = d.to;
  };
  record(obs({ rollingGasPerSig: 100_000 }), "gas below threshold — pay directly", { rollingGasPerSig: 100_000 }, BASE + 100);
  record(obs({ rollingGasPerSig: 450_000, pendingSigs: 20 }), "gas above threshold — route through the pool", { rollingGasPerSig: 450_000, pendingSigs: 20 }, BASE + 800);
  record(obs({ rollingGasPerSig: 450_000, evidence: cirg }), "real CIRG statement is galactic (not practical) — no migration", { practical: false, source: "cirg" }, BASE + 2500);
  record(obs({ rollingGasPerSig: 450_000, evidence: downgrade }), "SIMULATED corroborated downgrade — migrate scheme and rotate keys", { practical: true, source: "cirg+lean-checked", simulated: true }, BASE + 3000);

  const evidence = [...cirg, ...downgrade].map((v) => ({
    id: v.id, source: v.source, provenance: v.provenance, scheme: v.scheme, direction: v.direction,
    practical: v.practical, summary: v.summary ?? "", simulated: v.simulated ?? false,
  }));

  return {
    status: {
      mode: opts.mode,
      online: opts.online ?? false,
      lastHeartbeatMs: opts.lastHeartbeatMs ?? null,
      queueDepth: 0,
      network: "testnet",
      degradedReason: opts.mode === "REPLAY" ? "runner offline — showing a recorded run" : null,
    },
    agents,
    merchants,
    payments,
    guardian: { state, scheme, rollingGasPerSig: 450_000, pendingSigs: 20, leavesUsed: 5, leavesTotal: 64, trace },
    evidence,
    deployment: opts.deployment,
  };
}
