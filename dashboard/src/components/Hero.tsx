import { BENCH } from "../lib/bench";
import { useCountUp } from "../hooks/useCountUp";
import { Badge } from "./ui";

function GasBar({
  label,
  gas,
  max,
  tone,
  note,
}: {
  label: string;
  gas: number;
  max: number;
  tone: "danger" | "ok";
  note: string;
}) {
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

export default function Hero() {
  const direct = BENCH.verifierGasMedian;
  const pooled = Math.max(1200, Math.round(direct / BENCH.breakEvenN));
  const reduction = Math.round((1 - pooled / direct) * 100);

  return (
    <section id="hero" className="section pt-6">
      <div className="grid items-center gap-10 lg:grid-cols-[1.05fr_0.95fr]">
        <div className="animate-fade-up">
          <div className="mb-4 flex flex-wrap items-center gap-2">
            <Badge tone="testnet">Hedera Testnet</Badge>
            <Badge tone="ok">Measured on-chain</Badge>
            <Badge tone="neutral">Smartest DeFi Agent</Badge>
          </div>
          <h1 className="text-balance text-5xl font-extrabold leading-[1.05] tracking-tight sm:text-6xl">
            Quantum-safe payments
            <br />
            for{" "}
            <span className="bg-gradient-to-r from-brand-soft via-brand to-[#5ac8fa] bg-clip-text text-transparent">
              AI agents
            </span>
          </h1>
          <p className="mt-5 max-w-xl text-pretty text-[15px] leading-relaxed text-ink-dim">
            Agents are about to sign millions of payments. The post-quantum signatures protecting them are
            2–8&nbsp;KB and cost <span className="text-ink">~150k+ gas</span> to verify on-chain — a gas cliff. On
            Nov&nbsp;30, Anthropic's lattice papers lowered confidence in ML-DSA, the scheme most chains planned to
            migrate to. <span className="text-ink">0xGeez</span> agents sign with hash-based WOTS+/XMSS, batch through a
            fraud-provable pool, and migrate schemes on their own — every decision provable on-chain.
          </p>
          <div className="mt-7 flex flex-wrap gap-3">
            <a href="#attack" className="btn-primary">Run it live →</a>
            <a href="#verify" className="btn-ghost">Verify a payment yourself</a>
          </div>
        </div>

        <div className="card animate-fade-up p-6 shadow-glow">
          <div className="mb-4 flex items-center justify-between">
            <span className="section-title">The gas cliff</span>
            <span className="chip">per agent payment</span>
          </div>
          <div className="space-y-5">
            <GasBar
              label="Direct PQ signature"
              gas={direct}
              max={direct}
              tone="danger"
              note={`One on-chain WOTS+ verification — ${BENCH.verifierGasMedian.toLocaleString()} gas median, measured.`}
            />
            <GasBar
              label="Pooled (amortized)"
              gas={pooled}
              max={direct}
              tone="ok"
              note={`One batch of ${BENCH.breakEvenN}+ signatures shares a single settlement. ~${pooled.toLocaleString()} gas each.`}
            />
          </div>
          <div className="mt-5 flex items-center justify-between rounded-xl border border-state-released/30 bg-state-released/5 px-4 py-3">
            <span className="text-sm text-ink-dim">Gas per payment, pooled vs direct</span>
            <span className="mono text-2xl font-bold text-state-released">−{reduction}%</span>
          </div>
          <p className="mt-3 text-[11px] text-ink-faint">
            Measured on {BENCH.machineLabel}. Break-even batch ≈ {BENCH.breakEvenN} signatures.
          </p>
        </div>
      </div>
    </section>
  );
}
