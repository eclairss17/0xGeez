// Registers each swarm agent's two public keys (keccak WOTS+/XMSS root + leanXMSS public key) in
// AgentRegistry, one tx per agent FROM that agent's own wallet (register() keys msg.sender, so an agent
// cannot be registered by a different payer). Keys are derived deterministically per role and cached in
// the gitignored keys dir so the runner reuses them. Prints an itemized HBAR estimate, checks balances,
// and skips any account that would drop below the 0.3 HBAR floor. OPERATOR is intentionally excluded:
// it sits at the floor and cannot be registered by proxy.
//
//   DRY=1 npm run register:agents   # estimate only, sends nothing
//   npm run register:agents
import { readFileSync, writeFileSync, existsSync, mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { Contract, JsonRpcProvider, keccak256, toUtf8Bytes, type InterfaceAbi } from "ethers";
import { keygen } from "./crypto/xmss.js";
import { LeanSigner } from "./crypto/lean.js";
import { loadRoles, type Role } from "./accounts.js";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const DRY = process.env.DRY === "1";
const FLOOR = 300_000_000_000_000_000n; // 0.3 HBAR in weibar
const AGENT_ROLES: Role[] = ["AGENT_2", "AGENT_3", "AGENT_4"];
const hbar = (w: bigint) => (Number(w) / 1e18).toFixed(4);

function readEnv(): Record<string, string> {
  const env: Record<string, string> = {};
  for (const l of readFileSync(join(ROOT, ".env"), "utf8").split("\n")) { const m = l.match(/^([A-Z0-9_]+)=(.*)$/); if (m) env[m[1]] = m[2]; }
  return env;
}
const artifactAbi = (name: string): InterfaceAbi =>
  JSON.parse(readFileSync(join(ROOT, "contracts", "out", `${name}.sol`, `${name}.json`), "utf8")).abi;

interface AgentKeyMaterial { role: string; address: string; seed: string; master: string; leanSeed: string; height: number }

/** Deterministic, reproducible key material per role, cached (gitignored) for the runner to reuse. */
function keyMaterial(role: Role, address: string, height: number): AgentKeyMaterial {
  const dir = join(ROOT, "agent", ".keys", "agents");
  const path = join(dir, `${role}.json`);
  if (existsSync(path)) return JSON.parse(readFileSync(path, "utf8"));
  const tag = (k: string) => keccak256(toUtf8Bytes(`0xgeez/${k}/${role}/${address.toLowerCase()}`));
  const km: AgentKeyMaterial = { role, address, seed: tag("wots-seed"), master: tag("wots-master"), leanSeed: tag("lean-seed"), height };
  mkdirSync(dir, { recursive: true });
  writeFileSync(path, JSON.stringify(km), { mode: 0o600 });
  return km;
}

async function main(): Promise<void> {
  const d = JSON.parse(readFileSync(join(ROOT, "deployments", "testnet.json"), "utf8"));
  const env = readEnv();
  const provider = new JsonRpcProvider(d.jsonRpc, d.chainId);
  const registryAddr = d.contracts.AgentRegistry.address as string;
  if (!registryAddr) throw new Error("AgentRegistry not deployed");
  const roles = loadRoles(env);
  const abi = artifactAbi("AgentRegistry");
  const link = (hash: string) => `${d.explorer}/transaction/${hash}`;

  // Compute keys + per-agent gas estimate first; print an itemized estimate before sending anything.
  console.log("=== register agents — itemized estimate ===");
  const plan: Array<{ role: Role; address: string; wotsRoot: string; leanPk: string; gas: bigint; cost: bigint; balance: bigint }> = [];
  const feeData = await provider.getFeeData();
  const gasPrice = feeData.gasPrice ?? 10n ** 11n;
  for (const role of AGENT_ROLES) {
    const acct = roles.get(role);
    if (!acct) { console.log(`  ${role}: no key in .env — skip`); continue; }
    const km = keyMaterial(role, acct.address, d.agentKey.height);
    const wotsRoot = keygen(km.seed, km.master, km.height).root;
    const leanPk = (await LeanSigner.fromSeed(km.leanSeed)).publicKey;
    const reg = new Contract(registryAddr, abi, acct.wallet(provider));
    const gas = await reg.getFunction("register").estimateGas(wotsRoot, leanPk);
    const cost = gas * gasPrice * 115n / 100n; // +15% headroom
    const balance = await provider.getBalance(acct.address);
    console.log(`  ${role} ${acct.address}`);
    console.log(`    wotsRoot ${wotsRoot}`);
    console.log(`    leanPk   ${leanPk}`);
    console.log(`    gas ${gas}  ~${hbar(cost)} HBAR  balance ${hbar(balance)} -> after ~${hbar(balance - cost)} HBAR`);
    plan.push({ role, address: acct.address, wotsRoot, leanPk, gas, cost, balance });
  }
  const total = plan.reduce((s, p) => s + p.cost, 0n);
  console.log(`  total ~${hbar(total)} HBAR across ${plan.length} agents`);
  if (DRY) { console.log("[DRY] estimate only; nothing sent."); return; }

  d.agents ??= {};
  for (const p of plan) {
    if (p.balance - p.cost < FLOOR) { console.log(`[skip] ${p.role} would drop below 0.3 HBAR floor`); continue; }
    const acct = roles.get(p.role)!;
    const reg = new Contract(registryAddr, abi, acct.wallet(provider));
    const tx = await reg.getFunction("register")(p.wotsRoot, p.leanPk, { gasLimit: p.gas * 120n / 100n });
    await tx.wait();
    const after = await provider.getBalance(p.address);
    console.log(`[register] ${p.role} tx ${tx.hash} — spent ${hbar(p.balance - after)} HBAR, left ${hbar(after)} HBAR`);
    console.log(`           ${link(tx.hash)}`);
    d.agents[p.role] = { address: p.address, wotsRoot: p.wotsRoot, leanPk: p.leanPk, txHash: tx.hash, hashscan: link(tx.hash) };
  }
  writeFileSync(join(ROOT, "deployments", "testnet.json"), JSON.stringify(d, null, 2) + "\n");
  console.log("wrote deployments/testnet.json (.agents)");
}

main().catch((e) => { console.error("[register:agents] stopped:", (e as Error).message); process.exit(1); });
