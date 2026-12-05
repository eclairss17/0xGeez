// Merge leanVM raw JSONL into bench/results/leanvm.json + leanvm.csv (committed summaries).
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { createHash } from "node:crypto";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { summarize, round, toCsv } from "../lib/stats.mjs";

const rawPath = process.argv[2];
if (!rawPath) throw new Error("usage: leanvm-merge.mjs <raw.jsonl>");
const here = dirname(fileURLToPath(import.meta.url));
const resultsDir = join(here, "..", "results");
const proofsDir = join(resultsDir, "proofs");
const internalRaw = "/local/home/ekleen/0xgeez-internal/raw";
const env = JSON.parse(readFileSync(join(resultsDir, "env.json"), "utf8"));

const lines = readFileSync(rawPath, "utf8").trim().split("\n").map((l) => JSON.parse(l));
const runEnv = lines.find((l) => l.type === "env") ?? {};
const runEnvEnd = lines.find((l) => l.type === "env_end") ?? {};
const meta = lines.find((l) => l.type === "meta") ?? {};
const runs = lines.filter((l) => l.type === "run");

function sha256(path) {
  if (!path || !existsSync(path)) return null;
  return "sha256:" + createHash("sha256").update(readFileSync(path)).digest("hex");
}
function proofPath(r) {
  const dir = r.committed ? proofsDir : internalRaw;
  return join(dir, r.proof_bin);
}

let breakEven = null;
for (const r of [...runs].sort((a, b) => a.n - b.n)) {
  if (r.proof_bytes < r.raw_sig_bytes) { breakEven = r.n; break; }
}

const verifyPath = join(resultsDir, "leanvm-verify.json");
let verify = null;
if (existsSync(verifyPath)) { try { verify = JSON.parse(readFileSync(verifyPath, "utf8")); } catch {} }

const out = {
  measure: "leanVM recursive aggregation + verifiable evidence (Measure 5)",
  scheme_under_test: "leanXMSS (lean_pq): keccak-256 truncated to 16B, WOTS+C w=2 v=58, two height-16 XMSS layers, 186 keccak perms/verify, lifetime 2^32",
  machine: env.machine,
  git_commit: env.git_commit,
  lean_pq_bindings_rev: meta.lean_pq_bindings_rev,
  log_inv_rate: meta.log_inv_rate,
  load_at_start: runEnv.load_at_start ?? env.load_at_start,
  load_at_end: runEnvEnd.load_at_end ?? null,
  started_at: runEnv.started_at ?? null,
  ended_at: runEnvEnd.ended_at ?? null,
  samples: meta.samples,
  keys: meta.keys,
  signing: {
    keygen_ms_per_key: meta.keygen_ms_per_key,
    sign_ms_per_sig: meta.sign_ms_per_sig,
    verify_ms_per_sig: meta.verify_ms_per_sig,
    sign_sigs_per_s: meta.sign_sigs_per_s,
    verify_sigs_per_s: meta.verify_sigs_per_s,
    xmss_sig_len_bytes: meta.xmss_sig_len_bytes,
    xmss_pubkey_len_bytes: meta.xmss_pubkey_len_bytes,
  },
  break_even_n: breakEven,
  raw_file: rawPath.replace(/.*\/bench\//, "bench/"),
  verification: verify,
  runs: [...runs].sort((a, b) => a.n - b.n).map((r) => {
    const agg = summarize(r.agg_ms);
    const dv = summarize(r.decode_verify_ms);
    return {
      n: r.n,
      individually_verified: r.individually_verified,
      raw_sig_bytes: r.raw_sig_bytes,
      proof_bytes: r.proof_bytes,
      proof_sha256: sha256(proofPath(r)),
      proof_bin: r.proof_bin,
      proof_committed: r.committed,
      bytes_per_sig_pooled: round(r.bytes_per_sig_pooled, 1),
      compression_vs_raw: round(r.compression_vs_raw, 3),
      agg_ms: { ...mapRound(agg), samples: r.agg_ms },
      decode_verify_ms: { ...mapRound(dv), samples: r.decode_verify_ms },
      agg_sigs_per_s: round(r.n / (agg.median / 1e3), 2),
    };
  }),
};

function mapRound(s) {
  return { n: s.n, min: round(s.min), median: round(s.median), p95: round(s.p95), max: round(s.max), mean: round(s.mean) };
}

writeFileSync(join(resultsDir, "leanvm.json"), JSON.stringify(out, null, 2) + "\n");

const csvRows = out.runs.map((r) => ({
  n: r.n,
  individually_verified: r.individually_verified,
  raw_sig_bytes: r.raw_sig_bytes,
  proof_bytes: r.proof_bytes,
  bytes_per_sig_pooled: r.bytes_per_sig_pooled,
  compression_vs_raw: r.compression_vs_raw,
  agg_ms_median: r.agg_ms.median,
  agg_ms_p95: r.agg_ms.p95,
  agg_sigs_per_s: r.agg_sigs_per_s,
  decode_verify_ms_median: r.decode_verify_ms.median,
  decode_verify_ms_p95: r.decode_verify_ms.p95,
}));
writeFileSync(
  join(resultsDir, "leanvm.csv"),
  toCsv(
    ["n", "individually_verified", "raw_sig_bytes", "proof_bytes", "bytes_per_sig_pooled", "compression_vs_raw", "agg_ms_median", "agg_ms_p95", "agg_sigs_per_s", "decode_verify_ms_median", "decode_verify_ms_p95"],
    csvRows,
  ),
);

console.log(`leanvm.json + leanvm.csv written (${out.runs.length} sizes, break-even N=${breakEven})`);
