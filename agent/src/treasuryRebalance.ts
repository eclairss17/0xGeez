// Live treasury_rebalance on Hedera testnet via Bonzo Finance (Aave v2 fork). AGENT_4 supplies a tiny
// amount of native HBAR through the WETHGateway (depositETH -> aWHBAR) then unwinds it (approve aWHBAR +
// withdrawETH). Calls are sent with an explicit gasLimit so a contract revert produces a real failed tx
// we can record (rather than an ethers pre-flight throw). If the live path reverts, we record the revert
// tx, fall back to the in-memory mock, and label those steps SIMULATED — no retry loop. Prints an
// itemized estimate; keeps AGENT_4 above the 0.3 HBAR floor.
//
//   DRY=1 npm run treasury   # estimate only
//   npm run treasury
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { Contract, JsonRpcProvider } from "ethers";
import { WETH_GATEWAY_ABI, ATOKEN_ABI } from "./defi/bonzo.js";
import { MockTreasuryAdapter } from "./defi/types.js";
import { loadRoles } from "./accounts.js";
import { loadOrInitLive, addSpend, saveLive } from "./swarm/liveRecord.js";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const DRY = process.env.DRY === "1";
const FLOOR = 300_000_000_000_000_000n;
const TINYBAR_TO_WEIBAR = 10_000_000_000n;
const AMOUNT_TINYBAR = 5_000_000n; // 0.05 HBAR — smallest sensible supply
const hbar = (w: bigint) => (Number(w) / 1e18).toFixed(4);

function readEnv(): Record<string, string> {
  const env: Record<string, string> = {};
  for (const l of readFileSync(join(ROOT, ".env"), "utf8").split("\n")) { const m = l.match(/^([A-Z0-9_]+)=(.*)$/); if (m) env[m[1]] = m[2]; }
  return env;
}

interface SendResult { ok: boolean; hash?: string; err?: string }
async function send(fn: () => Promise<{ hash: string; wait: () => Promise<{ status?: number | null } | null> }>): Promise<SendResult> {
  try {
    const tx = await fn();
    const rc = await tx.wait();
    return { ok: (rc?.status ?? 1) === 1, hash: tx.hash };
  } catch (e) {
    const any = e as { receipt?: { hash?: string }; transaction?: { hash?: string }; transactionHash?: string; shortMessage?: string; message?: string };
    return { ok: false, hash: any.receipt?.hash ?? any.transaction?.hash ?? any.transactionHash, err: any.shortMessage ?? any.message };
  }
}

async function main(): Promise<void> {
  const d = JSON.parse(readFileSync(join(ROOT, "deployments", "testnet.json"), "utf8"));
  const env = readEnv();
  const provider = new JsonRpcProvider(d.jsonRpc, d.chainId);
  const roles = loadRoles(env);
  const agent = roles.get("AGENT_4");
  if (!agent) throw new Error("AGENT_4 key required in .env");
  const wallet = agent.wallet(provider);
  const defi = d.defi;
  const gateway = new Contract(defi.wethGateway, WETH_GATEWAY_ABI, wallet);
  const aToken = new Contract(defi.aWHBAR, ATOKEN_ABI, wallet);
  const link = (h: string) => `${d.explorer}/transaction/${h}`;
  const valueWei = AMOUNT_TINYBAR * TINYBAR_TO_WEIBAR;

  const bal0 = await provider.getBalance(wallet.address);
  console.log("=== treasury_rebalance (Bonzo) — itemized estimate ===");
  console.log(`  AGENT_4 ${wallet.address}  balance ${hbar(bal0)} HBAR`);
  console.log(`  deposit ${hbar(valueWei)} HBAR to Bonzo (WETHGateway ${defi.wethGateway}), then withdraw it back`);
  console.log(`  + gas for depositETH, approve(aWHBAR), withdrawETH (~0.1-0.3 HBAR each); deposit returns on withdraw`);
  console.log(`  if Bonzo reverts: record the revert tx, fall back to mock (SIMULATED), no loop`);
  if (bal0 < valueWei + FLOOR) throw new Error("AGENT_4 balance too low for deposit + floor");
  if (DRY) { console.log("[DRY] estimate only; nothing sent."); return; }

  const livePath = join(ROOT, "dashboard", "data", "live.json");
  const rec = loadOrInitLive(livePath, d.contracts);

  // Live deposit (explicit gasLimit so a revert is a real recordable tx, not a pre-flight throw).
  let prev = bal0;
  const dep = await send(() => gateway.getFunction("depositETH")(defi.lendingPool, wallet.address, 0, { value: valueWei, gasLimit: 1_200_000 }));
  let now = await provider.getBalance(wallet.address);
  addSpend(rec, "AGENT_4", prev - now);

  if (dep.ok && dep.hash) {
    console.log(`[deposit] LIVE tx ${dep.hash} — ${hbar(prev - now)} HBAR  ${link(dep.hash)}`);
    rec.events.push({ label: "treasury.deposit", scenario: "treasury_rebalance", txId: dep.hash, hashscan: link(dep.hash), detail: { protocol: "bonzo", amountTinybar: AMOUNT_TINYBAR.toString() } });

    prev = now;
    await send(() => aToken.getFunction("approve")(defi.wethGateway, AMOUNT_TINYBAR, { gasLimit: 200_000 }));
    const wd = await send(() => gateway.getFunction("withdrawETH")(defi.lendingPool, AMOUNT_TINYBAR, wallet.address, { gasLimit: 1_200_000 }));
    now = await provider.getBalance(wallet.address);
    addSpend(rec, "AGENT_4", prev - now);
    if (wd.ok && wd.hash) {
      console.log(`[withdraw] LIVE tx ${wd.hash} — net ${hbar(prev - now)} HBAR  ${link(wd.hash)}`);
      rec.events.push({ label: "treasury.withdraw", scenario: "treasury_rebalance", txId: wd.hash, hashscan: link(wd.hash), detail: { protocol: "bonzo", amountTinybar: AMOUNT_TINYBAR.toString() } });
    } else {
      console.log(`[withdraw] REVERTED${wd.hash ? ` tx ${wd.hash}` : ""}: ${wd.err}; falling back to mock (SIMULATED)`);
      if (wd.hash) rec.events.push({ label: "treasury.withdraw(revert)", scenario: "treasury_rebalance", txId: wd.hash, hashscan: link(wd.hash), detail: { reverted: true, error: wd.err } });
      const mock = new MockTreasuryAdapter(AMOUNT_TINYBAR);
      await mock.withdraw(AMOUNT_TINYBAR); // SIMULATED unwind; replay keeps treasury_rebalance SIMULATED
      console.log(`[withdraw] mock unwind ${AMOUNT_TINYBAR} tinybar (SIMULATED)`);
    }
  } else {
    console.log(`[deposit] REVERTED${dep.hash ? ` tx ${dep.hash}` : ""}: ${dep.err}; falling back to mock (SIMULATED)`);
    if (dep.hash) rec.events.push({ label: "treasury.deposit(revert)", scenario: "treasury_rebalance", txId: dep.hash, hashscan: link(dep.hash), detail: { reverted: true, error: dep.err } });
    const mock = new MockTreasuryAdapter(0n);
    await mock.deposit(AMOUNT_TINYBAR);
    await mock.withdraw(AMOUNT_TINYBAR);
    console.log(`[mock] deposit+withdraw ${AMOUNT_TINYBAR} tinybar (SIMULATED); treasury_rebalance stays SIMULATED in replay`);
  }

  saveLive(livePath, rec);
  console.log("wrote dashboard/data/live.json (treasury_rebalance)");
}

main().catch((e) => { console.error("[treasury] stopped:", (e as Error).message); process.exit(1); });
