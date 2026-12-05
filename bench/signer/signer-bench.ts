// Measure 4: WOTS+/XMSS signer throughput/latency + key-storage compaction.
// Imports the REAL signer at agent/src/crypto (read-only). Run via bench/measure/signer.sh.
import { randomBytes } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { sign } from "../../agent/src/crypto/wots.js";
import { keygen as xmssKeygen, signLeaf, verify } from "../../agent/src/crypto/xmss.js";
import { round } from "../lib/stats.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const resultsDir = join(here, "..", "results");
const env = JSON.parse(readFileSync(join(resultsDir, "env.json"), "utf8"));
const loadOf = () => readFileSync("/proc/loadavg", "utf8").trim().split(" ").slice(0, 3).map(Number);
const loadStart = loadOf();

const hx = (b) => "0x" + Buffer.from(b).toString("hex");
const SEED = hx(randomBytes(32));
const MASTER = hx(randomBytes(32));
const rndMsg = () => hx(randomBytes(32));

// --- key-storage sizes (exact from the construction) ---
const CHAIN_LEN = 67, HASH = 32;
function keySizes(h) {
  const leaves = 2 ** h;
  const cachedTreeBytes = (2 ** (h + 1) - 1) * HASH; // all Merkle levels kept by keygen()
  const naivePerLeafBytes = leaves * CHAIN_LEN * HASH; // storing every chain secret per leaf
  return {
    height: h,
    leaves,
    master_seed_bytes: HASH,
    cached_tree_bytes: cachedTreeBytes,
    naive_per_leaf_bytes: naivePerLeafBytes,
    compaction_vs_naive: round(naivePerLeafBytes / HASH, 1),
    compaction_vs_cached: round(cachedTreeBytes / HASH, 1),
    naive_vs_cached: round(naivePerLeafBytes / cachedTreeBytes, 1),
  };
}

// --- keygen vs height ---
const keygenHeights = [4, 8, 10]; // timed keygen (pure-JS); larger heights are size-only below
const keygenRuns = [];
let keyH10 = null;
for (const h of keygenHeights) {
  const t = performance.now();
  const k = xmssKeygen(SEED, MASTER, h);
  const ms = performance.now() - t;
  keygenRuns.push({ ...keySizes(h), keygen_ms: round(ms, 1), leaves_per_s: round(2 ** h / (ms / 1e3), 1) });
  if (h === 10) keyH10 = k;
}

for (const h of [12, 16, 20]) keygenRuns.push({ ...keySizes(h), keygen_ms: null, leaves_per_s: null, timed: false });

// --- sign throughput (no tree needed; sign uses seed/master/leaf/message only) ---
const SIGN_N = 2000;
const signMsgs = Array.from({ length: SIGN_N }, rndMsg);
const tSign = performance.now();
for (let i = 0; i < SIGN_N; i++) sign(SEED, MASTER, i % 1024, signMsgs[i]);
const signMs = performance.now() - tSign;

// --- verify throughput (real auth paths from the h=10 key) ---
const VER_N = 2000;
const sigs = Array.from({ length: VER_N }, (_, i) => ({ m: signMsgs[i], s: signLeaf(keyH10, i % 1024, signMsgs[i]) }));
const tVer = performance.now();
for (let i = 0; i < VER_N; i++) {
  if (!verify(SEED, keyH10.root, sigs[i].m, sigs[i].s)) throw new Error("verify failed in bench");
}
const verifyMs = performance.now() - tVer;

const loadEnd = loadOf();
const out = {
  measure: "WOTS+/XMSS signer throughput, latency, key compaction (Measure 4)",
  scheme: "WOTS+ n=32, w=16, len=67, keccak256 (agent/src/crypto), byte-identical to on-chain verifier",
  machine: env.machine,
  git_commit: env.git_commit,
  node: env.tools.node,
  load_at_start: { load1: loadStart[0], load5: loadStart[1], load15: loadStart[2] },
  load_at_end: { load1: loadEnd[0], load5: loadEnd[1], load15: loadEnd[2] },
  signing: {
    n: SIGN_N,
    sign_ms_per_op: round(signMs / SIGN_N, 4),
    sign_ops_per_s: round(SIGN_N / (signMs / 1e3), 1),
    verify_n: VER_N,
    verify_ms_per_op: round(verifyMs / VER_N, 4),
    verify_ops_per_s: round(VER_N / (verifyMs / 1e3), 1),
  },
  keygen: keygenRuns,
  note: "keygen builds 2^h real leaves (67*15 keccak each) + tree; heights 16/20 are infeasible in pure JS within benchmark time and are omitted (keygen is ~linear in leaf count). Key sizes are exact from the construction, not timed.",
};
writeFileSync(join(resultsDir, "signer.json"), JSON.stringify(out, null, 2) + "\n");
console.log(`sign ${out.signing.sign_ops_per_s}/s (${out.signing.sign_ms_per_op} ms), verify ${out.signing.verify_ops_per_s}/s`);
for (const k of keygenRuns) console.log(`h=${k.height}: keygen ${k.keygen_ms} ms (${k.leaves} leaves) | compaction vs naive ${k.compaction_vs_naive}x, cached ${k.cached_tree_bytes}B`);
