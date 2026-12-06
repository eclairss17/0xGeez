// Measured numbers, loaded at BUILD TIME from bench/results/*.json (written by the benchmark agent).
// Components import from here — numbers are never hardcoded in JSX. Fallbacks match docs/BENCHMARKS.md
// so the build never breaks if a file is missing.

const files = import.meta.glob<Record<string, unknown>>("../../../bench/results/*.json", {
  eager: true,
  import: "default",
});

function byName(suffix: string): any {
  const hit = Object.entries(files).find(([p]) => p.endsWith(`/${suffix}`));
  return hit ? (hit[1] as any) : undefined;
}

export interface AggPoint {
  n: number;
  proofKB: number;
  aggSec: number;
  rawKB: number;
}

export interface BenchData {
  machineLabel: string;
  agg: AggPoint[];
  verifierGasMedian: number; // on-chain verifyAndConsume, h=10
  breakEvenN: number;
  aggThroughput: number; // peak leanVM sig/s
  verifyMsLo: number;
  verifyMsHi: number;
  poolAuthGas64: number; // amortized authorize gas/sig at N=64
  poolReduction64: number; // × vs direct at N=64
  poolReductionMax: number; // × at the largest N
  poolReductionMaxN: number;
  keySafety: {
    compactionX: number;
    seedBytes: number;
    naiveBytes: number;
    cachedTreeBytes: number;
    crashKills: number;
    fsyncsPerReserve: number;
  };
  sources: string[];
}

const KB = (b?: number) => (b ? Math.round(b / 1024) : 0);
const num = (v: unknown, d: number) => (typeof v === "number" && isFinite(v) ? v : d);

function machineLabel(): string {
  const w = byName("gas-wots.json") ?? byName("leanvm.json");
  const m = w?.machine ?? {};
  return m.cpu ? `${m.cpu} · ${m.cores ?? "?"} vCPU · ${m.ram_gb ?? "?"} GiB` : "AMD EPYC 7R13 · 8 vCPU · 15 GiB";
}

function verifierGas(): number {
  const g = byName("gas-wots.json");
  const h10 = g?.runs?.find?.((r: any) => r.height === 10);
  return num(h10?.verify_and_consume_gas?.median, 108_247);
}

function aggSeries(): AggPoint[] {
  const lv = byName("leanvm.json");
  const runs: any[] = Array.isArray(lv?.runs) ? lv.runs : [];
  const pts = runs
    .filter((r) => typeof r.n === "number" && r.proof_bytes)
    .map((r) => ({
      n: r.n,
      proofKB: KB(r.proof_bytes),
      rawKB: KB(r.raw_sig_bytes),
      aggSec: Math.round((num(r.agg_ms?.median, 0) / 1000) * 100) / 100,
    }))
    .sort((a, b) => a.n - b.n);
  if (pts.length) return pts;
  // Fallback to the committed baseline shape.
  const base = byName("leanvm-baseline-2026-12-04.json");
  return (base?.runs ?? [])
    .filter((r: any) => r.proof_bytes)
    .map((r: any) => ({ n: r.n, proofKB: KB(r.proof_bytes), rawKB: KB(r.raw_sig_bytes), aggSec: Math.round((r.agg_ms / 1000) * 100) / 100 }))
    .sort((a: AggPoint, b: AggPoint) => a.n - b.n);
}

function throughputAndLatency(): { tput: number; lo: number; hi: number } {
  const lv = byName("leanvm.json");
  const runs: any[] = Array.isArray(lv?.runs) ? lv.runs : [];
  let tput = 0;
  const mss: number[] = [];
  for (const r of runs) {
    tput = Math.max(tput, num(r.agg_sigs_per_s, 0));
    const v = r.decode_verify_ms?.median;
    if (typeof v === "number") mss.push(v);
  }
  return {
    tput: tput || 195,
    lo: mss.length ? Math.floor(Math.min(...mss)) : 16,
    hi: mss.length ? Math.ceil(Math.max(...mss)) : 19,
  };
}

function pooling(): { gas64: number; red64: number; redMax: number; redMaxN: number } {
  const cc = byName("cost-curve.json");
  const curve: any[] = Array.isArray(cc?.curve) ? cc.curve : [];
  const at = (n: number) => curve.find((c) => c.N === n);
  const c64 = at(64);
  let redMax = 0;
  let redMaxN = 0;
  for (const c of curve) {
    const r = num(c.authorize_reduction_x, 0);
    if (r > redMax) {
      redMax = r;
      redMaxN = c.N;
    }
  }
  return {
    gas64: Math.round(num(c64?.authorize_pool_per_sig, 2719)),
    red64: Math.round(num(c64?.authorize_reduction_x, 62)),
    redMax: Math.round(redMax || 997),
    redMaxN: redMaxN || 1024,
  };
}

function breakEven(agg: AggPoint[]): number {
  const withRaw = agg.filter((p) => p.rawKB > 0 && p.n > 0);
  if (!withRaw.length) return 73;
  const biggest = withRaw.reduce((a, b) => (b.n > a.n ? b : a));
  const rawPerSigKB = biggest.rawKB / biggest.n;
  const proofAvgKB = agg.reduce((s, p) => s + p.proofKB, 0) / agg.length;
  return rawPerSigKB > 0 ? Math.round(proofAvgKB / rawPerSigKB) : 73;
}

function keySafety(): BenchData["keySafety"] {
  const s = byName("signer.json");
  const h10 = s?.keygen?.find?.((k: any) => k.height === 10) ?? {};
  const g = byName("guardian-keystore.json");
  return {
    compactionX: num(h10.compaction_vs_naive, 68_608),
    seedBytes: num(h10.master_seed_bytes, 32),
    naiveBytes: num(h10.naive_per_leaf_bytes, 2_195_456),
    cachedTreeBytes: num(h10.cached_tree_bytes, 65_504),
    crashKills: num(g?.crash_recovery?.n, 20),
    fsyncsPerReserve: num(g?.keystore_reserve?.fsyncs_per_reserve, 3),
  };
}

function build(): BenchData {
  const agg = aggSeries();
  const { tput, lo, hi } = throughputAndLatency();
  const pool = pooling();
  const sources = Object.keys(files)
    .map((p) => p.split("/").pop()!)
    .filter((n) => ["gas-wots.json", "cost-curve.json", "leanvm.json"].includes(n));
  return {
    machineLabel: machineLabel(),
    agg,
    verifierGasMedian: verifierGas(),
    breakEvenN: breakEven(agg),
    aggThroughput: Math.round(tput),
    verifyMsLo: lo,
    verifyMsHi: hi,
    poolAuthGas64: pool.gas64,
    poolReduction64: pool.red64,
    poolReductionMax: pool.redMax,
    poolReductionMaxN: pool.redMaxN,
    keySafety: keySafety(),
    sources: sources.length ? sources : ["bench/results"],
  };
}

export const BENCH: BenchData = build();
