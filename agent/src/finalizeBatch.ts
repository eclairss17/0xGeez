// Finalizes the honest aggregation batch after its challenge window elapses (the deployed pool's window
// is immutable at deployments.params.challengeWindowSec, so there is no short-window option — this just
// waits for it). Reads the honest batch id/postedAt from dashboard/data/live.json, verifies the window has
// passed, calls finalize once, and appends the finalize(honest) event. No loop: if the window is still
// open it prints the remaining time and exits.
//   npm run pool:finalize
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { Contract, JsonRpcProvider, type InterfaceAbi } from "ethers";
import { loadRoles } from "./accounts.js";
import { loadOrInitLive, addSpend, saveLive } from "./swarm/liveRecord.js";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const hbar = (w: bigint) => (Number(w) / 1e18).toFixed(4);

function readEnv(): Record<string, string> {
  const env: Record<string, string> = {};
  for (const l of readFileSync(join(ROOT, ".env"), "utf8").split("\n")) { const m = l.match(/^([A-Z0-9_]+)=(.*)$/); if (m) env[m[1]] = m[2]; }
  return env;
}
const artifactAbi = (name: string): InterfaceAbi =>
  JSON.parse(readFileSync(join(ROOT, "contracts", "out", `${name}.sol`, `${name}.json`), "utf8")).abi;

async function main(): Promise<void> {
  const d = JSON.parse(readFileSync(join(ROOT, "deployments", "testnet.json"), "utf8"));
  const env = readEnv();
  const provider = new JsonRpcProvider(d.jsonRpc, d.chainId);
  const livePath = join(ROOT, "dashboard", "data", "live.json");
  const rec = loadOrInitLive(livePath, d.contracts);
  const honest = [...rec.events].reverse().find((e) => e.label === "postBatch(honest)");
  if (!honest?.detail) throw new Error("no honest batch recorded in live.json; run npm run pool:fraud first");
  if (rec.events.some((e) => e.label === "finalize(honest)")) { console.log("honest batch already finalized"); return; }

  const batchId = Number(honest.detail.batchId);
  const postedAtMs = Number(honest.detail.postedAtMs);
  const windowSec = Number(honest.detail.challengeWindowSec ?? d.params.challengeWindowSec);
  const readyAtMs = postedAtMs + windowSec * 1000;
  const remainingMs = readyAtMs - Date.now();
  if (remainingMs > 0) {
    console.log(`challenge window still open for batch #${batchId}: ~${Math.ceil(remainingMs / 1000)}s remaining (ready ${new Date(readyAtMs).toISOString()}). Re-run after then.`);
    return;
  }

  const roles = loadRoles(env);
  const aggregator = roles.get("AGGREGATOR")!;
  const pool = new Contract(d.contracts.AggregationPool.address, artifactAbi("AggregationPool"), aggregator.wallet(provider));
  const b0 = await provider.getBalance(aggregator.address);
  const tx = await pool.getFunction("finalize")(batchId);
  await tx.wait();
  const b1 = await provider.getBalance(aggregator.address);
  addSpend(rec, "AGGREGATOR", b0 - b1);
  const link = `${d.explorer}/transaction/${tx.hash}`;
  console.log(`[finalize] honest batch #${batchId} tx ${tx.hash} — ${hbar(b0 - b1)} HBAR`);
  console.log(`           ${link}`);
  rec.events.push({ label: "finalize(honest)", scenario: "aggregator_fraud", txId: tx.hash, hashscan: link, detail: { batchId } });
  saveLive(livePath, rec);
  console.log("wrote dashboard/data/live.json (appended finalize(honest))");
}

main().catch((e) => { console.error("[pool:finalize] stopped:", (e as Error).message); process.exit(1); });
