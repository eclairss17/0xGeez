// Merge RS LOG_INV_RATE sweep (Measure 10) into bench/results/rs-sweep.json.
// The sweep binary is a bench-only patched copy of lean-pq under /local/home/ekleen/0xgeez-internal/
// (upstream hard-codes LOG_INV_RATE=2); see RESEARCH_REPORT. Proof SIZE vs rate is load-independent;
// prove/verify TIMES are wall-clock (note load).
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const resultsDir = join(here, "..", "results");
const env = JSON.parse(readFileSync(join(resultsDir, "env.json"), "utf8"));
const lines = readFileSync(join(resultsDir, "raw", "rs-sweep.jsonl"), "utf8").trim().split("\n").map((l) => JSON.parse(l));
const runEnv = lines.find((l) => l.type === "env") ?? {};
const runEnd = lines.find((l) => l.type === "env_end") ?? {};
const runs = lines.filter((l) => l.type === "run");

const out = {
  measure: "Reed-Solomon LOG_INV_RATE sweep 1..4 (Measure 10)",
  method: "Bench-only: a local patched copy of lean-pq (upstream hard-codes LOG_INV_RATE=2) exposes aggregate_with_rate. N=64 and N=256, rates 1..4. Larger rate => smaller proof, slower proving. Keys/signatures reused across rates. Patch lives only under /local/home/ekleen/0xgeez-internal/lean-pq-patched (documented in the internal report).",
  caveat: "Proof SIZE vs rate is load-independent. Prove/verify TIMES are wall-clock on a shared box; note load_at_start/end.",
  machine: env.machine,
  git_commit: env.git_commit,
  load_at_start: { load1: runEnv.load1, load5: runEnv.load5 },
  load_at_end: { load1: runEnd.load1, load5: runEnd.load5 },
  runs: runs.map((r) => ({ n: r.n, log_inv_rate: r.log_inv_rate, prove_ms_median: r.prove_ms_median, proof_bytes: r.proof_bytes, verify_ms_median: r.verify_ms_median })),
};
writeFileSync(join(resultsDir, "rs-sweep.json"), JSON.stringify(out, null, 2) + "\n");
// CSV
const hdr = "n,log_inv_rate,proof_bytes,prove_ms_median,verify_ms_median\n";
const rows = out.runs.map((r) => `${r.n},${r.log_inv_rate},${r.proof_bytes},${r.prove_ms_median},${r.verify_ms_median}`).join("\n");
writeFileSync(join(resultsDir, "rs-sweep.csv"), hdr + rows + "\n");
for (const r of out.runs) console.log(`N=${r.n} rate=${r.log_inv_rate}: proof ${r.proof_bytes}B, prove ${r.prove_ms_median}ms, verify ${r.verify_ms_median}ms`);
