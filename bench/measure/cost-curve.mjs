// Measure 2: per-payment on-chain cost curve, direct release vs pooled (optimistic) release.
// Pure arithmetic over MEASURED gas (Measures 1 & 3); load-independent. Finds break-even batch size N
// and the on-chain bytes-per-payment compression (full 2,471 B WOTS+ signature on-chain for direct,
// vs a shared 32 B root/N plus a log2(N) inclusion proof for pooled; the signature itself goes to HCS
// and only touches chain on a challenge).
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { round, toCsv } from "../lib/stats.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const resultsDir = join(here, "..", "results");
const env = JSON.parse(readFileSync(join(resultsDir, "env.json"), "utf8"));
const escrow = JSON.parse(readFileSync(join(resultsDir, "gas-escrow-pool.json"), "utf8"));
const med = (fn) => escrow.functions.find((f) => f.fn === fn).median;

const INTRINSIC = 21000;
const G_ZERO = 4, G_NONZERO = 16; // standard calldata (also implies EIP-7623 floor via tokens)
const HASH = 32;

// Measured execution gas (contract-to-contract) for the escrow/pool entrypoints.
const exec = {
  releaseDirect: med("releaseDirect"),
  releaseViaBatch: med("releaseViaBatch"),
  postBatch: med("postBatch"),
  finalize: med("finalize"),
};

// Calldata byte models (exact ABI layout). Signature bytes are keccak outputs => treat as nonzero.
// EIP-7623 tx gas = max(intrinsic + standard_calldata + exec, intrinsic + floor_calldata).
function txGas(execGas, nonzero, zero) {
  const std = G_NONZERO * nonzero + G_ZERO * zero;
  const floor = 10 * (zero + 4 * nonzero);
  return Math.max(INTRINSIC + std + execGas, INTRINSIC + floor);
}
const H = 10; // XMSS height used for the curve (matches Measure 1 h=10)
// releaseDirect(bytes32 id, uint256 leaf, bytes32[67] sig, bytes32[] path):
//   4 selector + id(32,nz) + leaf(32,z) + sig(2144,nz) + pathOffset(32,z) + pathLen(32,z) + h*32(nz)
const directSigBytes = 2144 + H * HASH;
const directPerPayment = txGas(exec.releaseDirect, 4 + 32 + directSigBytes, 32 + 32 + 32);

// pooled: each payment is releaseViaBatch (inclusion proof only); the batch is posted + finalized once.
function pooledPerPayment(N) {
  const depth = Math.ceil(Math.log2(Math.max(N, 1)));
  // releaseViaBatch(id, batchId, leaf, sigHash, bytes32[] inclusion, index):
  //   4 + id(32,nz) + batchId(32,z) + leaf(32,z) + sigHash(32,nz) + inclOffset(32,z) + index(32,z)
  //   + inclLen(32,z) + depth*32(nz)
  const rvb = txGas(exec.releaseViaBatch, 4 + 32 + 32 + depth * HASH, 32 + 32 + 32 + 32 + 32);
  // Amortized postBatch + finalize (each a full tx).
  const postTx = txGas(exec.postBatch, 4 + 32 + 32, 32); // claimsRoot(nz), proofDigest(nz), count(z)
  const finTx = txGas(exec.finalize, 4, 32);
  return round(rvb + (postTx + finTx) / N, 0);
}

// On-chain bytes per payment (optimistic path; signature lives on HCS, not chain).
function bytesPerPayment(N) {
  const depth = Math.ceil(Math.log2(Math.max(N, 1)));
  const direct = 2471; // full signature blob on-chain (as stated in PLAN/README)
  const pooled = round(HASH / N + depth * HASH, 2); // shared root share + inclusion proof words
  return { direct, pooled, compression: round(direct / pooled, 1) };
}

const Ns = [1, 2, 4, 8, 16, 32, 64, 128, 256, 512, 1024];
const curve = Ns.map((N) => {
  const pooled = pooledPerPayment(N);
  const b = bytesPerPayment(N);
  return {
    N,
    direct_gas_per_payment: round(directPerPayment, 0),
    pooled_gas_per_payment: pooled,
    gas_saving_pct: round((1 - pooled / directPerPayment) * 100, 1),
    onchain_bytes_direct: b.direct,
    onchain_bytes_pooled: b.pooled,
    bytes_compression: b.compression,
  };
});
const breakEven = curve.find((r) => r.pooled_gas_per_payment < r.direct_gas_per_payment)?.N ?? null;

const out = {
  measure: "Per-payment cost curve: direct vs pooled (Measure 2)",
  method: "Arithmetic over MEASURED gas (Measures 1 & 3). Direct = full EOA releaseDirect tx (intrinsic + WOTS+ signature calldata + exec). Pooled = per-payment releaseViaBatch tx + amortized (postBatch+finalize)/N; the signature is published to HCS, not on-chain, and only a challenged claim re-submits it. XMSS height h=10.",
  caveat: "Local EVM gas, not Hedera. Optimistic path (no challenges). Calldata byte layout is exact ABI; signature bytes treated as non-zero (keccak outputs).",
  machine: env.machine,
  git_commit: env.git_commit,
  direct_gas_per_payment: round(directPerPayment, 0),
  break_even_N: breakEven,
  curve,
};
writeFileSync(join(resultsDir, "cost-curve.json"), JSON.stringify(out, null, 2) + "\n");
writeFileSync(join(resultsDir, "cost-curve.csv"), toCsv(["N", "direct_gas_per_payment", "pooled_gas_per_payment", "gas_saving_pct", "onchain_bytes_direct", "onchain_bytes_pooled", "bytes_compression"], curve));
console.log(`direct=${round(directPerPayment, 0)} gas/payment; break-even N=${breakEven}`);
for (const r of curve) console.log(`N=${r.N}: pooled=${r.pooled_gas_per_payment} (${r.gas_saving_pct}% saved), bytes/payment ${r.onchain_bytes_pooled} (x${r.bytes_compression})`);
