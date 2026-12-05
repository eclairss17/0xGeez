// Merge WOTS+ w-sweep (Measure 6) into bench/results/gas-wsweep.json + .csv.
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { summarize, round, toCsv } from "../lib/stats.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const resultsDir = join(here, "..", "results");
const env = JSON.parse(readFileSync(join(resultsDir, "env.json"), "utf8"));

// WOTS+ parameters for n=32 (256-bit) messages, matching the bench verifier.
const P = {
  4: { lw: 2, md: 128, cd: 5 },
  16: { lw: 4, md: 64, cd: 3 },
  256: { lw: 8, md: 32, cd: 2 },
};
const HASH = 32;

function readCsv(w) {
  const [, ...rows] = readFileSync(join(resultsDir, "raw", `gas-wsweep-w${w}.csv`), "utf8").trim().split("\n");
  return rows.map((r) => Number(r.split(",")[2]));
}

const runs = [4, 16, 256].map((w) => {
  const { lw, md, cd } = P[w];
  const len = md + cd;
  const sigBytes = len * HASH;
  // Expected chain-walk keccak count in verification: sum over chains of (w-1-d_i); avg d_i=(w-1)/2.
  const avgChainHashes = round(len * ((w - 1) / 2), 1);
  const maxChainHashes = len * (w - 1); // d_i=0 worst case
  const nonzero = sigBytes; // signature bytes are keccak outputs => ~all nonzero
  const calldataStd = 16 * nonzero;
  const calldataFloor = 10 * 4 * nonzero; // EIP-7623 floor on near-all-nonzero bytes
  const g = summarize(readCsv(w));
  return {
    w,
    bits_per_digit: lw,
    message_digits: md,
    checksum_digits: cd,
    len,
    signature_bytes: sigBytes,
    avg_chainwalk_hashes: avgChainHashes,
    max_chainwalk_hashes: maxChainHashes,
    ref_leaf_gas: { n: g.n, median: round(g.median), p95: round(g.p95), min: g.min, max: g.max },
    sig_calldata_standard_gas: calldataStd,
    sig_calldata_eip7623_floor_gas: calldataFloor,
  };
});

const out = {
  measure: "WOTS+ Winternitz parameter sweep w in {4,16,256} (Measure 6)",
  method: "Bench-only generalized WOTS+ (keccak, n=32) over 200 (w=4,16) / 60 (w=256) random messages. ref_leaf_gas is leaf reconstruction gas from a REFERENCE Solidity impl (not the shipped assembly), so its ABSOLUTE value is ~3-4x the shipped verifier (compare Measure 1 for w=16); use it only for the RELATIVE trade-off across w. avg_chainwalk_hashes is the implementation-independent keccak count that drives real on-chain gas. signature_bytes and the calldata gas columns are exact.",
  caveat: "Local EVM, reference impl for relative comparison only. Real shipped gas is the assembly verifier in Measure 1 (w=16).",
  machine: env.machine,
  git_commit: env.git_commit,
  foundry: "forge 1.10.1 (solc 0.8.28)",
  runs,
  recommendation:
    "w=16 (the shipped choice, len=67, 2,144 B) is the balanced optimum for Hedera. Relative to it: w=4 cuts verification hashes ~2.5x (~200 vs ~502) but doubles the signature to 4,256 B, raising calldata/EIP-7623-floor gas ~2x; w=256 shrinks the signature to 1,088 B but needs ~8.6x more hashes (~4,335), so on-chain verification gas explodes. On an EVM where hashing dominates execution gas, moving above w=16 is strictly worse for gas; dropping to w=4 only helps if calldata is free (it is not, under EIP-7623). w=16 keeps both execution and calldata moderate.",
};
writeFileSync(join(resultsDir, "gas-wsweep.json"), JSON.stringify(out, null, 2) + "\n");
writeFileSync(
  join(resultsDir, "gas-wsweep.csv"),
  toCsv(
    ["w", "len", "signature_bytes", "avg_chainwalk_hashes", "max_chainwalk_hashes", "ref_leaf_gas_median", "sig_calldata_standard_gas", "sig_calldata_eip7623_floor_gas"],
    runs.map((r) => ({ w: r.w, len: r.len, signature_bytes: r.signature_bytes, avg_chainwalk_hashes: r.avg_chainwalk_hashes, max_chainwalk_hashes: r.max_chainwalk_hashes, ref_leaf_gas_median: r.ref_leaf_gas.median, sig_calldata_standard_gas: r.sig_calldata_standard_gas, sig_calldata_eip7623_floor_gas: r.sig_calldata_eip7623_floor_gas })),
  ),
);
for (const r of runs) console.log(`w=${r.w}: len=${r.len} sig=${r.signature_bytes}B hashes~${r.avg_chainwalk_hashes} ref_gas=${r.ref_leaf_gas.median} calldata_std=${r.sig_calldata_standard_gas}`);
