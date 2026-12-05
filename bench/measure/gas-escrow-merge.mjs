// Merge escrow/pool gas raw CSV (Measure 3) into bench/results/gas-escrow-pool.json + .csv.
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { summarize, round, toCsv } from "../lib/stats.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const resultsDir = join(here, "..", "results");
const env = JSON.parse(readFileSync(join(resultsDir, "env.json"), "utf8"));
const [, ...rows] = readFileSync(join(resultsDir, "raw", "gas-escrow-pool.csv"), "utf8").trim().split("\n");

const byFn = {};
for (const r of rows) {
  const [fn, , gas] = r.split(",");
  (byFn[fn] ??= []).push(Number(gas));
}

const order = ["lock", "releaseDirect", "releaseViaBatch", "proveSubstitution", "proveOvercharge", "refundExpired", "bondMerchant", "postBatch", "challenge", "finalize", "pool.bond"];
const fns = order.filter((f) => byFn[f]).concat(Object.keys(byFn).filter((f) => !order.includes(f)));

const funcs = fns.map((fn) => {
  const s = summarize(byFn[fn]);
  return { fn, contract: fn.startsWith("pool.") || ["postBatch", "challenge", "finalize"].includes(fn) ? "AggregationPool" : "Escrow", n: s.n, min: s.min, median: round(s.median), p95: round(s.p95), max: s.max, mean: round(s.mean) };
});

const out = {
  measure: "Escrow + AggregationPool function gas (Measure 3)",
  method: "Local EVM (Foundry 1.10.1 / solc 0.8.28, cancun, optimizer 10000, via_ir). Controlled inputs; real height-6 WOTS+ tree backs direct releases (digit distribution flows through releaseDirect). Each gas is the cost a caller pays (incl. CALL), excluding the 21,000 tx intrinsic and top-level calldata.",
  caveat: "Local EVM opcode gas, NOT Hedera testnet gas. First bond is a cold SSTORE; releaseDirect inherits the WOTS+ digit distribution (see gas-wots).",
  machine: env.machine,
  git_commit: env.git_commit,
  foundry: "forge 1.10.1 (solc 0.8.28)",
  functions: funcs,
};
writeFileSync(join(resultsDir, "gas-escrow-pool.json"), JSON.stringify(out, null, 2) + "\n");
writeFileSync(join(resultsDir, "gas-escrow-pool.csv"), toCsv(["fn", "contract", "n", "min", "median", "p95", "max", "mean"], funcs));
for (const f of funcs) console.log(`${f.fn} (${f.contract}): median=${f.median} n=${f.n}`);
