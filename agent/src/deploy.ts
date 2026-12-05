// Deploys WotsVerifier, AggregationPool and Escrow to Hedera testnet over the Hashio JSON-RPC relay
// (chain 296), then writes deployments/testnet.json. HCS topics are created by the runner (which runs on
// a network with native gRPC), not here. Runs unchanged once the operator account is funded.
//
//   npm run deploy           # live deploy (needs a funded OPERATOR_KEY in .env)
//   DRY=1 npm run deploy     # offline: encode constructor calldata and report, send nothing
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { ContractFactory, JsonRpcProvider, Wallet, type InterfaceAbi } from "ethers";
import { loadOrCreateAgentKey } from "./agentKey.js";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const DRY = process.env.DRY === "1";

function artifact(name: string): { abi: InterfaceAbi; bytecode: string } {
  const j = JSON.parse(readFileSync(join(root, "contracts", "out", `${name}.sol`, `${name}.json`), "utf8"));
  return { abi: j.abi, bytecode: j.bytecode.object };
}

function readEnv(): Record<string, string> {
  const path = join(root, ".env");
  if (!existsSync(path)) return {};
  const env: Record<string, string> = {};
  for (const line of readFileSync(path, "utf8").split("\n")) {
    const m = line.match(/^([A-Z0-9_]+)=(.*)$/);
    if (m) env[m[1]] = m[2];
  }
  return env;
}

async function main(): Promise<void> {
  const deployments = JSON.parse(readFileSync(join(root, "deployments", "testnet.json"), "utf8"));
  const { pub } = loadOrCreateAgentKey(join(root, "agent", ".keys"), deployments.agentKey.height);
  const minBond = BigInt(deployments.params.minBondTinybar ?? "10000000"); // Hedera msg.value is tinybar
  const window = Number(deployments.params.challengeWindowSec ?? 300);

  const V = artifact("WotsVerifier");
  const P = artifact("AggregationPool");
  const E = artifact("Escrow");
  const R = artifact("AgentRegistry");

  if (DRY) {
    const vTx = await new ContractFactory(V.abi, V.bytecode).getDeployTransaction(pub.seed, pub.root, pub.height);
    console.log("[DRY] agent key root:", pub.root, "height", pub.height);
    console.log("[DRY] WotsVerifier deploy calldata bytes:", (vTx.data!.length - 2) / 2);
    console.log("[DRY] AggregationPool args: <verifier>,", minBond.toString(), window);
    console.log("[DRY] Escrow args: <verifier>, <pool>,", minBond.toString());
    console.log("[DRY] AgentRegistry args: <none>");
    console.log("[DRY] ok — nothing sent. Fund OPERATOR_KEY and run without DRY to deploy.");
    return;
  }

  const env = readEnv();
  if (!env.OPERATOR_KEY) throw new Error("OPERATOR_KEY missing in .env");
  const provider = new JsonRpcProvider(deployments.jsonRpc, deployments.chainId);
  const wallet = new Wallet(env.OPERATOR_KEY.startsWith("0x") ? env.OPERATOR_KEY : `0x${env.OPERATOR_KEY}`, provider);
  console.log("deployer:", wallet.address);

  const FLOOR = 3n * 10n ** 18n; // stop if balance would drop below 3 HBAR
  const hbar = (w: bigint) => (Number(w) / 1e18).toFixed(4);
  let prev = await provider.getBalance(wallet.address);
  console.log(`[balance] start ${hbar(prev)} HBAR`);

  const save = () => writeFileSync(join(root, "deployments", "testnet.json"), JSON.stringify(deployments, null, 2) + "\n");
  const step = async (name: string, deployFn: () => Promise<{ address: string; txHash: string | null }>) => {
    const bal = await provider.getBalance(wallet.address);
    if (bal < FLOOR) throw new Error(`balance ${hbar(bal)} HBAR below 3 HBAR floor — stopping before ${name}`);
    const { address, txHash } = await deployFn();
    const now = await provider.getBalance(wallet.address);
    console.log(`[balance] ${name} ${address} — spent ${hbar(prev - now)} HBAR, left ${hbar(now)} HBAR`);
    prev = now;
    return { address, txHash };
  };

  deployments.deployedAtIso = new Date().toISOString();
  deployments.deployer = wallet.address;
  deployments.agentKey.seed = pub.seed;
  deployments.agentKey.root = pub.root;

  const verifier = await new ContractFactory(V.abi, V.bytecode, wallet).deploy(pub.seed, pub.root, pub.height);
  await verifier.waitForDeployment();
  deployments.contracts.WotsVerifier = await step("WotsVerifier", async () => ({ address: await verifier.getAddress(), txHash: verifier.deploymentTransaction()?.hash ?? null }));
  save();

  await step("AggregationPool", async () => {
    const pool = await new ContractFactory(P.abi, P.bytecode, wallet).deploy(deployments.contracts.WotsVerifier.address, minBond, window);
    await pool.waitForDeployment();
    deployments.contracts.AggregationPool = { address: await pool.getAddress(), txHash: pool.deploymentTransaction()?.hash ?? null };
    return deployments.contracts.AggregationPool;
  });
  save();

  await step("Escrow", async () => {
    const escrow = await new ContractFactory(E.abi, E.bytecode, wallet).deploy(deployments.contracts.WotsVerifier.address, deployments.contracts.AggregationPool.address, minBond);
    await escrow.waitForDeployment();
    deployments.contracts.Escrow = { address: await escrow.getAddress(), txHash: escrow.deploymentTransaction()?.hash ?? null };
    return deployments.contracts.Escrow;
  });
  save();

  await step("AgentRegistry", async () => {
    const registry = await new ContractFactory(R.abi, R.bytecode, wallet).deploy();
    await registry.waitForDeployment();
    deployments.contracts.AgentRegistry = { address: await registry.getAddress(), txHash: registry.deploymentTransaction()?.hash ?? null };
    return deployments.contracts.AgentRegistry;
  });
  save();

  console.log("WotsVerifier   ", deployments.contracts.WotsVerifier.address);
  console.log("AggregationPool", deployments.contracts.AggregationPool.address);
  console.log("Escrow         ", deployments.contracts.Escrow.address);
  console.log("AgentRegistry  ", deployments.contracts.AgentRegistry.address);
  console.log("wrote deployments/testnet.json");
}

main().catch((e) => { console.error(e); process.exit(1); });
