// Measure 9: dual-endorsement signing overhead. Each payment is signed over the same 32-byte digest
// with keccak WOTS+ (TS signer, enforced on-chain) AND leanXMSS (lean_pq, aggregated off-chain).
// Combines the component sign latencies (Measures 4 + 5) and the two-counter keystore cost (Measure 7).
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { round } from "../lib/stats.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const resultsDir = join(here, "..", "results");
const env = JSON.parse(readFileSync(join(resultsDir, "env.json"), "utf8"));
const read = (f) => (existsSync(join(resultsDir, f)) ? JSON.parse(readFileSync(join(resultsDir, f), "utf8")) : null);
const signer = read("signer.json");
const lean = read("leanvm.json");
const gk = read("guardian-keystore.json");

const wotsSignMs = signer?.signing?.sign_ms_per_op ?? null;      // TS WOTS+ sign latency
const leanSignMs = lean?.signing?.sign_ms_per_sig ?? null;       // leanXMSS sign latency (lean_pq)
const dualMs = wotsSignMs != null && leanSignMs != null ? round(wotsSignMs + leanSignMs, 3) : null;

const out = {
  measure: "Dual-endorsement signing overhead + two-counter keystore (Measure 9)",
  method: "Per payment the agent signs the same 32-byte digest twice: keccak WOTS+ (TS, agent/src/crypto) and leanXMSS (lean_pq). Dual latency is the sum of the two component sign latencies (sequential). leanXMSS dominates. Two-counter keystore reserves one leaf per scheme per payment (6 fsyncs).",
  caveat: "Component latencies are wall-clock on a shared box; see each source file's load_at_start. leanXMSS has no node binding installed here, so its latency is the lean_pq (Rust) figure from leanvm.json, which must be from a low-load run to be meaningful.",
  machine: env.machine,
  git_commit: env.git_commit,
  components: {
    wots_sign_ms: wotsSignMs,
    wots_source: signer ? "signer.json" : "missing (run Measure 4)",
    leanxmss_sign_ms: leanSignMs,
    leanxmss_source: lean ? "leanvm.json" : "missing (run Measure 5)",
  },
  dual_sign: {
    per_payment_ms: dualMs,
    per_payment_throughput_per_s: dualMs ? round(1000 / dualMs, 2) : null,
    bottleneck: "leanXMSS",
    overhead_vs_wots_only: wotsSignMs && leanSignMs ? `${round(leanSignMs / wotsSignMs, 0)}x slower than WOTS+ alone` : null,
  },
  two_counter_keystore: gk?.two_counter_keystore ?? "missing (run Measure 7)",
};
writeFileSync(join(resultsDir, "dual-sign.json"), JSON.stringify(out, null, 2) + "\n");
console.log(JSON.stringify(out.dual_sign));
