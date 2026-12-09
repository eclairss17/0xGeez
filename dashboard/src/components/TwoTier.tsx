import { BENCH } from "../lib/bench";
import LeanFieldNote from "./LeanFieldNote";

export default function TwoTier() {
  const proofKB = BENCH.agg.length ? BENCH.agg[BENCH.agg.length - 1].proofKB : 190;
  return (
    <section className="section">
      <div className="card p-5">
        <div className="mb-4 flex items-center justify-between">
          <span className="section-title">Two-tier endorsement</span>
          <span className="chip">one digest · two signatures</span>
        </div>
        <div className="grid items-stretch gap-3 md:grid-cols-[180px_1fr]">
          <div className="flex flex-col items-center justify-center rounded-xl border border-line bg-bg-raised p-4 text-center">
            <div className="text-[11px] uppercase tracking-wider text-ink-faint">Payment digest</div>
            <div className="mono mt-1 text-sm text-ink">keccak256(request)</div>
            <div className="mt-2 text-[11px] text-ink-dim">method · path · body · price · nonce</div>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="rounded-xl border border-brand/40 bg-brand/5 p-4">
              <div className="flex items-center gap-2">
                <span className="rounded border border-brand/40 bg-brand/10 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-brand-soft">
                  Tier 1
                </span>
                <span className="text-sm font-semibold text-ink">WOTS+ / keccak</span>
              </div>
              <p className="mt-2 text-[12px] leading-relaxed text-ink-dim">
                Enforced <span className="text-ink">on Hedera</span>. Verified on-chain in{" "}
                <span className="mono text-ink">{BENCH.verifierGasMedian.toLocaleString()} gas</span> — and recomputable in
                your browser below.
              </p>
            </div>
            <div className="rounded-xl border border-[#5ac8fa]/40 bg-[#0a84ff]/5 p-4">
              <div className="flex items-center gap-2">
                <span className="rounded border border-[#5ac8fa]/40 bg-[#0a84ff]/10 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-[#5ac8fa]">
                  Tier 2
                </span>
                <span className="text-sm font-semibold text-ink">leanXMSS / leanVM</span>
              </div>
              <p className="mt-2 text-[12px] leading-relaxed text-ink-dim">
                Aggregated <span className="text-ink">off-chain</span> into one ~{proofKB} KB proof per batch, its sha256{" "}
                <span className="text-ink">anchored on HCS</span> for data availability and the EIP-8288 migration path.
              </p>
            </div>
          </div>
        </div>
        <div className="mt-3">
          <LeanFieldNote compact />
        </div>
      </div>
    </section>
  );
}
