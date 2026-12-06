import { useMemo } from "react";
import type { Agent, Merchant, Payment, PaymentState } from "../lib/datasource";
import { Badge, SectionHeader } from "./ui";
import { hbar, shortHash, timeAgo } from "../lib/format";
import { ExternalLink } from "./ui";

const W = 1000;
const H = 460;
const AX = 180;
const MX = 820;

const STATE_COLOR: Record<PaymentState, string> = {
  locked: "#f5a524",
  released: "#30d158",
  refunded: "#ff6b6b",
  slashed: "#ff453a",
};
const STATE_LABEL: Record<PaymentState, string> = {
  locked: "Locked (in escrow)",
  released: "Released",
  refunded: "Refunded",
  slashed: "Slashed",
};

function colY(i: number, n: number) {
  if (n === 1) return H / 2;
  const top = 70;
  const bottom = H - 70;
  return top + ((bottom - top) * i) / (n - 1);
}

function edgePath(ax: number, ay: number, mx: number, my: number) {
  const d = 150;
  return `M ${ax} ${ay} C ${ax + d} ${ay}, ${mx - d} ${my}, ${mx} ${my}`;
}

export default function SwarmView({
  agents,
  merchants,
  payments,
  selectedId,
  onSelect,
}: {
  agents: Agent[];
  merchants: Merchant[];
  payments: Payment[];
  selectedId: string | null;
  onSelect: (id: string) => void;
}) {
  const recent = useMemo(() => payments.slice(0, 9), [payments]);
  const aPos = useMemo(
    () => new Map(agents.map((a, i) => [a.id, { x: AX, y: colY(i, agents.length) }])),
    [agents],
  );
  const mPos = useMemo(
    () => new Map(merchants.map((m, i) => [m.id, { x: MX, y: colY(i, merchants.length) }])),
    [merchants],
  );

  const selected = payments.find((p) => p.id === selectedId) ?? null;
  const agentOf = (id: string) => agents.find((a) => a.id === id);
  const merchantOf = (id: string) => merchants.find((m) => m.id === id);

  return (
    <section id="swarm" className="section">
      <SectionHeader
        index="02"
        kicker="Agent swarm"
        title="A swarm paying merchants, live"
        blurb="Agents sign payments; a guardian routes them direct or through the pool. Colour is the payment's state. Click any payment to inspect it."
        right={
          <div className="hidden gap-3 sm:flex">
            {(Object.keys(STATE_COLOR) as PaymentState[]).map((s) => (
              <span key={s} className="flex items-center gap-1.5 text-[11px] text-ink-dim">
                <span className="h-2.5 w-2.5 rounded-full" style={{ background: STATE_COLOR[s] }} />
                {STATE_LABEL[s]}
              </span>
            ))}
          </div>
        }
      />
      <div className="relative grid gap-4 lg:grid-cols-[1fr_320px]">
        <div className="card overflow-hidden p-2">
          <svg viewBox={`0 0 ${W} ${H}`} className="h-[380px] w-full sm:h-[460px]" role="img" aria-label="Agent to merchant payment graph">
            <defs>
              <marker id="arrow" markerWidth="8" markerHeight="8" refX="6" refY="3" orient="auto">
                <path d="M0,0 L6,3 L0,6" fill="#636a78" />
              </marker>
            </defs>

            {/* column labels */}
            <text x={AX} y="34" fill="#9aa0ad" fontSize="13" textAnchor="middle" fontWeight="600">AGENTS</text>
            <text x={MX} y="34" fill="#9aa0ad" fontSize="13" textAnchor="middle" fontWeight="600">MERCHANTS</text>

            {/* edges */}
            {recent.map((p) => {
              const a = aPos.get(p.agentId);
              const m = mPos.get(p.merchantId);
              if (!a || !m) return null;
              const d = edgePath(a.x, a.y, m.x, m.y);
              const color = STATE_COLOR[p.state];
              const isSel = p.id === selectedId;
              const flowing = p.state === "locked";
              return (
                <g key={p.id} className="cursor-pointer" onClick={() => onSelect(p.id)}>
                  <path d={d} fill="none" stroke="transparent" strokeWidth={16} />
                  <path
                    d={d}
                    fill="none"
                    stroke={color}
                    strokeWidth={isSel ? 3 : 1.6}
                    strokeOpacity={isSel ? 1 : 0.5}
                    strokeDasharray={p.state === "refunded" || p.state === "slashed" ? "6 6" : undefined}
                    markerEnd="url(#arrow)"
                    className={flowing ? "dash-flow" : undefined}
                  />
                  {flowing && (
                    <circle r={5} fill={color}>
                      <animateMotion dur="2.2s" repeatCount="indefinite" path={d} />
                    </circle>
                  )}
                  {(p.state === "refunded" || p.state === "slashed") && (
                    <g transform={`translate(${(a.x + m.x) / 2}, ${(a.y + m.y) / 2})`}>
                      <circle r="9" fill="#13151d" stroke={color} strokeWidth="1.5" />
                      <path d="M-3.5,-3.5 L3.5,3.5 M3.5,-3.5 L-3.5,3.5" stroke={color} strokeWidth="1.6" strokeLinecap="round" />
                    </g>
                  )}
                </g>
              );
            })}

            {/* agent nodes */}
            {agents.map((a) => {
              const p = aPos.get(a.id)!;
              return (
                <g key={a.id}>
                  <circle cx={p.x} cy={p.y} r="8" fill="#7c5cff" stroke="#0a0b0f" strokeWidth="2" />
                  <text x={p.x - 16} y={p.y + 4} fill="#e7e9ee" fontSize="13" textAnchor="end" className="font-mono">
                    {a.label}
                  </text>
                </g>
              );
            })}

            {/* merchant nodes */}
            {merchants.map((m) => {
              const p = mPos.get(m.id)!;
              return (
                <g key={m.id}>
                  <rect x={p.x - 7} y={p.y - 7} width="14" height="14" rx="3" fill={m.honest ? "#0a84ff" : "#ff6b6b"} stroke="#0a0b0f" strokeWidth="2" />
                  <text x={p.x + 16} y={p.y + 4} fill="#e7e9ee" fontSize="13" textAnchor="start" className="font-mono">
                    {m.label}
                  </text>
                </g>
              );
            })}
          </svg>
        </div>

        {/* side panel */}
        <div className="card p-4">
          {selected ? (
            <div className="animate-fade-up">
              <div className="flex items-center justify-between gap-2">
                <span className="mono min-w-0 truncate text-sm font-semibold text-ink" title={selected.id}>
                  {shortHash(selected.id, 10, 8)}
                </span>
                <Badge tone={selected.state === "released" ? "ok" : selected.state === "locked" ? "sim" : "danger"}>
                  {STATE_LABEL[selected.state]}
                </Badge>
              </div>
              <div className="mono mt-3 text-sm text-ink-dim">
                {agentOf(selected.agentId)?.label} <span className="text-ink-faint">→</span> {merchantOf(selected.merchantId)?.label}
              </div>
              <dl className="mt-4 space-y-2 text-sm">
                <Row k="Amount" v={hbar(selected.amountTinybar)} />
                <Row k="Route" v={selected.route === "pool" ? "Aggregation pool" : "Direct"} />
                <Row k="XMSS leaf" v={`#${selected.leaf}`} />
                <Row
                  k="Submitted"
                  v={Date.now() - selected.createdMs > 30 * 86_400_000 ? "recorded run" : timeAgo(selected.createdMs)}
                />
                <Row k="Message" v={shortHash(selected.verify.message)} mono />
              </dl>
              {selected.note && (
                <p className="mt-3 rounded-lg border border-line bg-bg-raised px-3 py-2 text-[12px] text-ink-dim">
                  {selected.note}
                </p>
              )}
              <div className="mt-3 space-y-1.5">
                <div className="flex items-center gap-2 text-[11px]">
                  <span className="rounded border border-brand/40 bg-brand/10 px-1.5 py-0.5 font-semibold text-brand-soft">Tier 1</span>
                  <span className="text-ink-dim">WOTS+/keccak · verified on Hedera</span>
                </div>
                {selected.batchId ? (
                  <div className="flex items-center gap-2 text-[11px]">
                    <span className="rounded border border-[#5ac8fa]/40 bg-[#0a84ff]/10 px-1.5 py-0.5 font-semibold text-[#5ac8fa]">Tier 2</span>
                    <span className="text-ink-dim">leanXMSS · batch <span className="mono">{selected.batchId}</span></span>
                  </div>
                ) : (
                  <div className="flex items-center gap-2 text-[11px]">
                    <span className="rounded border border-line bg-bg px-1.5 py-0.5 font-semibold text-ink-faint">Tier 2</span>
                    <span className="text-ink-faint">direct — not batched</span>
                  </div>
                )}
              </div>
              <div className="mt-4 flex flex-wrap gap-2">
                <a href="#verify" className="btn-primary text-xs" onClick={() => onSelect(selected.id)}>
                  Verify in browser →
                </a>
                {selected.hashscanUrl && (
                  <a href={selected.hashscanUrl} target="_blank" rel="noreferrer" className="btn-ghost text-xs">
                    HashScan{selected.note?.includes("SIMULATED") ? "" : " (recorded tx)"} ↗
                  </a>
                )}
              </div>
            </div>
          ) : (
            <div className="flex h-full min-h-[200px] flex-col items-center justify-center text-center">
              <div className="text-sm text-ink-dim">Select a payment</div>
              <p className="mt-1 text-[12px] text-ink-faint">Click an edge in the graph to inspect the payment, its route and its proof.</p>
            </div>
          )}
        </div>
      </div>
      <p className="mt-3 text-[11px] text-ink-faint">
        Showing the {recent.length} most recent payments.{" "}
        {merchants.some((m) => !m.honest) && <>Red merchant = dishonest counterparty used by the attack scenarios. </>}
        <ExternalLink href="https://hashscan.io/testnet">Open HashScan testnet</ExternalLink>
      </p>
    </section>
  );
}

function Row({ k, v, mono }: { k: string; v: string; mono?: boolean }) {
  return (
    <div className="flex items-center justify-between">
      <dt className="text-ink-faint">{k}</dt>
      <dd className={`text-ink ${mono ? "font-mono" : ""}`}>{v}</dd>
    </div>
  );
}
