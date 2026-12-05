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
  AbiCoder, Contract, JsonRpcProvider, Wallet, keccak256, toUtf8Bytes, type InterfaceAbi,
} from "ethers";
import { loadOrCreateAgentKey } from "./agentKey.js";
import { LeafStore } from "./keystore/leafStore.js";
import { SimulatedChain, type ChainAdapter } from "./swarm/chain.js";
import { LiveChain } from "./hedera/liveChain.js";
import { DEMO_GAS, type ScenarioDeps } from "./swarm/scenario.js";
import { RunnerLoop } from "./runner/loop.js";
import { HttpKvQueue, InMemoryKvQueue, type KvQueue } from "./runner/kvQueue.js";
import { buildSnapshot } from "./swarm/snapshot.js";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const POLL_MS = 3_000, HEARTBEAT_MS = 60_000, AMBIENT_MS = 600_000;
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

  const escrowAddr: string | null = deployments.contracts.Escrow.address;
  const live = Boolean(escrowAddr && env.OPERATOR_KEY);

  let chain: ChainAdapter;
  let merchant: string;
  const signers: Pick<ScenarioDeps, "signPrice" | "signServed" | "signCharge"> = {};

  if (live) {
    const provider = new JsonRpcProvider(deployments.jsonRpc, deployments.chainId);
    const key = env.OPERATOR_KEY.startsWith("0x") ? env.OPERATOR_KEY : `0x${env.OPERATOR_KEY}`;
    const wallet = new Wallet(key, provider);
    merchant = wallet.address; // operator doubles as the merchant counterparty for the demo
    const escrow = new Contract(escrowAddr!, artifactAbi("Escrow"), wallet);
    const pool = new Contract(deployments.contracts.AggregationPool.address, artifactAbi("AggregationPool"), wallet);
    chain = new LiveChain(escrow, pool, deployments.explorer);

    const abi = AbiCoder.defaultAbiCoder();
    const chainId = BigInt(deployments.chainId);
    const PRICE = keccak256(toUtf8Bytes("0xgeez/price/v1"));
    const SERVED = keccak256(toUtf8Bytes("0xgeez/served/v1"));
    const CHARGE = keccak256(toUtf8Bytes("0xgeez/charge/v1"));
    const sign = (digest: string) => wallet.signingKey.sign(digest).serialized;
    signers.signPrice = async (rd, mp) => sign(keccak256(abi.encode(["bytes32", "uint256", "address", "address", "bytes32", "uint256"], [PRICE, chainId, escrowAddr, merchant, rd, mp])));
    signers.signServed = async (id, served) => sign(keccak256(abi.encode(["bytes32", "uint256", "address", "bytes32", "bytes32"], [SERVED, chainId, escrowAddr, id, served])));
    signers.signCharge = async (id, charged) => sign(keccak256(abi.encode(["bytes32", "uint256", "address", "bytes32", "uint256"], [CHARGE, chainId, escrowAddr, id, charged])));
    console.log(`[runner] LIVE as ${wallet.address}, escrow ${escrowAddr}`);
  } else {
    chain = new SimulatedChain();
    merchant = "0x7E5F4552091A69125d5DfCb7b8C2659029395Bdf";
    console.log("[runner] SIMULATED mode (not deployed/funded): runs label as REPLAY");
  }

  const queue: KvQueue = env.UPSTASH_REDIS_REST_URL && env.UPSTASH_REDIS_REST_TOKEN
    ? new HttpKvQueue(env.UPSTASH_REDIS_REST_URL, env.UPSTASH_REDIS_REST_TOKEN)
    : new InMemoryKvQueue();

  const loop = new RunnerLoop({
    chain, key: agent.key, reserveLeaf: () => leafStore.reserve(),
    agentAddress: deployments.deployer ?? merchant, merchant, gas: DEMO_GAS, simulatedDowngrade: downgrade,
    spendCapTinybar: SPEND_CAP, perScenarioTinybar: PER_SCENARIO, queue,
    writeLive: (r) => writeFileSync(join(dataDir, "live.json"), JSON.stringify(r, null, 2) + "\n"),
    ...signers,
  });

  const cirgFixture = JSON.parse(readFileSync(join(ROOT, "agent", "src", "evidence", "fixtures", "cirg-statement-1.json"), "utf8"));
  const contractsMap: Record<string, string> = {};
  for (const [name, c] of Object.entries(deployments.contracts) as [string, { address: string | null }][]) {
    if (c.address) contractsMap[name] = c.address;
  }
  const writeSnapshot = (onlineNow: boolean) => {
    const snap = buildSnapshot({
      mode: live ? "LIVE" : "REPLAY",
      online: onlineNow,
      lastHeartbeatMs: Date.now(),
      deployment: { hcsTopicId: deployments.hcs?.auditTopicId ?? null, contracts: contractsMap, mirrorBase: deployments.mirrorNode },
      cirgFixture,
      downgradeFixture: downgrade,
    });
    writeFileSync(join(dataDir, "snapshot.json"), JSON.stringify(snap, null, 2) + "\n");
  };

  const beat = async () => {
    await loop.publishHeartbeat().catch((e) => console.error("[runner] heartbeat:", e.message));
    await chain.heartbeat(loop.spentTinybar).catch(() => {});
    try { writeSnapshot(live); } catch (e) { console.error("[runner] snapshot:", (e as Error).message); }
  };

  if (process.env.RUNNER_ONCE === "1") {
    await loop.ambientRound().catch((e) => console.error("[runner] ambient:", e.message));
    await beat();
    console.log("[runner] RUNNER_ONCE complete; spent", loop.spentTinybar.toString(), "tinybar");
    return;
  }

  await beat();
  await loop.ambientRound().catch((e) => console.error("[runner] ambient:", e.message));
  const timers = [
    setInterval(() => void loop.tick().catch((e) => console.error("[runner] tick:", e.message)), POLL_MS),
    setInterval(() => void beat(), HEARTBEAT_MS),
    setInterval(() => void loop.ambientRound().catch((e) => console.error("[runner] ambient:", e.message)), AMBIENT_MS),
  ];
  const stop = () => { timers.forEach(clearInterval); console.log("\n[runner] stopped"); process.exit(0); };
  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);
  console.log(`[runner] polling every ${POLL_MS / 1000}s; cap ${SPEND_CAP} tinybar. Ctrl-C to stop.`);
}

main().catch((e) => { console.error(e); process.exit(1); });
