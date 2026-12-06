// 0xGeez runner — long-running, OUTBOUND-ONLY (no listening socket). Polls the KV queue the serverless
// API fills, runs each scenario on Hedera testnet, posts a heartbeat to KV (and HCS) every 60s, enforces
// a spend cap, and runs an ambient honest round every ~10 min. Writes dashboard/data/live.json.
//
//   npm run runner              # live if deployed+funded, else SIMULATED (labelled) so the demo still runs
//   RUNNER_ONCE=1 npm run runner  # one ambient round + one heartbeat, then exit (used to smoke-test)
//
// Live mode needs a funded OPERATOR_KEY in .env and contract addresses in deployments/testnet.json.
import { readFileSync, writeFileSync, mkdirSync, existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import {
  AbiCoder, Contract, JsonRpcProvider, Wallet, keccak256, toUtf8Bytes, hexlify, randomBytes, type InterfaceAbi,
} from "ethers";
import { loadOrCreateAgentKey } from "./agentKey.js";
import { LeafStore } from "./keystore/leafStore.js";
import { DualSigner } from "./crypto/dualSigner.js";
import { SimulatedChain, type ChainAdapter } from "./swarm/chain.js";
import { LiveChain, type HcsSubmitter } from "./hedera/liveChain.js";
import { hederaClient, hcsSubmitter, resolveAccountId } from "./hedera/hcs.js";
import { selectDaSink, type DaSink } from "./hedera/daSink.js";
import { DEMO_GAS, type ScenarioDeps } from "./swarm/scenario.js";
import type { Scenario, RunResult, PaymentRecord } from "./swarm/events.js";
import { RunnerLoop, type JobSink } from "./runner/loop.js";
import { HttpKvQueue, InMemoryKvQueue, type KvQueue } from "./runner/kvQueue.js";
import { JobTracker, enrichStep, type AbiLike, type EnrichTx, type HbarTransfer, type MirrorResultLike } from "./runner/jobTracker.js";
import { buildSnapshot } from "./swarm/snapshot.js";
import { MockTreasuryAdapter, type TreasuryAdapter } from "./defi/types.js";
import { BonzoTreasuryAdapter, WETH_GATEWAY_ABI, ATOKEN_ABI, type GatewayLike, type ATokenLike } from "./defi/bonzo.js";
import { pollAll, emptyState, type WatchState } from "./evidence/watch.js";
import { loadRoles, resolveRole } from "./accounts.js";
import type { EvidenceVerdict } from "./guardian/types.js";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const POLL_MS = Number(process.env.POLL_MS ?? 30_000), HEARTBEAT_MS = 60_000, AMBIENT_MS = 600_000, EVIDENCE_MS = 600_000;
const SPEND_CAP = BigInt(process.env.SPEND_CAP_TINYBAR ?? "2000000000"); // 20 HBAR default
const PER_SCENARIO = BigInt(process.env.PER_SCENARIO_TINYBAR ?? "200000000"); // 2 HBAR estimate

function readEnv(): Record<string, string> {
  const path = join(ROOT, ".env");
  if (!existsSync(path)) return {};
  const env: Record<string, string> = {};
  for (const line of readFileSync(path, "utf8").split("\n")) {
    const m = line.match(/^([A-Z0-9_]+)=(.*)$/);
    if (m) env[m[1]] = m[2];
  }
  return env;
}

function artifactAbi(name: string): InterfaceAbi {
  return JSON.parse(readFileSync(join(ROOT, "contracts", "out", `${name}.sol`, `${name}.json`), "utf8")).abi;
}

async function main(): Promise<void> {
  const env = readEnv();
  const deployments = JSON.parse(readFileSync(join(ROOT, "deployments", "testnet.json"), "utf8"));
  const dataDir = join(ROOT, "dashboard", "data");
  mkdirSync(dataDir, { recursive: true });

  const keysDir = join(ROOT, "agent", ".keys");
  const agent = loadOrCreateAgentKey(keysDir, deployments.agentKey.height);
  const leafStore = LeafStore.open(join(keysDir, "leaves"), { keyId: agent.file.keyId, height: deployments.agentKey.height });
  const downgrade = JSON.parse(readFileSync(join(ROOT, "agent", "src", "evidence", "fixtures", "simulated-downgrade.json"), "utf8"));
  const cirgFixture = JSON.parse(readFileSync(join(ROOT, "agent", "src", "evidence", "fixtures", "cirg-statement-1.json"), "utf8"));

  const escrowAddr: string | null = deployments.contracts.Escrow.address;
  const live = Boolean(escrowAddr && env.OPERATOR_KEY);

  let chain: ChainAdapter;
  let merchant: string;
  let treasury: TreasuryAdapter;
  const signers: Pick<ScenarioDeps, "signPrice" | "signServed" | "signCharge"> = {};
  // LIVE job-tracking enrichment: filled in the live branch (needs the provider + contract ABIs).
  const abis: AbiLike[] = [];
  let enrichTx: EnrichTx | undefined;

  if (live) {
    const provider = new JsonRpcProvider(deployments.jsonRpc, deployments.chainId);
    const key = env.OPERATOR_KEY.startsWith("0x") ? env.OPERATOR_KEY : `0x${env.OPERATOR_KEY}`;
    const wallet = new Wallet(key, provider);
    const roles = loadRoles(env);
    const merchantAcct = resolveRole(roles, "MERCHANT", "OPERATOR");
    const merchantWallet = merchantAcct ? merchantAcct.wallet(provider) : wallet;
    merchant = merchantWallet.address; // distinct funded MERCHANT account when present, else OPERATOR
    const escrow = new Contract(escrowAddr!, artifactAbi("Escrow"), wallet);
    const pool = new Contract(deployments.contracts.AggregationPool.address, artifactAbi("AggregationPool"), wallet);
    // Job-step enrichment reads the REAL receipt (from/to/fee/events/status) + mirror contract-result
    // (amount tinybar, revert error_message); a step only confirms on receipt SUCCESS (docs/API.md §12).
    for (const iface of [escrow.interface, pool.interface]) {
      abis.push({
        parseLog: (l) => { const p = iface.parseLog(l); return p ? { name: p.name, args: p.args as unknown as Record<string, unknown> } : null; },
        parseError: (dd) => { const e = iface.parseError(dd); return e ? { name: e.name, args: [...e.args] } : null; },
      });
    }
    enrichTx = async (hash) => {
      const receipt = await provider.getTransactionReceipt(hash);
      if (!receipt) throw new Error(`no receipt for ${hash}`);
      let mirror: MirrorResultLike | null = null;
      try {
        const r = await fetch(`${deployments.mirrorNode}/api/v1/contracts/results/${hash}`);
        if (r.ok) mirror = (await r.json()) as MirrorResultLike;
      } catch { /* mirror is best-effort; receipt already covers from/to/fee/events/status */ }
      // Internal HBAR movements (escrow→merchant on release, escrow→agent on prove*) from the call tree.
      let transfers: HbarTransfer[] = [];
      try {
        const r = await fetch(`${deployments.mirrorNode}/api/v1/contracts/results/${hash}/actions`);
        if (r.ok) {
          const j = (await r.json()) as { actions?: Array<{ from?: string; to?: string; value?: number | string }> };
          transfers = (j.actions ?? [])
            .filter((a) => a.from && a.to && a.value != null && String(a.value) !== "0")
            .map((a) => ({ from: a.from!, to: a.to!, amountTinybar: String(a.value) }));
        }
      } catch { /* actions best-effort; falls back to the mirror top-level amount */ }
      return enrichStep(
        { from: receipt.from, to: receipt.to, status: receipt.status, gasUsed: receipt.gasUsed, gasPrice: receipt.gasPrice, logs: receipt.logs.map((l) => ({ topics: [...l.topics], data: l.data })) },
        mirror, abis, transfers,
      );
    };
    // HCS: submit the heartbeat to the heartbeat topic and publish batch DA to the DA topic when those
    // topics exist (created by `npm run hcs:setup`). Native gRPC may be blocked -> fall back to events.
    let heartbeatSubmit: HcsSubmitter | undefined;
    let daSink: DaSink = selectDaSink(null);
    const hcsCfg = deployments.hcs ?? {};
    if (hcsCfg.heartbeatTopicId || hcsCfg.daTopicId) {
      try {
        const accountId = await resolveAccountId(deployments.mirrorNode, wallet.address);
        const hcsClient = hederaClient(accountId, env.OPERATOR_KEY, false);
        if (hcsCfg.heartbeatTopicId) heartbeatSubmit = hcsSubmitter(hcsClient, hcsCfg.heartbeatTopicId, deployments.explorer);
        if (hcsCfg.daTopicId) daSink = selectDaSink(hcsCfg.daTopicId, hcsSubmitter(hcsClient, hcsCfg.daTopicId, deployments.explorer));
        console.log(`[runner] HCS DA via ${daSink.mode}; heartbeat topic ${hcsCfg.heartbeatTopicId ?? "none"}`);
      } catch (e) {
        console.log(`[runner] HCS unavailable (${(e as Error).message}); DA via contract events`);
      }
    }
    chain = new LiveChain(escrow, pool, deployments.explorer, heartbeatSubmit, daSink, merchantWallet === wallet ? undefined : escrow.connect(merchantWallet) as Contract);
    const gw = new Contract(deployments.defi.wethGateway, WETH_GATEWAY_ABI, wallet) as unknown as GatewayLike;
    const aToken = new Contract(deployments.defi.aWHBAR, ATOKEN_ABI, wallet) as unknown as ATokenLike;
    treasury = new BonzoTreasuryAdapter({ gateway: gw, aToken, lendingPool: deployments.defi.lendingPool, gatewayAddress: deployments.defi.wethGateway, onBehalfOf: wallet.address, explorer: deployments.explorer });

    const abi = AbiCoder.defaultAbiCoder();
    const chainId = BigInt(deployments.chainId);
    const PRICE = keccak256(toUtf8Bytes("0xgeez/price/v1"));
    const SERVED = keccak256(toUtf8Bytes("0xgeez/served/v1"));
    const CHARGE = keccak256(toUtf8Bytes("0xgeez/charge/v1"));
    const sign = (digest: string) => merchantWallet.signingKey.sign(digest).serialized;
    signers.signPrice = async (rd, mp) => sign(keccak256(abi.encode(["bytes32", "uint256", "address", "address", "bytes32", "uint256"], [PRICE, chainId, escrowAddr, merchant, rd, mp])));
    signers.signServed = async (id, served) => sign(keccak256(abi.encode(["bytes32", "uint256", "address", "bytes32", "bytes32"], [SERVED, chainId, escrowAddr, id, served])));
    signers.signCharge = async (id, charged) => sign(keccak256(abi.encode(["bytes32", "uint256", "address", "bytes32", "uint256"], [CHARGE, chainId, escrowAddr, id, charged])));
    console.log(`[runner] LIVE as ${wallet.address}, escrow ${escrowAddr}`);
  } else {
    chain = new SimulatedChain();
    merchant = "0x7E5F4552091A69125d5DfCb7b8C2659029395Bdf";
    treasury = new MockTreasuryAdapter(0n);
    console.log("[runner] SIMULATED mode (not deployed/funded): runs label as REPLAY");
  }

  const queue: KvQueue = env.UPSTASH_REDIS_REST_URL && env.UPSTASH_REDIS_REST_TOKEN
    ? new HttpKvQueue(env.UPSTASH_REDIS_REST_URL, env.UPSTASH_REDIS_REST_TOKEN)
    : new InMemoryKvQueue();

  const leanPath = join(ROOT, "agent", ".keys", "lean.json");
  const leanSeed = existsSync(leanPath) ? JSON.parse(readFileSync(leanPath, "utf8")).seed : hexlify(randomBytes(32));
  if (!existsSync(leanPath)) { mkdirSync(join(ROOT, "agent", ".keys"), { recursive: true }); writeFileSync(leanPath, JSON.stringify({ seed: leanSeed }), { mode: 0o600 }); }
  const dualSigner = await DualSigner.create(agent.key, leanSeed, leafStore); // cached; leanXMSS keygen ~11s
  const proofsDir = join(ROOT, "agent", "data", "proofs");
  const storeProof = async (batchId: number, p: { proofBase64: string; proofSha256: string; n: number; proveMs: number }) => {
    await queue.setProof(batchId, p).catch((e) => console.error("[runner] setProof:", e.message));
    mkdirSync(proofsDir, { recursive: true });
    writeFileSync(join(proofsDir, `${batchId}.json`), JSON.stringify(p));
  };

  // LIVE job tracking: persist a per-job record to KV after each step (docs/API.md §12). Live only —
  // SIMULATED/REPLAY runs never touch the job key. Snapshot push (§13) is assigned once writeSnapshot exists.
  const makeJobSink: ((id: string, scenario: Scenario) => JobSink) | undefined =
    live && enrichTx
      ? (id, scenario) => {
          const t = new JobTracker(id, scenario, (rec) => queue.setJob(id, rec));
          return { running: () => t.running(), recordRun: (ev) => t.recordRun(ev, enrichTx!), fail: (e) => t.fail(e, abis) };
        }
      : undefined;
  let pushSnapshotFn: (r: RunResult) => Promise<void> = async () => {};

  const loop = new RunnerLoop({
    chain, key: agent.key, reserveLeaf: () => leafStore.reserve(),
    agentAddress: deployments.deployer ?? merchant, merchant, gas: DEMO_GAS, simulatedDowngrade: downgrade, cirgEvidence: cirgFixture,
    spendCapTinybar: SPEND_CAP, perScenarioTinybar: PER_SCENARIO, queue,
    treasury, dualSigner, escrowAddr: escrowAddr ?? undefined, storeProof,
    writeLive: (r) => writeFileSync(join(dataDir, "live.json"), JSON.stringify(r, null, 2) + "\n"),
    makeJobSink,
    pushSnapshot: (r) => pushSnapshotFn(r),
    ...signers,
  });

  const watchState: WatchState = emptyState();
  let liveEvidence: EvidenceVerdict[] = [];
  const fetchAdapter = async (url: string, init?: { headers?: Record<string, string> }) => {
    const r = await fetch(url, init);
    return { status: r.status, headers: { get: (n: string) => r.headers.get(n) }, json: () => r.json(), text: () => r.text() };
  };
  const pollEvidence = async () => {
    try { liveEvidence = await pollAll(fetchAdapter, watchState); console.log(`[runner] evidence: ${liveEvidence.length} live verdicts`); }
    catch (e) { console.error("[runner] evidence:", (e as Error).message); }
  };

  const contractsMap: Record<string, string> = {};
  for (const [name, c] of Object.entries(deployments.contracts) as [string, { address: string | null }][]) {
    if (c.address) contractsMap[name] = c.address;
  }
  const realPayments: Array<Record<string, unknown>> = [];
  const mapPayment = (p: PaymentRecord): Record<string, unknown> => ({
    id: p.id, agentId: p.agentId, merchantId: p.merchantId, amountTinybar: p.amountTinybar,
    state: p.state, route: p.route, leaf: p.leaf, createdMs: p.createdMs,
    hashscanUrl: p.hashscanUrl ?? undefined, note: "LIVE on testnet", verify: p.verify,
  });
  const writeSnapshot = (onlineNow: boolean) => {
    const snap = buildSnapshot({
      mode: live ? "LIVE" : "REPLAY",
      online: onlineNow,
      lastHeartbeatMs: Date.now(),
      deployment: { hcsTopicId: deployments.hcs?.auditTopicId ?? null, contracts: contractsMap, mirrorBase: deployments.mirrorNode },
      cirgFixture,
      downgradeFixture: downgrade,
    }) as { evidence: Array<{ id: string; source: string; provenance: string; scheme: string; direction: string; practical: boolean; summary: string; simulated: boolean }>; payments: unknown[] };
    for (const v of liveEvidence) {
      if (!snap.evidence.some((x) => x.id === v.id)) {
        snap.evidence.push({ id: v.id, source: v.source, provenance: v.provenance, scheme: v.scheme, direction: v.direction, practical: v.practical, summary: v.summary ?? "", simulated: false });
      }
    }
    // Append the REAL payments from the user's live clicks (real amount/time/verify bundle) to the
    // synthetic demo roster so the dashboard shows them (docs/API.md §11).
    snap.payments = [...snap.payments, ...realPayments];
    writeFileSync(join(dataDir, "snapshot.json"), JSON.stringify(snap, null, 2) + "\n");
    return snap;
  };
  // Push the full roster snapshot to KV after each job (docs/API.md §13); the file is written either way.
  pushSnapshotFn = async (r: RunResult) => {
    try {
      for (const p of r.payments ?? []) realPayments.push(mapPayment(p));
      if (realPayments.length > 24) realPayments.splice(0, realPayments.length - 24); // keep the most recent
      const snap = writeSnapshot(live);
      if (live) await queue.setSnapshot(snap);
    } catch (e) { console.error("[runner] pushSnapshot:", (e as Error).message); }
  };

  const beat = async () => {
    await loop.publishHeartbeat().catch((e) => console.error("[runner] heartbeat:", e.message));
    await chain.heartbeat(loop.spentTinybar).catch(() => {});
    try { writeSnapshot(live); } catch (e) { console.error("[runner] snapshot:", (e as Error).message); }
  };

  if (process.env.RUNNER_ONCE === "1") {
    await pollEvidence();
    if (!live) await loop.ambientRound().catch((e) => console.error("[runner] ambient:", e.message));
    await beat();
    console.log("[runner] RUNNER_ONCE complete; spent", loop.spentTinybar.toString(), "tinybar");
    return;
  }

  await pollEvidence();
  await beat();
  if (!live) await loop.ambientRound().catch((e) => console.error("[runner] ambient:", e.message));
  const timers = [
    setInterval(() => void loop.tick().catch((e) => console.error("[runner] tick:", e.message)), POLL_MS), // judge-click jobs
    setInterval(() => void beat(), HEARTBEAT_MS),
    setInterval(() => void pollEvidence(), EVIDENCE_MS),
  ];
  // Ambient rounds only in SIMULATED mode; LIVE runs scenarios only when a judge clicks (no ambient spend).
  if (!live) timers.push(setInterval(() => void loop.ambientRound().catch((e) => console.error("[runner] ambient:", e.message)), AMBIENT_MS));
  const stop = () => { timers.forEach(clearInterval); console.log("\n[runner] stopped"); process.exit(0); };
  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);
  console.log(`[runner] polling every ${POLL_MS / 1000}s; cap ${SPEND_CAP} tinybar; ambient ${live ? "off (live)" : "on (sim)"}. Ctrl-C to stop.`);
}

main().catch((e) => { console.error(e); process.exit(1); });
