// Builds dashboard/data/replay.json — the recorded run the dashboard plays when the runner is offline
// (docs/API.md §4). Until the owner runs the runner live on a funded account, this is SIMULATED
// (tx ids are 0.0.SIM@...); a live run writes dashboard/data/live.json which can replace this file.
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
import { SCENARIOS, type RunEvent } from "./swarm/events.js";
import { buildSnapshot } from "./swarm/snapshot.js";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");

async function main(): Promise<void> {
  const deployments = JSON.parse(readFileSync(join(ROOT, "deployments", "testnet.json"), "utf8"));
  const downgrade = JSON.parse(readFileSync(join(ROOT, "agent", "src", "evidence", "fixtures", "simulated-downgrade.json"), "utf8"));
  const key = keygen(keccak256(toUtf8Bytes("replay/seed")), keccak256(toUtf8Bytes("replay/master")), 6);
  const store = LeafStore.open(mkdtempSync(join(tmpdir(), "0xgeez-replay-")), { keyId: "replay", height: 6, counters: ["wots", "lean"] });
  const dualSigner = await DualSigner.create(key, hexlify(randomBytes(32)), store);
  let leaf = 0;

  const events: RunEvent[] = [];
  let offset = 0;
  for (const s of SCENARIOS) {
    const r = await runScenario(s, {
      chain: new SimulatedChain(), key, reserveLeaf: () => leaf++,
      agentAddress: "0xA6E5", merchant: "0x7E5F4552091A69125d5DfCb7b8C2659029395Bdf",
      gas: DEMO_GAS, simulatedDowngrade: downgrade,
      dualSigner, escrowAddr: "0x0000000000000000000000000000000000000abc",
      treasury: new MockTreasuryAdapter(400_000_000n),
      storeProof: async () => {},
    });
    for (const e of r.events) events.push({ ...e, t: offset + e.t });
    offset = (events.at(-1)?.t ?? offset) + 1500;
  }

  const replay = {
    label: "REPLAY",
    recordedAtIso: new Date().toISOString(),
    network: "hedera-testnet",
    deployments: { contracts: deployments.contracts, hcs: deployments.hcs },
    gas: DEMO_GAS,
    events,
  };
  mkdirSync(join(ROOT, "dashboard", "data"), { recursive: true });
  writeFileSync(join(ROOT, "dashboard", "data", "replay.json"), JSON.stringify(replay, null, 2) + "\n");
  console.log(`wrote dashboard/data/replay.json: ${events.length} events across ${SCENARIOS.length} scenarios (SIMULATED)`);

  const contracts: Record<string, string> = {};
  for (const [name, c] of Object.entries(deployments.contracts) as [string, { address: string | null }][]) {
    if (c.address) contracts[name] = c.address;
  }
  const cirgFixture = JSON.parse(readFileSync(join(ROOT, "agent", "src", "evidence", "fixtures", "cirg-statement-1.json"), "utf8"));
  const snapshot = buildSnapshot({
    mode: "REPLAY",
    deployment: { hcsTopicId: deployments.hcs?.auditTopicId ?? null, contracts, mirrorBase: deployments.mirrorNode },
    cirgFixture,
    downgradeFixture: downgrade,
  });
  writeFileSync(join(ROOT, "dashboard", "data", "snapshot.json"), JSON.stringify(snapshot, null, 2) + "\n");
  console.log("wrote dashboard/data/snapshot.json (roster snapshot, REPLAY)");
}

main().catch((e) => { console.error(e); process.exit(1); });
