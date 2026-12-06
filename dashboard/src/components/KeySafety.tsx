import { BENCH } from "../lib/bench";
import { SectionHeader, Stat } from "./ui";

function bytes(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_048_576).toFixed(2)} MB`;
  if (n >= 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${n} B`;
}

export default function KeySafety() {
  const k = BENCH.keySafety;
  return (
    <section id="keysafety" className="section">
      <SectionHeader
        index="05"
        kicker="Key safety"
        title="Stateful keys, made safe"
        blurb="Hash-based signatures are one-time: each XMSS leaf may sign exactly once, and reusing a leaf breaks the scheme. Two things make that safe in practice — crash-safe leaf accounting and key compaction."
      />
      <div className="grid gap-4 lg:grid-cols-2">
        <div className="card p-5">
          <span className="section-title">Key compaction</span>
          <div className="mt-3 flex items-end gap-3">
            <div className="mono text-4xl font-extrabold text-brand-soft">{k.compactionX.toLocaleString()}×</div>
            <div className="pb-1 text-sm text-ink-dim">smaller secret state at height 10</div>
          </div>
          <div className="mt-4 space-y-2">
            <div>
              <div className="flex items-center justify-between text-[12px]">
                <span className="text-ink-dim">Naive per-leaf secret store (1,024 keys)</span>
                <span className="mono text-ink">{bytes(k.naiveBytes)}</span>
              </div>
              <div className="mt-1 h-2.5 rounded-full bg-state-slashed/70" style={{ width: "100%" }} />
            </div>
            <div>
              <div className="flex items-center justify-between text-[12px]">
                <span className="text-ink-dim">One 32-byte master seed (keys derived with a PRF)</span>
                <span className="mono text-ink">{bytes(k.seedBytes)}</span>
              </div>
              <div className="mt-1 h-2.5 rounded-full bg-state-released" style={{ width: "0.6%" }} />
            </div>
          </div>
          <p className="mt-3 text-[11px] text-ink-faint">
            The cached Merkle tree is {bytes(k.cachedTreeBytes)} (a ~33× middle ground). Exact, construction-derived —
            docs/BENCHMARKS.md §4.
          </p>
        </div>

        <div className="card p-5">
          <span className="section-title">Crash-safe one-time leaves</span>
          <p className="mt-2 text-[13px] leading-relaxed text-ink-dim">
            Every signature reserves its leaf first — a write-ahead log entry with {k.fsyncsPerReserve} fsyncs — then signs.
            A crash between reserve and sign still burns the leaf, so a restart never hands it out twice.
          </p>
          <div className="mt-4 grid grid-cols-2 gap-3">
            <Stat label="SIGKILL cycles mid-sign" value={`${k.crashKills}×`} sub="process killed, then restarted" />
            <Stat label="Leaves ever reused" value="0" sub="verified across every restart" />
          </div>
          <p className="mt-3 rounded-lg border border-state-released/25 bg-state-released/5 px-3 py-2 text-[12px] text-ink-dim">
            Test: agent/test/crash SIGKILL-injects the signer {k.crashKills} times and asserts no leaf is reused
            (bench/results/guardian-keystore.json).
          </p>
        </div>
      </div>
    </section>
  );
}
