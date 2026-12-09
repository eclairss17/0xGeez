import { BENCH } from "../lib/bench";
import { SectionHeader, Stat, Badge } from "./ui";
import { HeadlineStrip, WithoutWith } from "./Benchmarks";

const CW = 520;
const CH = 240;
const PAD = { l: 44, r: 16, t: 16, b: 34 };

function x(i: number, n: number) {
  if (n <= 1) return PAD.l;
  return PAD.l + ((CW - PAD.l - PAD.r) * i) / (n - 1);
}
function y(v: number, max: number) {
  return CH - PAD.b - ((CH - PAD.t - PAD.b) * v) / (max || 1);
}

export default function Numbers() {
  const pts = BENCH.agg;
  const maxKB = Math.max(...pts.map((p) => Math.max(p.proofKB, p.rawKB)), 1);
  const maxSec = Math.max(...pts.map((p) => p.aggSec), 1);
  const line = (sel: (p: (typeof pts)[number]) => number, max: number) =>
    pts.map((p, i) => `${x(i, pts.length)},${y(sel(p), max)}`).join(" ");

  return (
    <section id="numbers" className="section">
      <SectionHeader
        index="01"
        kicker="Numbers"
        title="Measured, not claimed"
        blurb={`Every figure here is measured on our own hardware (${BENCH.machineLabel}). Gas is local-EVM (Foundry), not Hedera testnet; timings are upper bounds under load.`}
        right={<Badge tone="ok">measured</Badge>}
      />

      <div className="mb-4 grid gap-3 sm:grid-cols-3">
        <Stat label="On-chain verify (WOTS+)" value={`${BENCH.verifierGasMedian.toLocaleString()} gas`} sub="median of 1,000, h=10 (verifyAndConsume)" />
        <Stat label="Pooling reduction" value={`up to ${BENCH.poolReductionMax}×`} sub={`${BENCH.poolReduction64}× at N=64 · break-even ≈ ${BENCH.breakEvenN}`} />
        <Stat label="leanVM aggregation" value={`~${BENCH.aggThroughput} sig/s`} sub={`decode+verify ${BENCH.verifyMsLo}–${BENCH.verifyMsHi} ms`} />
      </div>

      <div className="mb-4">
        <HeadlineStrip compact />
      </div>
      <div className="card mb-4 p-4">
        <div className="mb-2 flex items-center justify-between">
          <span className="section-title">Without us / with us: the whole story in six rows</span>
          <a href="/benchmarks" className="text-xs text-brand-soft hover:underline">Full benchmarks →</a>
        </div>
        <WithoutWith />
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <div className="card p-4">
          <div className="mb-2 flex items-center justify-between">
            <span className="section-title">Size: raw signatures vs one aggregate proof</span>
          </div>
          <svg viewBox={`0 0 ${CW} ${CH}`} className="w-full" role="img" aria-label="Proof size versus batch size">
            {[0, 0.5, 1].map((f) => (
              <g key={f}>
                <line x1={PAD.l} x2={CW - PAD.r} y1={y(maxKB * f, maxKB)} y2={y(maxKB * f, maxKB)} stroke="#23262f" strokeWidth="1" />
                <text x={PAD.l - 6} y={y(maxKB * f, maxKB) + 3} textAnchor="end" fill="#636a78" fontSize="9">
                  {Math.round(maxKB * f)}
                </text>
              </g>
            ))}
            <polyline points={line((p) => p.rawKB, maxKB)} fill="none" stroke="#ff6b6b" strokeWidth="2" />
            <polyline points={line((p) => p.proofKB, maxKB)} fill="none" stroke="#30d158" strokeWidth="2" />
            {pts.map((p, i) => (
              <g key={p.n}>
                <circle cx={x(i, pts.length)} cy={y(p.rawKB, maxKB)} r="3" fill="#ff6b6b" />
                <circle cx={x(i, pts.length)} cy={y(p.proofKB, maxKB)} r="3" fill="#30d158" />
                <text x={x(i, pts.length)} y={CH - PAD.b + 16} textAnchor="middle" fill="#636a78" fontSize="9">
                  {p.n}
                </text>
              </g>
            ))}
            <text x={(CW) / 2} y={CH - 4} textAnchor="middle" fill="#636a78" fontSize="9">batch size (signatures)</text>
          </svg>
          <div className="mt-1 flex gap-4 text-[11px]">
            <span className="flex items-center gap-1.5"><span className="h-2 w-3 rounded bg-state-refunded" /> raw signatures (KB)</span>
            <span className="flex items-center gap-1.5"><span className="h-2 w-3 rounded bg-state-released" /> aggregate proof (KB)</span>
          </div>
          <p className="mt-2 text-[11px] text-ink-faint">
            Raw signatures grow linearly; the leanVM aggregate proof stays ~flat, so it wins above ≈{BENCH.breakEvenN} signatures.
          </p>
        </div>

        <div className="card p-4">
          <span className="section-title">Aggregation time</span>
          <svg viewBox={`0 0 ${CW} ${CH}`} className="mt-1 w-full" role="img" aria-label="Aggregation time versus batch size">
            {[0, 0.5, 1].map((f) => (
              <g key={f}>
                <line x1={PAD.l} x2={CW - PAD.r} y1={y(maxSec * f, maxSec)} y2={y(maxSec * f, maxSec)} stroke="#23262f" strokeWidth="1" />
                <text x={PAD.l - 6} y={y(maxSec * f, maxSec) + 3} textAnchor="end" fill="#636a78" fontSize="9">
                  {f > 0 ? `${Math.round(maxSec * f)}s` : ""}
                </text>
              </g>
            ))}
            {pts.map((p, i) => {
              const bw = (CW - PAD.l - PAD.r) / (pts.length * 1.7);
              const cx = x(i, pts.length);
              const top = y(p.aggSec, maxSec);
              return (
                <g key={p.n}>
                  <rect x={cx - bw / 2} y={top} width={bw} height={CH - PAD.b - top} rx="3" fill="#7c5cff" />
                  <text x={cx} y={top - 4} textAnchor="middle" fill="#9aa0ad" fontSize="9">{p.aggSec}s</text>
                  <text x={cx} y={CH - PAD.b + 16} textAnchor="middle" fill="#636a78" fontSize="9">{p.n}</text>
                </g>
              );
            })}
            <text x={CW / 2} y={CH - 4} textAnchor="middle" fill="#636a78" fontSize="9">batch size (signatures)</text>
          </svg>
          <p className="mt-2 text-[11px] text-ink-faint">
            Aggregation is a background job; on-chain settlement is unaffected by this time. Source: {BENCH.sources.join(", ")}.
          </p>
        </div>
      </div>
    </section>
  );
}
