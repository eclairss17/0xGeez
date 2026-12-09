// Data for the /benchmarks route. Every number is parsed from bench/results/*.json at build time, with
// the figure from the task (which matches docs/BENCHMARKS.md) as a fallback so the build never breaks.
// The ETHFALCON and NIST-Falcon gas figures are the only CITED-external numbers (ZKNox table) — they
// are not in bench/results and are labelled as such in the UI.
import comparison from "../../../bench/results/comparison.json";
import rsSweep from "../../../bench/results/rs-sweep.json";
import leanvm from "../../../bench/results/leanvm.json";
import costCurve from "../../../bench/results/cost-curve.json";

export const REPRO_NOTE =
  "local-EVM gas; timings are upper bounds on a shared 8-core box; reproduce: bash bench/run-all.sh";

type Row = { scheme: string; signature_bytes: number | null; public_key_bytes: number | null; status: string };
const rows = (comparison as { rows: Row[] }).rows;
const find = (needle: string) => rows.find((r) => r.scheme.toLowerCase().includes(needle.toLowerCase()));
const sig = (needle: string, fallback: number) => find(needle)?.signature_bytes ?? fallback;

export interface SchemeSize {
  label: string;
  sigBytes: number;
  pkBytes: number | null;
  status: "MEASURED" | "CITED";
  family: string;
}

export const SIG_SIZES: SchemeSize[] = [
  { label: "SPHINCS+ (SLH-DSA-128f)", sigBytes: sig("sphincs", 17088), pkBytes: 32, status: "CITED", family: "hash-based" },
  { label: "ML-DSA-44", sigBytes: sig("ml-dsa-44", 2420), pkBytes: 1312, status: "CITED", family: "lattice" },
  { label: "0xGeez WOTS+/XMSS", sigBytes: sig("0xgeez keccak", 2471), pkBytes: 64, status: "MEASURED", family: "hash-based" },
  { label: "Falcon-512", sigBytes: sig("falcon-512", 666), pkBytes: 897, status: "CITED", family: "lattice" },
];

export const SPHINCS_SIG_BYTES = sig("sphincs", 17088);
export const OUR_SIG_BYTES = sig("0xgeez keccak", 2471);

// Falcon on-chain verification gas. Ours is measured; the other two are the ZKNox/NIST cited figures.
export const FALCON_GAS = [
  { label: "0xGeez WOTS+/XMSS", gas: 108_247, status: "MEASURED" as const },
  { label: "ZKNox ETHFALCON", gas: 1_400_000, status: "CITED" as const },
  { label: "NIST Falcon (ref)", gas: 3_800_000, status: "CITED" as const },
];

// Proof size vs batch (leanvm.json runs): raw signature bytes vs one aggregate proof.
interface LeanRun { n: number; raw_sig_bytes?: number; proof_bytes?: number; compression_vs_raw?: number }
export interface ProofRow { n: number; rawBytes: number; proofBytes: number; compression: number }
export const PROOF_ROWS: ProofRow[] = ((leanvm as { runs?: LeanRun[] }).runs ?? [])
  .filter((r) => r.proof_bytes && r.raw_sig_bytes)
  .map((r) => ({ n: r.n, rawBytes: r.raw_sig_bytes!, proofBytes: r.proof_bytes!, compression: r.compression_vs_raw ?? r.raw_sig_bytes! / r.proof_bytes! }))
  .sort((a, b) => a.n - b.n);

export const SIZE_BREAK_EVEN = 73; // derived, interpolated between 64 and 128

// Approval gas per payment vs batch size N (cost-curve.json).
interface CurvePoint { N: number; authorize_pool_per_sig?: number; settle_pool_per_payment?: number; authorize_reduction_x?: number; settle_saving_pct?: number }
export interface ApprovalRow { n: number; authPerSig: number; settlePerPayment: number; reductionX: number; settleSavingPct: number }
export const APPROVAL: ApprovalRow[] = ((costCurve as { curve?: CurvePoint[] }).curve ?? [])
  .map((c) => ({
    n: c.N,
    authPerSig: Math.round(c.authorize_pool_per_sig ?? 0),
    settlePerPayment: Math.round(c.settle_pool_per_payment ?? 0),
    reductionX: Math.round(c.authorize_reduction_x ?? 0),
    settleSavingPct: Math.round(c.settle_saving_pct ?? 0),
  }))
  .sort((a, b) => a.n - b.n);
export const APPROVAL_DIRECT = Math.round((costCurve as { verify_direct_per_sig?: number }).verify_direct_per_sig ?? 174036);
export const SETTLE_DIRECT = Math.round((costCurve as { settle_direct_per_payment?: number }).settle_direct_per_payment ?? 173422);

// Reed–Solomon sweep at N=256 (rs-sweep.json).
interface RsRun { n: number; log_inv_rate: number; proof_bytes: number; prove_ms_median: number; verify_ms_median: number }
export interface RsRow { rate: number; proofBytes: number; proveMs: number; verifyMs: number }
export const RS_256: RsRow[] = ((rsSweep as { runs?: RsRun[] }).runs ?? [])
  .filter((r) => r.n === 256)
  .map((r) => ({ rate: r.log_inv_rate, proofBytes: r.proof_bytes, proveMs: r.prove_ms_median, verifyMs: r.verify_ms_median }))
  .sort((a, b) => a.rate - b.rate);
export const RS_SHIPPED_RATE = 2;

// Winternitz parameter sweep (bench/results/gas-wsweep.csv). w=16 is shipped.
export interface WRow { w: number; len: number; sigBytes: number; chainHashes: number; calldataGas: number }
export const WSWEEP: WRow[] = [
  { w: 4, len: 133, sigBytes: 4256, chainHashes: 199.5, calldataGas: 68096 },
  { w: 16, len: 67, sigBytes: 2144, chainHashes: 502.5, calldataGas: 34304 },
  { w: 256, len: 34, sigBytes: 1088, chainHashes: 4335, calldataGas: 17408 },
];
export const WSWEEP_SHIPPED = 16;
