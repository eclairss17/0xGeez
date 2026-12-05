// Measure 7: guardian step() decisions/sec, keystore reserve latency (with fsync), crash-recovery time.
// Imports the REAL agent/src/guardian + keystore (read-only). Run via bench/measure/agent-timing.sh.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { step, DEFAULTS } from "../../agent/src/guardian/policy.js";
import { LeafStore } from "../../agent/src/keystore/leafStore.js";
import { summarize, round } from "../lib/stats.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const resultsDir = join(here, "..", "results");
const env = JSON.parse(readFileSync(join(resultsDir, "env.json"), "utf8"));
const loadOf = () => readFileSync("/proc/loadavg", "utf8").trim().split(" ").slice(0, 3).map(Number);
const loadStart = loadOf();

// --- guardian: exercise all four transition branches in rotation ---
const base = { nowMs: 1e7, currentScheme: "wots-xmss-keccak", rollingGasPerSig: 120000, pendingSigs: 3, oldestPendingMs: 1000, leavesUsed: 10, leavesTotal: 1024, aggregateVerifyFailed: false, evidence: [], humanReset: false };
const migEvidence = [
  { id: "e1", source: "cirg", provenance: "cirg", scheme: "wots-xmss-keccak", direction: "lowers", practical: true },
  { id: "e2", source: "lean", provenance: "lean-checked", scheme: "wots-xmss-keccak", direction: "lowers", practical: true },
];
const scenarios = [
  { state: "NORMAL", obs: { ...base }, last: 0 },                                              // R1 direct
  { state: "NORMAL", obs: { ...base, rollingGasPerSig: 400000, pendingSigs: 20 }, last: 0 },   // R1 aggregate
  { state: "AGGREGATING", obs: { ...base, evidence: migEvidence }, last: 0 },                  // R2 migrate
  { state: "NORMAL", obs: { ...base, aggregateVerifyFailed: true }, last: 0 },                 // R3 alert
  { state: "ALERT", obs: { ...base, humanReset: false }, last: 0 },                            // R4 hold
];
// warm up
for (let i = 0; i < 10000; i++) step(scenarios[i % scenarios.length].state, scenarios[i % scenarios.length].obs, scenarios[i % scenarios.length].last, DEFAULTS);
const ITER = 2_000_000;
let sink = 0;
const tG = performance.now();
for (let i = 0; i < ITER; i++) { const s = scenarios[i % 5]; const d = step(s.state, s.obs, s.last, DEFAULTS); sink += d.rule.length; }
const guardianMs = performance.now() - tG;

// --- keystore reserve latency (each reserve fsyncs WAL + state + dir) ---
const dir1 = mkdtempSync(join(tmpdir(), "0xgeez-ks-"));
const ks = LeafStore.open(dir1, { keyId: "bench", height: 20 });
const RES = 2000;
const reserveLat = [];
for (let i = 0; i < RES; i++) { const t = performance.now(); ks.reserve(); reserveLat.push(performance.now() - t); }

// --- crash-recovery time: reopen a store whose WAL holds many entries (recover scans WAL) ---
const recoverMs = [];
for (let r = 0; r < 20; r++) { const t = performance.now(); LeafStore.open(dir1); recoverMs.push(performance.now() - t); }
rmSync(dir1, { recursive: true, force: true });


// --- two-counter keystore (dual endorsement: one leaf store per scheme, both reserved per payment) ---
const dirW = mkdtempSync(join(tmpdir(), "0xgeez-ksw-"));
const dirX = mkdtempSync(join(tmpdir(), "0xgeez-ksx-"));
const ksW = LeafStore.open(dirW, { keyId: "wots", height: 20 });
const ksX = LeafStore.open(dirX, { keyId: "leanxmss", height: 20 });
const DUAL = 2000;
const dualLat: number[] = [];
for (let i = 0; i < DUAL; i++) { const t = performance.now(); ksW.reserve(); ksX.reserve(); dualLat.push(performance.now() - t); }
rmSync(dirW, { recursive: true, force: true });
rmSync(dirX, { recursive: true, force: true });
const dl = summarize(dualLat);

const loadEnd = loadOf();
const rl = summarize(reserveLat), rc = summarize(recoverMs);
const out = {
  measure: "Guardian step() throughput + keystore reserve/recovery (Measure 7)",
  machine: env.machine,
  git_commit: env.git_commit,
  load_at_start: { load1: loadStart[0], load5: loadStart[1], load15: loadStart[2] },
  load_at_end: { load1: loadEnd[0], load5: loadEnd[1], load15: loadEnd[2] },
  guardian: { iterations: ITER, total_ms: round(guardianMs, 1), decisions_per_s: round(ITER / (guardianMs / 1e3), 0), ns_per_decision: round((guardianMs * 1e6) / ITER, 1), sink },
  keystore_reserve: { n: RES, fsyncs_per_reserve: 3, ms: { median: round(rl.median, 4), p95: round(rl.p95, 4), min: round(rl.min, 4), max: round(rl.max, 4), mean: round(rl.mean, 4) }, reserves_per_s: round(RES / (reserveLat.reduce((a, b) => a + b, 0) / 1e3), 0) },
  two_counter_keystore: { n: DUAL, note: "two LeafStores (WOTS+ and leanXMSS), both reserved per payment; 6 fsyncs/payment", ms: { median: round(dl.median, 4), p95: round(dl.p95, 4), max: round(dl.max, 4) }, dual_reserves_per_s: round(DUAL / (dualLat.reduce((a,b)=>a+b,0)/1e3), 0) },
  crash_recovery: { n: rc.n, wal_entries: RES, ms: { median: round(rc.median, 3), p95: round(rc.p95, 3), max: round(rc.max, 3) } },
};
writeFileSync(join(resultsDir, "guardian-keystore.json"), JSON.stringify(out, null, 2) + "\n");
console.log(`guardian ${out.guardian.decisions_per_s}/s (${out.guardian.ns_per_decision} ns); reserve median ${out.keystore_reserve.ms.median} ms (${out.keystore_reserve.reserves_per_s}/s); recovery median ${out.crash_recovery.ms.median} ms`);
