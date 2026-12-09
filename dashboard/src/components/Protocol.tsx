import { useEffect, useMemo, useState } from "react";
import type { Payment } from "../lib/datasource";
import { xmssLadder, poolLadder, type Ladder } from "../lib/crypto";
import { shortHash } from "../lib/format";
import LeanFieldNote from "./LeanFieldNote";
import { Badge } from "./ui";

function useReveal(count: number, stepMs = 650, key?: string) {
  const [n, setN] = useState(0);
  useEffect(() => {
    setN(0);
    if (!count) return;
    let i = 0;
    const t = setInterval(() => {
      i += 1;
      setN(i);
      if (i >= count) clearInterval(t);
    }, stepMs);
    return () => clearInterval(t);
  }, [count, stepMs, key]);
  return n;
}

function LadderView({ ladder, revealKey, leafLabel, rootLabel }: { ladder: Ladder; revealKey: string; leafLabel: string; rootLabel: string }) {
  const reveal = useReveal(ladder.levels.length, 650, revealKey);
  return (
    <div className="space-y-1.5">
      {ladder.levels.map((lv, i) => {
        const shown = i < reveal;
        const isLeaf = i === 0;
        const isRoot = i === ladder.levels.length - 1;
        return (
          <div key={i} className={`transition-all duration-300 ${shown ? "opacity-100" : "opacity-25"}`}>
            {i > 0 && (
              <div className="flex items-center gap-2 pl-3 text-[10px] text-ink-faint">
                <span className="mono">H(0x01 ‖ {lv.side === "left" ? "sibling" : "node"} ‖ {lv.side === "left" ? "node" : "sibling"})</span>
                {lv.sibling && (
                  <span className="mono rounded border border-state-locked/40 bg-state-locked/10 px-1.5 py-0.5 text-state-locked" title={`auth-path sibling: ${lv.sibling}`}>
                    sib {shortHash(lv.sibling, 5, 4)}
                  </span>
                )}
              </div>
            )}
            <div
              className={`mt-1 flex items-center justify-between rounded-lg border px-3 py-2 ${
                isRoot ? "border-brand/50 bg-brand/10" : isLeaf ? "border-state-released/40 bg-state-released/5" : "border-line bg-bg-raised"
              }`}
            >
              <span className="text-[12px] text-ink">
                {isLeaf ? leafLabel : isRoot ? rootLabel : `node · level ${i}`}
              </span>
              <span className="mono text-[11px] text-ink-dim">{shortHash(ladder.levels[i].node, 8, 6)}</span>
            </div>
          </div>
        );
      })}
      <div className={`mt-2 text-[12px] font-semibold ${reveal >= ladder.levels.length ? (ladder.ok ? "text-state-released" : "text-state-slashed") : "text-ink-faint"}`}>
        {reveal < ladder.levels.length ? "hashing…" : ladder.ok ? "✓ folds to the published root" : "✗ root mismatch"}
      </div>
    </div>
  );
}

function CollapsedTree({ height, leaf }: { height: number; leaf: number }) {
  const total = 1 << height;
  const pos = total > 1 ? leaf / (total - 1) : 0.5;
  const W = 260;
  const H = 70;
  const leafX = 12 + pos * (W - 24);
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="w-full" role="img" aria-label="collapsed XMSS tree">
      <path d={`M ${W / 2} 6 L 12 ${H - 16} L ${W - 12} ${H - 16} Z`} fill="#13151d" stroke="#23262f" />
      <circle cx={W / 2} cy="6" r="3" fill="#7c5cff" />
      <text x={W / 2 + 6} y="9" fill="#a48bff" fontSize="8">root</text>
      <line x1={leafX} y1={H - 16} x2={W / 2} y2="6" stroke="#f5a524" strokeWidth="1.2" strokeDasharray="3 3" />
      <circle cx={leafX} cy={H - 16} r="3.5" fill="#30d158" />
      <text x="12" y={H - 3} fill="#636a78" fontSize="8">2^{height} = {total.toLocaleString()} leaves (collapsed) · your leaf #{leaf}</text>
    </svg>
  );
}

export default function Protocol({ payments, onBack }: { payments: Payment[]; onBack: () => void }) {
  const pooled = useMemo(() => payments.filter((p) => p.verify.pool), [payments]);
  const [selId, setSelId] = useState<string | null>(null);
  const selected = useMemo(() => payments.find((p) => p.id === selId) ?? pooled[0] ?? payments[0] ?? null, [payments, selId, pooled]);
  const xmss = selected ? xmssLadder(selected.verify) : null;
  const pool = selected ? poolLadder(selected.verify) : null;

  return (
    <main className="section py-10">
      <a href="/" onClick={(e) => { e.preventDefault(); onBack(); }} className="text-sm text-brand-soft hover:underline">← Back to the dashboard</a>
      <h1 className="mt-4 text-3xl font-bold">Protocol — where the Merkle trees are</h1>
      <p className="mt-2 max-w-2xl text-sm text-ink-dim">
        Two Merkle trees carry 0xGeez. One is the agent's public key (XMSS); the other batches many payments into a
        single 32-byte root posted on Hedera. Pick a payment and watch each one fold, hash by hash, from real data.
      </p>

      {selected && (
        <div className="mt-5 flex flex-wrap gap-1.5">
          {payments.slice(0, 10).map((p) => (
            <button
              key={p.id}
              onClick={() => setSelId(p.id)}
              className={`rounded-lg border px-2.5 py-1 text-xs transition-colors ${p.id === selected.id ? "border-brand/50 bg-brand/10 text-ink" : "border-line bg-bg-raised text-ink-dim hover:bg-bg-hover"}`}
            >
              <span className="mono">{shortHash(p.id, 5, 4)}</span> <span className="text-ink-faint">{p.verify.pool ? "pool" : "direct"}</span>
            </button>
          ))}
        </div>
      )}

      {!selected ? (
        <p className="mt-6 text-ink-dim">No payments available.</p>
      ) : (
        <div className="mt-5 grid gap-4 lg:grid-cols-2">
          <section className="card p-5">
            <div className="mb-1 flex items-center gap-2"><span className="mono text-xs text-brand-soft/80">a</span><h2 className="text-lg font-semibold text-ink">XMSS tree — the agent's public key</h2></div>
            <CollapsedTree height={selected.verify.path.length} leaf={selected.verify.leaf} />
            {xmss && <div className="mt-3"><LadderView ladder={xmss} revealKey={`x-${selected.id}`} leafLabel="leaf · one-time public key" rootLabel="root · agent public key" /></div>}
            <p className="mt-3 text-[11px] leading-relaxed text-ink-faint">
              The root is the agent's public key, registered on-chain in AgentRegistry. Hashing is keccak with RFC 6962
              domain separation: <span className="mono">0x00</span> before a leaf, <span className="mono">0x01</span> before an inner node.
            </p>
          </section>

          <section className="card p-5">
            <div className="mb-1 flex items-center gap-2">
              <span className="mono text-xs text-brand-soft/80">b</span>
              <h2 className="text-lg font-semibold text-ink">Pool claims tree — one root on Hedera</h2>
              <Badge tone="replay">recorded / demo batch</Badge>
            </div>
            {pool ? (
              <>
                <div className="rounded-lg border border-brand/30 bg-brand/5 px-3 py-2 text-[12px]">
                  <span className="text-ink-dim">claims root posted on Hedera</span>{" "}
                  <span className="mono text-brand-soft">{shortHash(pool.claimsRoot, 10, 8)}</span>{" "}
                  <span className="text-ink-faint">· claim index {selected.verify.pool!.index}</span>
                </div>
                <div className="mt-3"><LadderView ladder={pool} revealKey={`p-${selected.id}`} leafLabel="claim leaf (0x00 ‖ leaf ‖ message ‖ sigHash)" rootLabel="claims root (posted on Hedera)" /></div>
                <p className="mt-3 text-[11px] leading-relaxed text-ink-faint">
                  Only the 32-byte claims root is posted on-chain. The chain re-checks a single signature <span className="text-ink-dim">only if someone challenges</span> a claim — then this inclusion path is replayed on-chain and a bad claim slashes the aggregator's bond. Batch data here is recorded/demo from the snapshot.
                </p>
              </>
            ) : (
              <p className="text-[13px] text-ink-dim">This payment settled directly (not pooled). Pick a <span className="text-ink">pool</span> payment above to see the claims tree.</p>
            )}
          </section>
        </div>
      )}

      <div className="mt-4"><LeanFieldNote /></div>
    </main>
  );
}
