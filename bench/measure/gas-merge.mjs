// Merge WOTS+ gas raw CSVs (Measure 1) into bench/results/gas-wots.json + gas-wots.csv.
// Execution gas = cost as a CALLING contract (e.g. Escrow) sees it; it excludes the 21,000 tx
// intrinsic and top-level calldata gas, which are reported separately (EIP-7623 standard vs floor).
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { summarize, round, toCsv } from "../lib/stats.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const resultsDir = join(here, "..", "results");
const rawDir = join(resultsDir, "raw");
const env = JSON.parse(readFileSync(join(resultsDir, "env.json"), "utf8"));
const heights = [4, 10, 16, 20];
const INTRINSIC = 21000;

function readCsv(path) {
  const [header, ...rows] = readFileSync(path, "utf8").trim().split("\n");
  const cols = header.split(",");
  return rows.map((r) => Object.fromEntries(r.split(",").map((v, i) => [cols[i], Number(v)])));
}

const runs = heights.map((h) => {
  const exec = readCsv(join(rawDir, `gas-wots-h${h}.csv`));
  const verify = summarize(exec.map((r) => r.verify_gas));
  const consume = summarize(exec.map((r) => r.consume_gas));
  const cd = readCsv(join(rawDir, `gas-wots-cd-h${h}.csv`))[0];
  const tokens = cd.zero_bytes + 4 * cd.nonzero_bytes; // EIP-7623 token count (zero=1, nonzero=4)
  const stdCalldata = 4 * cd.zero_bytes + 16 * cd.nonzero_bytes; // = 4 * tokens
  const floorCalldata = 10 * tokens; // EIP-7623 TOTAL_COST_FLOOR_PER_TOKEN = 10
  // Full EOA tx (verifyAndConsume as entrypoint): EIP-7623 pays the larger of the two paths.
  const txStandardPath = INTRINSIC + stdCalldata + round(consume.median);
  const txFloorPath = INTRINSIC + floorCalldata;
  return {
    height: h,
    n: verify.n,
    verify_gas: mapRound(verify),
    verify_and_consume_gas: mapRound(consume),
    calldata: {
      bytes: cd.calldata_bytes,
      zero_bytes: cd.zero_bytes,
      nonzero_bytes: cd.nonzero_bytes,
      standard_calldata_gas: stdCalldata,
      eip7623_floor_calldata_gas: floorCalldata,
    },
    full_tx_estimate: {
      intrinsic: INTRINSIC,
      standard_path_gas: txStandardPath,
      eip7623_floor_path_gas: txFloorPath,
      billed_gas: Math.max(txStandardPath, txFloorPath),
      path_billed: txStandardPath >= txFloorPath ? "standard" : "eip7623-floor",
    },
  };
});

function mapRound(s) {
  return { n: s.n, min: s.min, median: round(s.median), p95: round(s.p95), max: s.max, mean: round(s.mean) };
}

const out = {
  measure: "On-chain WOTS+ verification gas (Measure 1)",
  method: "Local EVM (Foundry 1.10.1 / solc 0.8.28, cancun, optimizer 10000, via_ir). 1,000 random messages per XMSS height. verify = view (crypto only); verifyAndConsume = +leaf bitmap SSTORE_SET + event, fresh leaf word per sample (state reset). Execution gas is contract-to-contract (excludes tx intrinsic + top-level calldata). Auth-path siblings arbitrary; leafHash is message-independent.",
  caveat: "Local EVM opcode gas, NOT Hedera testnet gas. Hedera's fee schedule differs (HIP-1249 removed the min-gas floor). Treat as EVM-indicative; testnet cross-check pending a funded account.",
  machine: env.machine,
  git_commit: env.git_commit,
  foundry: "forge 1.10.1 (solc 0.8.28)",
  runs,
};
writeFileSync(join(resultsDir, "gas-wots.json"), JSON.stringify(out, null, 2) + "\n");

const csvRows = runs.map((r) => ({
  height: r.height,
  n: r.n,
  verify_median: r.verify_gas.median,
  verify_p95: r.verify_gas.p95,
  consume_median: r.verify_and_consume_gas.median,
  consume_p95: r.verify_and_consume_gas.p95,
  consume_min: r.verify_and_consume_gas.min,
  consume_max: r.verify_and_consume_gas.max,
  calldata_bytes: r.calldata.bytes,
  calldata_std_gas: r.calldata.standard_calldata_gas,
  calldata_eip7623_floor_gas: r.calldata.eip7623_floor_calldata_gas,
  full_tx_billed_gas: r.full_tx_estimate.billed_gas,
  full_tx_path: r.full_tx_estimate.path_billed,
}));
writeFileSync(
  join(resultsDir, "gas-wots.csv"),
  toCsv(Object.keys(csvRows[0]), csvRows),
);
// Committed per-sample raw (all 1,000 samples × 4 heights) so public claims are backed by
// committed data, not only summaries. bench/results/raw/ is gitignored; this file is not.
const allSamples = heights.flatMap((h) =>
  readCsv(join(rawDir, `gas-wots-h${h}.csv`)).map((r) => ({ height: r.height, i: r.i, verify_gas: r.verify_gas, consume_gas: r.consume_gas })),
);
writeFileSync(join(resultsDir, "gas-wots-samples.csv"), toCsv(["height", "i", "verify_gas", "consume_gas"], allSamples));

console.log("gas-wots.json + gas-wots.csv + gas-wots-samples.csv written");
for (const r of runs) console.log(`h=${r.height}: verifyAndConsume median=${r.verify_and_consume_gas.median} p95=${r.verify_and_consume_gas.p95} | calldata ${r.calldata.bytes}B std=${r.calldata.standard_calldata_gas} floor=${r.calldata.eip7623_floor_calldata_gas} | full-tx≈${r.full_tx_estimate.billed_gas} (${r.full_tx_estimate.path_billed})`);
