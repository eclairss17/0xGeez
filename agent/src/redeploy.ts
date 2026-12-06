// Frugal redeploy of ONLY AggregationPool + Escrow, with the tinybar minBond fix, reusing the existing
// WotsVerifier and AgentRegistry (constructor wiring allows it: Pool takes the verifier; Escrow takes
// the verifier + the new pool). Prints an itemized HBAR estimate and only proceeds if >= 1 HBAR would
// remain. Gas limits are eth_estimateGas + 10% (Hedera charges >= 80% of the limit, so keep it tight).
//   DRY=1 npm run redeploy   # estimate only, sends nothing
//   npm run redeploy
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { ContractFactory, JsonRpcProvider, type InterfaceAbi } from "ethers";
import { loadRoles, resolveRole, type Role } from "./accounts.js";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const DRY = process.env.DRY === "1";
const ONE_HBAR = 10n ** 18n;

function readEnv(): Record<string, string> {
  const p = join(ROOT, ".env");
  if (!existsSync(p)) return {};
  const env: Record<string, string> = {};
  for (const l of readFileSync(p, "utf8").split("\n")) { const m = l.match(/^([A-Z0-9_]+)=(.*)$/); if (m) env[m[1]] = m[2]; }
  return env;
}
function artifact(name: string): { abi: InterfaceAbi; bytecode: string } {
  const j = JSON.parse(readFileSync(join(ROOT, "contracts", "out", `${name}.sol`, `${name}.json`), "utf8"));
  return { abi: j.abi, bytecode: j.bytecode.object };
}
const hbar = (w: bigint) => (Number(w) / 1e18).toFixed(4);

async function main(): Promise<void> {
  const d = JSON.parse(readFileSync(join(ROOT, "deployments", "testnet.json"), "utf8"));
  const env = readEnv();
  const verifier = d.contracts.WotsVerifier.address as string | null;
  if (!verifier) throw new Error("WotsVerifier not deployed; run full deploy first");
  const minBond = BigInt(d.params.minBondTinybar ?? "10000000");
  const window = Number(d.params.challengeWindowSec ?? 300);
  const roles = loadRoles(env);
  const deployer = resolveRole(roles, (process.env.DEPLOYER_ROLE as Role) ?? "OPERATOR", "OPERATOR");
  if (!deployer) throw new Error("no deployer role key in .env");
  const from = deployer.address;

  const provider = new JsonRpcProvider(d.jsonRpc, d.chainId);
  const P = artifact("AggregationPool");
  const E = artifact("Escrow");
  const oldPool = d.contracts.AggregationPool.address ?? verifier; // placeholder for the estimate only

  const poolData = (await new ContractFactory(P.abi, P.bytecode).getDeployTransaction(verifier, minBond, window)).data!;
  const escrowData = (await new ContractFactory(E.abi, E.bytecode).getDeployTransaction(verifier, oldPool, minBond)).data!;
  const gasPool = await provider.estimateGas({ from, data: poolData });
  const gasEscrow = await provider.estimateGas({ from, data: escrowData });
  const feeData = await provider.getFeeData();
  const gasPrice = feeData.gasPrice ?? 10n ** 11n; // weibar per gas fallback
  const estTotal = (gasPool + gasEscrow) * gasPrice * 110n / 100n; // +10% headroom (Hedera bills >=80% of limit)
  const balance = await provider.getBalance(from);

  console.log("=== redeploy estimate (reusing WotsVerifier + AgentRegistry) ===");
  console.log(`  AggregationPool  gas ${gasPool}  ~${hbar(gasPool * gasPrice)} HBAR`);
  console.log(`  Escrow           gas ${gasEscrow}  ~${hbar(gasEscrow * gasPrice)} HBAR`);
  console.log(`  total (+10%)     ~${hbar(estTotal)} HBAR`);
  console.log(`  balance ${hbar(balance)} HBAR -> remaining after ~${hbar(balance - estTotal)} HBAR`);

  if (balance - estTotal < ONE_HBAR) {
    console.log(`[abort] remaining would be < 1 HBAR floor; not deploying. Top up and retry.`);
    return;
  }
  if (DRY) { console.log("[DRY] estimate only; nothing sent."); return; }

  const wallet = deployer.wallet(provider);
  const pool = await new ContractFactory(P.abi, P.bytecode, wallet).deploy(verifier, minBond, window, { gasLimit: gasPool * 110n / 100n });
  await pool.waitForDeployment();
  const poolAddr = await pool.getAddress();
  const escrow = await new ContractFactory(E.abi, E.bytecode, wallet).deploy(verifier, poolAddr, minBond, { gasLimit: gasEscrow * 110n / 100n });
  await escrow.waitForDeployment();

  d.contracts.AggregationPool = { address: poolAddr, txHash: pool.deploymentTransaction()?.hash ?? null };
  d.contracts.Escrow = { address: await escrow.getAddress(), txHash: escrow.deploymentTransaction()?.hash ?? null };
  d.redeployedAtIso = new Date().toISOString();
  writeFileSync(join(ROOT, "deployments", "testnet.json"), JSON.stringify(d, null, 2) + "\n");
  const left = await provider.getBalance(from);
  console.log(`AggregationPool ${poolAddr}`);
  console.log(`Escrow          ${d.contracts.Escrow.address}`);
  console.log(`spent ~${hbar(balance - left)} HBAR, left ${hbar(left)} HBAR; wrote deployments/testnet.json`);
}

main().catch((e) => { console.error("[redeploy] stopped:", e.message); process.exit(1); });
