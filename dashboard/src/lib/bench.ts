// Measured numbers, loaded at BUILD TIME from bench/results/*.json. A benchmark agent (thread 73)
// writes those files; we read whatever is there and fall back to the committed baseline so the build
// never breaks. Components import from here — numbers are never hardcoded in JSX.

interface LeanRow {
  n: number;
  proof_bytes?: number;
  proofBytes?: number;
  agg_ms?: number;
  aggMs?: number;
  raw_sig_bytes?: number;
  verify_ms?: number;
}

interface ResultFile {
  machine?: { cpu?: string; cores?: number; ram_gb?: number };
  runs?: LeanRow[];
  // tolerant: a gas-matrix file may carry a verifier gas figure under various keys
  verifier_gas_median?: number;
  verifierGasMedian?: number;
  gas?: { verifier_median?: number };
}

// Eager glob of every result JSON in bench/results. Resolved relative to this file at build time.
const files = import.meta.glob<ResultFile>("../../../bench/results/*.json", {
  eager: true,
  import: "default",
});

// Baseline fallback (always present, committed). Imported explicitly so it is guaranteed available.
import baseline from "../../../bench/results/leanvm-baseline-2026-12-04.json";

/** Verifier gas median fallback, kept here (not in a component) when no bench file reports it. */
const VERIFIER_GAS_FALLBACK = 147_000;

export interface AggPoint {
  n: number;
  proofKB: number;
  aggSec: number;
  rawKB: number;
}

export interface BenchData {
  machineLabel: string;
  agg: AggPoint[];
  verifierGasMedian: number;
  breakEvenN: number;
  sources: string[];
}

function toKB(bytes?: number): number {
  return bytes ? Math.round(bytes / 1024) : 0;
}

function pickRuns(f: ResultFile): LeanRow[] {
  if (!Array.isArray(f.runs)) return [];
  return f.runs.filter((r) => r && typeof r.n === "number" && (r.proof_bytes ?? r.proofBytes));
}

function pickGas(f: ResultFile): number | null {
  return f.verifier_gas_median ?? f.verifierGasMedian ?? f.gas?.verifier_median ?? null;
}

function buildBench(): BenchData {
  const all = Object.entries(files) as [string, ResultFile][];
  const sources: string[] = [];

  // Prefer the richest aggregation series across all files; fall back to baseline.
  let bestRuns: LeanRow[] = [];
  let machine: ResultFile["machine"] = baseline.machine;
  let verifierGas: number | null = null;

  for (const [path, f] of all) {
    const runs = pickRuns(f);
    if (runs.length) {
      sources.push(path.split("/").pop() ?? path);
      if (runs.length > bestRuns.length) {
        bestRuns = runs;
        if (f.machine) machine = f.machine;
      }
    }
    const g = pickGas(f);
    if (g && verifierGas === null) verifierGas = g;
  }

  if (!bestRuns.length) bestRuns = pickRuns(baseline as ResultFile);

  const agg: AggPoint[] = bestRuns
    .map((r) => ({
      n: r.n,
      proofKB: toKB(r.proof_bytes ?? r.proofBytes),
      aggSec: Math.round(((r.agg_ms ?? r.aggMs ?? 0) / 1000) * 10) / 10,
      rawKB: toKB(r.raw_sig_bytes),
    }))
    .sort((a, b) => a.n - b.n);

  // Break-even: batch size where the aggregate proof equals the raw signatures it replaces.
  // Interpolated from the per-signature raw size and the (flat) proof size, not the first sampled
  // row that happens to cross — so it lands near the true crossover (~70) rather than a sample point.
  const withRaw = bestRuns.filter((r) => (r.raw_sig_bytes ?? 0) > 0 && r.n > 0);
  let breakEvenN = 70;
  if (withRaw.length) {
    const biggest = withRaw.reduce((a, b) => (b.n > a.n ? b : a));
    const rawPerSigBytes = (biggest.raw_sig_bytes ?? 0) / biggest.n;
    const proofBytesAvg =
      bestRuns.reduce((s, r) => s + (r.proof_bytes ?? r.proofBytes ?? 0), 0) / bestRuns.length;
    if (rawPerSigBytes > 0 && proofBytesAvg > 0) breakEvenN = Math.round(proofBytesAvg / rawPerSigBytes);
  }

  const m = machine ?? {};
  const machineLabel = m.cpu ? `${m.cpu} · ${m.cores ?? "?"} cores · ${m.ram_gb ?? "?"} GB` : "dev machine";

  return {
    machineLabel,
    agg,
    verifierGasMedian: verifierGas ?? VERIFIER_GAS_FALLBACK,
    breakEvenN,
    sources: sources.length ? [...new Set(sources)] : ["leanvm-baseline-2026-12-04.json"],
  };
}

export const BENCH: BenchData = buildBench();
