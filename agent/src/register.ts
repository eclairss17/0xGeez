// Registers the agent's two public keys (WOTS root + leanXMSS public key) in AgentRegistry on-chain.
// Bond-free and cheap, so it runs within a tight budget; stops if the balance is near the 3 HBAR floor.
import { readFileSync, writeFileSync, existsSync, mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { Contract, JsonRpcProvider, Wallet, hexlify, randomBytes, type InterfaceAbi } from "ethers";
import { loadOrCreateAgentKey } from "./agentKey.js";
import { LeanSigner } from "./crypto/lean.js";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const MARGIN = 3_200_000_000_000_000_000n;

function readEnv(): Record<string, string> {
  const env: Record<string, string> = {};
  for (const line of readFileSync(join(ROOT, ".env"), "utf8").split("\n")) {
    const m = line.match(/^([A-Z0-9_]+)=(.*)$/);
    if (m) env[m[1]] = m[2];
  }
  return env;
}

async function main(): Promise<void> {
  const d = JSON.parse(readFileSync(join(ROOT, "deployments", "testnet.json"), "utf8"));
  const env = readEnv();
  const provider = new JsonRpcProvider(d.jsonRpc, d.chainId);
  const wallet = new Wallet(env.OPERATOR_KEY.startsWith("0x") ? env.OPERATOR_KEY : `0x${env.OPERATOR_KEY}`, provider);
  const agent = loadOrCreateAgentKey(join(ROOT, "agent", ".keys"), d.agentKey.height);

  // Persist a leanXMSS seed alongside the WOTS key so the public key is stable across runs.
  const leanPath = join(ROOT, "agent", ".keys", "lean.json");
  const leanSeed = existsSync(leanPath) ? JSON.parse(readFileSync(leanPath, "utf8")).seed : hexlify(randomBytes(32));
  if (!existsSync(leanPath)) { mkdirSync(dirname(leanPath), { recursive: true }); writeFileSync(leanPath, JSON.stringify({ seed: leanSeed }), { mode: 0o600 }); }
  const leanPk = (await LeanSigner.fromSeed(leanSeed)).publicKey;

  const bal = await provider.getBalance(wallet.address);
  const hbar = (w: bigint) => (Number(w) / 1e18).toFixed(4);
  if (bal < MARGIN) throw new Error(`balance ${hbar(bal)} HBAR near the 3 HBAR floor — not registering`);

  const reg = new Contract(d.contracts.AgentRegistry.address, artifactAbi("AgentRegistry"), wallet);
  const tx = await reg.getFunction("register")(agent.key.root, leanPk);
  await tx.wait();
  const after = await provider.getBalance(wallet.address);
  console.log(`[register] wotsRoot ${agent.key.root}`);
  console.log(`[register] leanPk   ${leanPk}`);
  console.log(`[register] tx ${tx.hash} — spent ${hbar(bal - after)} HBAR, left ${hbar(after)} HBAR`);
  console.log(`           ${d.explorer}/transaction/${tx.hash}`);

  d.agentKey.leanPk = leanPk;
  writeFileSync(join(ROOT, "deployments", "testnet.json"), JSON.stringify(d, null, 2) + "\n");
}

function artifactAbi(name: string): InterfaceAbi {
  return JSON.parse(readFileSync(join(ROOT, "contracts", "out", `${name}.sol`, `${name}.json`), "utf8")).abi;
}

main().catch((e) => { console.error("[register] stopped:", e.message); process.exit(1); });
