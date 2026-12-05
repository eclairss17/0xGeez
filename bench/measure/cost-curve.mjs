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
const wots = JSON.parse(readFileSync(join(resultsDir, "gas-wots.json"), "utf8"));
const med = (fn) => escrow.functions.find((f) => f.fn === fn).median;
const h10 = wots.runs.find((r) => r.height === 10);
const verifyDirectPerSigTx = h10.full_tx_estimate.billed_gas; // full EOA tx to verify one PQ sig directly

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
// Amortized per-signature AUTHORIZATION cost under the pool: a claim's only guaranteed on-chain cost
// is its 1/N share of posting + finalizing the batch root; the signature lives on HCS and is verified
// on-chain only if challenged. This is the "gas per signature" the gas-cliff pitch refers to.
function authorizePoolPerSig(N) {
  const postTx = txGas(exec.postBatch, 4 + 32 + 32, 32);
  const finTx = txGas(exec.finalize, 4, 32);
  return round((postTx + finTx) / N, 1);
}
const curve = Ns.map((N) => {
  const pooled = pooledPerPayment(N);
  const b = bytesPerPayment(N);
  const authSig = authorizePoolPerSig(N);
  return {
    N,
    // Metric A: per-signature verification/authorization (the gas-cliff headline)
    verify_direct_per_sig: verifyDirectPerSigTx,
    authorize_pool_per_sig: authSig,
    authorize_reduction_x: round(verifyDirectPerSigTx / authSig, 1),
    // Metric B: full per-payment settlement (incl. escrow release)
    settle_direct_per_payment: round(directPerPayment, 0),
    settle_pool_per_payment: pooled,
    settle_saving_pct: round((1 - pooled / directPerPayment) * 100, 1),
    // On-chain bytes per payment (optimistic path)
    onchain_bytes_direct: b.direct,
    onchain_bytes_pooled: b.pooled,
    bytes_compression: b.compression,
  };
});
const breakEven = curve.find((r) => r.settle_pool_per_payment < r.settle_direct_per_payment)?.N ?? null;
const authBreakEven = curve.find((r) => r.authorize_pool_per_sig < r.verify_direct_per_sig)?.N ?? null;

const out = {
  measure: "Per-payment cost curve: direct vs pooled (Measure 2)",
  method: "Arithmetic over MEASURED gas (Measures 1 & 3). Two metrics. (A) Per-signature verification/authorization: direct = full EOA verifyAndConsume tx (Measure 1 h=10); pooled = amortized (postBatch+finalize)/N (the signature lives on HCS, verified on-chain only on challenge) — this is the gas-cliff headline. (B) Full per-payment settlement: direct = releaseDirect EOA tx; pooled = releaseViaBatch tx + amortized (postBatch+finalize)/N. EIP-7623 tx gas = max(intrinsic+std_calldata+exec, intrinsic+floor_calldata). XMSS height h=10.",
  caveat: "Local EVM gas, not Hedera. Optimistic path (no challenges). docs/API.md's pool '4200 gas/payment' matches metric (A) authorization amortization (modelled); metric (B) full settlement is higher because each release is its own on-chain tx.",
  machine: env.machine,
  git_commit: env.git_commit,
  verify_direct_per_sig: verifyDirectPerSigTx,
  authorize_break_even_N: authBreakEven,
  settle_direct_per_payment: round(directPerPayment, 0),
  settle_break_even_N: breakEven,
  curve,
};
writeFileSync(join(resultsDir, "cost-curve.json"), JSON.stringify(out, null, 2) + "\n");
writeFileSync(join(resultsDir, "cost-curve.csv"), toCsv(["N", "verify_direct_per_sig", "authorize_pool_per_sig", "authorize_reduction_x", "settle_direct_per_payment", "settle_pool_per_payment", "settle_saving_pct", "onchain_bytes_direct", "onchain_bytes_pooled", "bytes_compression"], curve));
console.log(`verify direct/sig=${verifyDirectPerSigTx}; authorize break-even N=${authBreakEven}; settle break-even N=${breakEven}`);
for (const r of curve) console.log(`N=${r.N}: authorize/sig=${r.authorize_pool_per_sig} (${r.authorize_reduction_x}x) | settle=${r.settle_pool_per_payment} (${r.settle_saving_pct}%) | bytes/pay ${r.onchain_bytes_pooled} (x${r.bytes_compression})`);
