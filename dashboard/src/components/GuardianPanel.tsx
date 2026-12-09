import type { GuardianSnapshot, GuardianState } from "../lib/datasource";
import { Badge, SectionHeader, ExternalLink } from "./ui";
import { gas, timeAgo } from "../lib/format";

const POS: Record<GuardianState, { x: number; y: number }> = {
  NORMAL: { x: 130, y: 90 },
  AGGREGATING: { x: 400, y: 90 },
  MIGRATING: { x: 400, y: 320 },
  ALERT: { x: 130, y: 320 },
};
const COLOR: Record<GuardianState, string> = {
  NORMAL: "#30d158",
  AGGREGATING: "#0a84ff",
  MIGRATING: "#f5a524",
  ALERT: "#ff453a",
};

const EDGES: Array<{ from: GuardianState; to: GuardianState; label: string; curve?: number }> = [
  { from: "NORMAL", to: "AGGREGATING", label: "R1 gas↑" },
  { from: "AGGREGATING", to: "NORMAL", label: "R1 gas↓", curve: -38 },
  { from: "AGGREGATING", to: "MIGRATING", label: "R2 migrate" },
  { from: "MIGRATING", to: "ALERT", label: "R3 verify-fail" },
  { from: "AGGREGATING", to: "ALERT", label: "R3", curve: 0 },
  { from: "ALERT", to: "NORMAL", label: "R4 reset" },
];

function edgeD(from: GuardianState, to: GuardianState, curve = 0) {
  const a = POS[from];
  const b = POS[to];
  const mx = (a.x + b.x) / 2 + curve;
  const my = (a.y + b.y) / 2 + (curve ? -Math.abs(curve) : 0);
  return `M ${a.x} ${a.y} Q ${mx} ${my} ${b.x} ${b.y}`;
}

export default function GuardianPanel({ guardian }: { guardian: GuardianSnapshot }) {
  const current = guardian.state;
  const last = guardian.trace[0];
  const leafPct = Math.round((guardian.leavesUsed / guardian.leavesTotal) * 100);

  return (
    <section id="guardian" className="section">
      <SectionHeader
        index="03"
        kicker="Guardian"
        title="A deterministic agent you can cross-examine"
        blurb="Transitions are a pure function of structured inputs (mirrored in a TLA+ spec). The LLM only narrates. Every decision is logged to HCS."
        right={
          <Badge tone="neutral" title="signing scheme in use">
            scheme: {guardian.scheme}
          </Badge>
        }
      />

      <div className="grid gap-4 lg:grid-cols-[440px_1fr]">
        {/* state machine */}
        <div className="card p-4">
          <svg viewBox="0 0 530 410" className="w-full" role="img" aria-label="Guardian 4-state machine">
            <defs>
              <marker id="g-arrow" markerWidth="8" markerHeight="8" refX="7" refY="3" orient="auto">
                <path d="M0,0 L6,3 L0,6" fill="#636a78" />
              </marker>
              <marker id="g-arrow-hot" markerWidth="8" markerHeight="8" refX="7" refY="3" orient="auto">
                <path d="M0,0 L6,3 L0,6" fill="#a48bff" />
              </marker>
            </defs>
            {EDGES.map((e, i) => {
              const hot = last && last.from === e.from && last.to === e.to && e.from !== e.to;
              return (
                <g key={i}>
                  <path
                    d={edgeD(e.from, e.to, e.curve)}
                    fill="none"
                    stroke={hot ? "#a48bff" : "#2a2e3a"}
                    strokeWidth={hot ? 2.4 : 1.4}
                    markerEnd={hot ? "url(#g-arrow-hot)" : "url(#g-arrow)"}
                    className={hot ? "dash-flow" : undefined}
                  />
                </g>
              );
            })}
            {(Object.keys(POS) as GuardianState[]).map((s) => {
              const p = POS[s];
              const active = s === current;
              const c = COLOR[s];
              return (
                <g key={s}>
                  <circle
                    cx={p.x}
                    cy={p.y}
                    r={active ? 46 : 40}
                    fill={active ? `${c}22` : "#13151d"}
                    stroke={c}
                    strokeWidth={active ? 3 : 1.4}
                    strokeOpacity={active ? 1 : 0.5}
                    className={active ? "animate-pulse-ring" : undefined}
                  />
                  <text x={p.x} y={p.y - 2} textAnchor="middle" fill={active ? "#fff" : "#9aa0ad"} fontSize="13" fontWeight="700">
                    {s}
                  </text>
                  <text x={p.x} y={p.y + 15} textAnchor="middle" fill={c} fontSize="10" fontWeight="600">
                    {active ? "● current" : ""}
                  </text>
                </g>
              );
            })}
          </svg>
          <div className="mt-2 grid grid-cols-2 gap-3">
            <div className="rounded-lg border border-line bg-bg-raised px-3 py-2">
              <div className="text-[10px] uppercase tracking-wider text-ink-faint">Rolling gas / sig</div>
              <div className="mono mt-0.5 text-lg font-semibold text-ink">{gas(guardian.rollingGasPerSig)}</div>
            </div>
            <div className="rounded-lg border border-line bg-bg-raised px-3 py-2">
              <div className="text-[10px] uppercase tracking-wider text-ink-faint">XMSS leaves used</div>
              <div className="mono mt-0.5 text-lg font-semibold text-ink">
                {leafPct}% <span className="text-[11px] font-normal text-ink-faint">· rotate at 90%</span>
              </div>
            </div>
          </div>
          {guardian.treasury && (
            <div className="mt-3 rounded-lg border border-line bg-bg-raised p-3">
              <div className="flex items-center justify-between">
                <span className="text-[10px] uppercase tracking-wider text-ink-faint">Treasury</span>
                <span className="chip !text-[10px]">DeFi action</span>
              </div>
              <div className="mt-2 flex flex-wrap gap-2">
                {guardian.treasury.positions.map((p, i) => (
                  <span key={i} className="mono rounded-md border border-line bg-bg px-2 py-1 text-[11px] text-ink">
                    {(p.amountTinybar / 100_000_000).toLocaleString(undefined, { maximumFractionDigits: 0 })} {p.asset}
                    <span className="text-ink-faint"> @ {p.venue}</span>
                  </span>
                ))}
              </div>
              {guardian.treasury.lastAction && (
                <div className="mt-2 text-[12px] text-ink-dim">
                  Last: {guardian.treasury.lastAction.summary}
                  {guardian.treasury.lastAction.hashscanUrl && (
                    <>
                      {" "}
                      <a href={guardian.treasury.lastAction.hashscanUrl} target="_blank" rel="noreferrer" className="text-brand-soft hover:underline">HashScan ↗</a>
                    </>
                  )}
                </div>
              )}
            </div>
          )}
          <R1Gauge gas={guardian.rollingGasPerSig} pending={guardian.pendingSigs} />
        </div>

        {/* trace */}
        <div className="card flex flex-col p-4">
          <div className="mb-3 flex items-center justify-between">
            <span className="section-title">Decision trace</span>
            <span className="text-[11px] text-ink-faint">rule · inputs · narration · HCS</span>
          </div>
          <ol className="space-y-3 overflow-y-auto pr-1" style={{ maxHeight: 420 }}>
            {guardian.trace.map((t) => (
              <li key={t.id} className="rounded-xl border border-line bg-bg-raised p-3">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="mono text-xs font-semibold text-ink">
                    {t.from}
                    <span className="text-ink-faint"> → </span>
                    <span style={{ color: COLOR[t.to] }}>{t.to}</span>
                  </span>
                  <span className="chip !text-[10px]">{t.rule}</span>
                  {t.simulated && <Badge tone="sim">Simulated</Badge>}
                  <span className="ml-auto text-[11px] text-ink-faint">{t.ts ? timeAgo(t.ts) : ""}</span>
                </div>
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {Object.entries(t.inputs).map(([k, v]) => (
                    <span key={k} className="mono rounded-md border border-line bg-bg px-1.5 py-0.5 text-[10px] text-ink-dim">
                      {k}=<span className="text-ink">{String(v)}</span>
                    </span>
                  ))}
                </div>
                <p className="mt-2 text-[13px] leading-relaxed text-ink-dim">{t.narration}</p>
                {t.hcsUrl && (
                  <div className="mt-1.5 text-[11px]">
                    <ExternalLink href={t.hcsUrl}>HCS log entry</ExternalLink>
                  </div>
                )}
              </li>
            ))}
          </ol>
        </div>
      </div>
    </section>
  );
}

// Guardian rule R1, from agent/src/guardian/policy.ts: gasThreshold 300_000, minFlush 15, maxWaitMs 30_000.
const R1 = { gasThreshold: 300_000, minFlush: 15, maxWaitMs: 30_000 };

function R1Gauge({ gas, pending }: { gas: number; pending: number }) {
  const scaleMax = Math.max(gas * 1.15, R1.gasThreshold * 1.8);
  const pct = (v: number) => Math.min(100, (v / scaleMax) * 100);
  const above = gas > R1.gasThreshold;
  return (
    <div className="mt-3 rounded-lg border border-line bg-bg-raised p-3">
      <div className="flex items-center justify-between">
        <span className="text-[10px] uppercase tracking-wider text-ink-faint">Rule R1 · route decision</span>
        <span className={`text-[11px] font-semibold ${above ? "text-guardian-aggregating" : "text-guardian-normal"}`}>
          {above ? "AGGREGATING · route via pool" : "NORMAL · pay direct"}
        </span>
      </div>
      <div className="relative mt-2 h-4 rounded-full border border-line bg-bg">
        <div className={`h-full rounded-full ${above ? "bg-guardian-aggregating" : "bg-guardian-normal"}`} style={{ width: `${pct(gas)}%` }} />
        <div className="absolute inset-y-0" style={{ left: `${pct(R1.gasThreshold)}%` }}>
          <div className="h-full w-px bg-state-locked" />
          <div className="mono absolute -top-0.5 ml-1 whitespace-nowrap text-[9px] text-state-locked">300k threshold</div>
        </div>
      </div>
      <div className="mt-1 flex items-center justify-between text-[11px]">
        <span className="mono text-ink">{gas.toLocaleString()} gas/sig</span>
        <span className="text-ink-faint">batch flushes at {R1.minFlush} pending ({pending} now) or {R1.maxWaitMs / 1000}s</span>
      </div>
    </div>
  );
}
