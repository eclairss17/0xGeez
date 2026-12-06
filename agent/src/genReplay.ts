// Builds dashboard/data/replay.json (the recorded timeline the dashboard plays when the runner is
// offline, docs/API.md §4) and dashboard/data/snapshot.json (the roster view, §11). Events that actually
// settled on Hedera testnet are read from dashboard/data/live.json (gitignored local record) and overlaid
// onto the trace: they carry their real 0x tx hash + HashScan link and drop `simulated`. Scenarios never
// run live stay SIMULATED (0.0.SIM@ ids). Deterministic otherwise, so re-running is reproducible.
//
//   npm run replay
import { readFileSync, writeFileSync, mkdirSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { keccak256, toUtf8Bytes, hexlify, randomBytes } from "ethers";
import { keygen } from "./crypto/xmss.js";
import { DualSigner } from "./crypto/dualSigner.js";
import { LeafStore } from "./keystore/leafStore.js";
import { MockTreasuryAdapter } from "./defi/types.js";
import { SimulatedChain } from "./swarm/chain.js";
import { runScenario, DEMO_GAS } from "./swarm/scenario.js";
import { SCENARIOS, type RunEvent, type EventKind, type Scenario } from "./swarm/events.js";
import { buildSnapshot } from "./swarm/snapshot.js";
import { loadLiveRun, type ScenarioLive, type LiveRef } from "./swarm/live.js";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");

/** Overlay a scenario's real settlement txs onto its simulated event trace. Returns the live count. */
function overlayLive(scenario: Scenario, events: RunEvent[], live: ScenarioLive | undefined): number {
  if (!live) return 0;
  const applied = new Set<RunEvent>();
  let count = 0;
  const apply = (e: RunEvent, ref: LiveRef) => {
    e.txId = ref.txId;
    e.hashscan = ref.hashscan;
    e.simulated = false;
    applied.add(e);
    count++;
  };
  // Overlay the single next un-applied event of a given kind.
  const first = (kind: EventKind, ref?: LiveRef) => {
    if (!ref) return;
    const e = events.find((x) => x.kind === kind && !applied.has(x));
    if (e) apply(e, ref);
  };
  // Overlay every remaining event among these kinds with one shared tx (e.g. refund + slash).
  const shared = (kinds: EventKind[], ref?: LiveRef) => {
    if (!ref) return;
    for (const e of events) if (kinds.includes(e.kind) && !applied.has(e)) apply(e, ref);
  };
  if (scenario === "honest") {
    first("lock", live.lock);
    first("release-direct", live.release);
  } else if (scenario === "substitute" || scenario === "overcharge") {
    first("lock", live.lock);
    shared(["refund", "slash"], live.settle);
  } else if (scenario === "aggregator_fraud") {
    first("batch-post", live.batchPost); // the on-chain pool post of the fraudulent batch
    shared(["challenge", "slash"], live.challenge);
    // The honest batch + its finalize are separate live txs the scenario engine does not model (its
    // trailing batch-post is the off-chain leanVM proof, txId null). Inject them as new LIVE events.
    const gs = events.at(-1)?.guardianState ?? "AGGREGATING";
    let t = (events.at(-1)?.t ?? 0) + 400;
    if (live.honestBatchPost) {
      events.push({ t, kind: "batch-post", scenario, simulated: false, guardianState: gs, rule: null, txId: live.honestBatchPost.txId, hashscan: live.honestBatchPost.hashscan, summary: "honest batch posted to the aggregation pool (all claims valid)" });
      count++; t += 400;
    }
    if (live.finalize) {
      events.push({ t, kind: "release-batch", scenario, simulated: false, guardianState: gs, rule: null, txId: live.finalize.txId, hashscan: live.finalize.hashscan, summary: "honest batch finalized after the challenge window — its claims are now final" });
      count++;
    }
  } else if (scenario === "treasury_rebalance") {
    first("treasury", live.deposit);
    first("treasury", live.withdraw);
  }
  return count;
}

async function main(): Promise<void> {
  const deployments = JSON.parse(readFileSync(join(ROOT, "deployments", "testnet.json"), "utf8"));
  const downgrade = JSON.parse(readFileSync(join(ROOT, "agent", "src", "evidence", "fixtures", "simulated-downgrade.json"), "utf8"));
  const cirgFixture = JSON.parse(readFileSync(join(ROOT, "agent", "src", "evidence", "fixtures", "cirg-statement-1.json"), "utf8"));
  const { run: liveRun, byScenario } = loadLiveRun(join(ROOT, "dashboard", "data", "live.json"));
  const key = keygen(keccak256(toUtf8Bytes("replay/seed")), keccak256(toUtf8Bytes("replay/master")), 6);
  const store = LeafStore.open(mkdtempSync(join(tmpdir(), "0xgeez-replay-")), { keyId: "replay", height: 6, counters: ["wots", "lean"] });
  const dualSigner = await DualSigner.create(key, hexlify(randomBytes(32)), store);
  let leaf = 0;

  const events: RunEvent[] = [];
  let offset = 0;
  let liveCount = 0;
  for (const s of SCENARIOS) {
    const r = await runScenario(s, {
      chain: new SimulatedChain(), key, reserveLeaf: () => leaf++,
      agentAddress: "0xA6E5", merchant: "0x7E5F4552091A69125d5DfCb7b8C2659029395Bdf",
      gas: DEMO_GAS, simulatedDowngrade: downgrade, cirgEvidence: cirgFixture,
      dualSigner, escrowAddr: "0x0000000000000000000000000000000000000abc",
      treasury: new MockTreasuryAdapter(400_000_000n),
      storeProof: async () => {},
    });
    liveCount += overlayLive(s, r.events, byScenario[s]);
    for (const e of r.events) events.push({ ...e, t: offset + e.t });
    offset = (events.at(-1)?.t ?? offset) + 1500;
  }

  const replay = {
    label: "REPLAY",
    recordedAtIso: new Date().toISOString(),
    network: "hedera-testnet",
    liveRecordedAtIso: liveRun?.recordedAtIso ?? null,
    deployments: { contracts: deployments.contracts, hcs: deployments.hcs },
    gas: DEMO_GAS,
    events,
  };
  mkdirSync(join(ROOT, "dashboard", "data"), { recursive: true });
  writeFileSync(join(ROOT, "dashboard", "data", "replay.json"), JSON.stringify(replay, null, 2) + "\n");
  const simCount = events.filter((e) => e.txId !== null).length - liveCount;
  console.log(`wrote dashboard/data/replay.json: ${events.length} events across ${SCENARIOS.length} scenarios — ${liveCount} LIVE (real tx), ${simCount} SIMULATED on-chain`);

  const contracts: Record<string, string> = {};
  for (const [name, c] of Object.entries(deployments.contracts) as [string, { address: string | null }][]) {
    if (c.address) contracts[name] = c.address;
  }
  const snapshot = buildSnapshot({
    mode: "REPLAY",
    deployment: { hcsTopicId: deployments.hcs?.auditTopicId ?? null, contracts, mirrorBase: deployments.mirrorNode },
    cirgFixture,
    downgradeFixture: downgrade,
    liveLinks: {
      honest: byScenario.honest?.release?.hashscan,
      substitute: byScenario.substitute?.settle?.hashscan,
      overcharge: byScenario.overcharge?.settle?.hashscan,
    },
  });
  writeFileSync(join(ROOT, "dashboard", "data", "snapshot.json"), JSON.stringify(snapshot, null, 2) + "\n");
  console.log("wrote dashboard/data/snapshot.json (roster snapshot, REPLAY; live payments carry HashScan links)");
}

main().catch((e) => { console.error(e); process.exit(1); });
