import { BENCH } from "../lib/bench";
import { useCountUp } from "../hooks/useCountUp";
import { Badge } from "./ui";

function GasBar({ label, gas, max, tone, note }: { label: string; gas: number; max: number; tone: "danger" | "ok"; note: string }) {
  const [v, ref] = useCountUp(gas, 1600);
  const pct = Math.max(2, Math.min(100, (v / max) * 100));
  const barColor = tone === "danger" ? "bg-state-slashed" : "bg-state-released";
  const textColor = tone === "danger" ? "text-state-slashed" : "text-state-released";
  return (
    <div ref={ref}>
      <div className="flex items-baseline justify-between">
        <span className="text-sm font-medium text-ink">{label}</span>
        <span className={`mono text-lg font-bold ${textColor}`}>
          {Math.round(v).toLocaleString()} <span className="text-xs font-normal text-ink-faint">gas</span>
        </span>
      </div>
      <div className="mt-1.5 h-3 overflow-hidden rounded-full border border-line bg-bg">
        <div className={`h-full rounded-full ${barColor} transition-[width] duration-100`} style={{ width: `${pct}%` }} />
      </div>
      <div className="mt-1 text-[11px] text-ink-dim">{note}</div>
    </div>
  );
}

function Metric({ value, label }: { value: string; label: string }) {
  return (
    <div className="rounded-xl border border-line bg-bg-raised px-3 py-2.5">
      <div className="mono text-lg font-bold text-ink">{value}</div>
      <div className="mt-0.5 text-[11px] leading-tight text-ink-dim">{label}</div>
    </div>
  );
}

export default function Hero() {
  const direct = BENCH.verifierGasMedian;
  const pooled = BENCH.poolAuthGas64;
  const proofLo = Math.min(...BENCH.agg.map((p) => p.proofKB));
  const proofHi = Math.max(...BENCH.agg.map((p) => p.proofKB));

  return (
    <section id="hero" className="section pt-6">
      <div className="grid items-center gap-10 lg:grid-cols-[1.05fr_0.95fr]">
        <div className="animate-fade-up">
          <div className="mb-4 flex flex-wrap items-center gap-2">
            <Badge tone="testnet">Hedera Testnet</Badge>
            <Badge tone="ok">Measured</Badge>
            <Badge tone="neutral">Post-quantum signatures</Badge>
          </div>
          <h1 className="text-balance text-5xl font-extrabold leading-[1.05] tracking-tight sm:text-6xl">
            The payment itself is
            <br />
            <span className="bg-gradient-to-r from-brand-soft via-brand to-[#5ac8fa] bg-clip-text text-transparent">
              quantum-safe
            </span>
          </h1>
          <p className="mt-5 max-w-xl text-pretty text-[15px] leading-relaxed text-ink-dim">
            An AI agent authorizes each payment with a hash-based <span className="text-ink">WOTS+/XMSS</span> one-time
            signature — no elliptic curves, no lattices — and Hedera verifies it <span className="text-ink">on-chain</span>.
            0xGeez makes that affordable: <span className="text-ink">~{Math.round(direct / 1000)}k gas</span> per verification,
            <span className="text-ink"> {BENCH.poolReduction64}×</span> cheaper per signature once aggregated with leanVM, dual-endorsed
            on- and off-chain, and watched by a crypto-agility guardian that migrates before the math breaks.
          </p>
          <div className="mt-6 grid grid-cols-2 gap-2.5 sm:grid-cols-3">
            <Metric value={`${direct.toLocaleString()}`} label="gas, on-chain WOTS+ verify (h=10)" />
            <Metric value={`${BENCH.poolReduction64}×`} label={`cheaper/sig pooled (N=64); up to ${BENCH.poolReductionMax}×`} />
            <Metric value={`~${BENCH.aggThroughput}/s`} label="leanVM aggregation throughput" />
            <Metric value={`${BENCH.verifyMsLo}–${BENCH.verifyMsHi} ms`} label="aggregate proof decode+verify" />
            <Metric value={`${proofLo}–${proofHi} KB`} label="near-constant proof size" />
            <Metric value="112 ms" label="dual endorsement / payment" />
          </div>
          <div className="mt-6 flex flex-wrap gap-3">
            <a href="#verify" className="btn-primary">Verify a payment yourself →</a>
            <a href="/how-it-works" className="btn-ghost">What's actually new</a>
          </div>
        </div>

        <div className="card animate-fade-up p-6 shadow-glow">
          <div className="mb-4 flex items-center justify-between">
            <span className="section-title">The gas cliff, solved</span>
            <span className="chip">per agent payment</span>
          </div>
          <div className="space-y-5">
            <GasBar label="Direct PQ signature" gas={direct} max={direct} tone="danger" note={`One on-chain WOTS+ verification — ${direct.toLocaleString()} gas median.`} />
            <GasBar label="Pooled (N=64)" gas={pooled} max={direct} tone="ok" note={`Amortized authorization through the leanVM pool — ${pooled.toLocaleString()} gas/sig.`} />
          </div>
          <div className="mt-5 flex items-center justify-between rounded-xl border border-state-released/30 bg-state-released/5 px-4 py-3">
            <span className="text-sm text-ink-dim">Authorization gas, pooled vs direct</span>
            <span className="mono text-2xl font-bold text-state-released">{BENCH.poolReduction64}× less</span>
          </div>
          <p className="mt-3 text-[11px] leading-relaxed text-ink-faint">
            All figures from docs/BENCHMARKS.md, measured on {BENCH.machineLabel}. Gas is <span className="text-ink-dim">local-EVM</span>{" "}
            (Foundry), not Hedera testnet gas; wall-clock timings are <span className="text-ink-dim">upper bounds</span> on a shared box.
            Break-even ≈ {BENCH.breakEvenN} signatures.
          </p>
        </div>
      </div>
    </section>
  );
}
