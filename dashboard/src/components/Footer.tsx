import type { Snapshot } from "../lib/datasource";
import { hashscanContract, hashscanTopic } from "../lib/format";

const GITHUB_URL = import.meta.env.VITE_GITHUB_URL ?? "https://github.com";

const STEPS = [
  { n: "1", t: "Sign", d: "Each agent signs its payment with a hash-based WOTS+/XMSS one-time key — quantum-safe, no lattices." },
  { n: "2", t: "Batch", d: "The guardian pays direct when gas is low, or folds many endorsements into one fraud-provable pool claim." },
  { n: "3", t: "Settle", d: "Escrow binds each payment to its request; a merchant that cheats is refunded against by fraud proof and slashed." },
  { n: "4", t: "Adapt", d: "Every decision is logged to HCS. On CIRG-grade, corroborated evidence the guardian migrates schemes on its own." },
];

export default function Footer({ deployment }: { deployment: Snapshot["deployment"] }) {
  const contracts = Object.entries(deployment.contracts);

  return (
    <footer id="footer" className="section border-t border-line pt-10">
      <div className="grid gap-8 md:grid-cols-[1.3fr_1fr]">
        <div>
          <span className="section-title">How it works</span>
          <div className="mt-3 grid gap-3 sm:grid-cols-2">
            {STEPS.map((s) => (
              <div key={s.n} className="rounded-xl border border-line bg-bg-raised p-3">
                <div className="flex items-center gap-2">
                  <span className="mono flex h-6 w-6 items-center justify-center rounded-full border border-brand/40 bg-brand/10 text-xs font-bold text-brand-soft">
                    {s.n}
                  </span>
                  <span className="text-sm font-semibold text-ink">{s.t}</span>
                </div>
                <p className="mt-1.5 text-[12px] leading-relaxed text-ink-dim">{s.d}</p>
              </div>
            ))}
          </div>
        </div>

        <div>
          <span className="section-title">On-chain (testnet)</span>
          <dl className="mt-3 space-y-1.5 text-sm">
            {contracts.map(([name, id]) => (
              <div key={name} className="flex items-center justify-between gap-3">
                <dt className="text-ink-dim">{name}</dt>
                <dd>
                  <a href={hashscanContract(id)} target="_blank" rel="noreferrer" className="mono text-xs text-brand-soft hover:underline">
                    {id}
                  </a>
                </dd>
              </div>
            ))}
            {deployment.hcsTopicId && (
              <div className="flex items-center justify-between gap-3">
                <dt className="text-ink-dim">HCS topic</dt>
                <dd>
                  <a href={hashscanTopic(deployment.hcsTopicId)} target="_blank" rel="noreferrer" className="mono text-xs text-brand-soft hover:underline">
                    {deployment.hcsTopicId}
                  </a>
                </dd>
              </div>
            )}
          </dl>
          <a href={GITHUB_URL} target="_blank" rel="noreferrer" className="btn-ghost mt-4 text-xs">
            <svg width="14" height="14" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
              <path d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82a7.5 7.5 0 0 1 4 0c1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.01 8.01 0 0 0 16 8c0-4.42-3.58-8-8-8Z" />
            </svg>
            View source on GitHub
          </a>
        </div>
      </div>

      <div className="mt-10 flex flex-col items-start justify-between gap-2 border-t border-line py-6 text-[11px] text-ink-faint sm:flex-row sm:items-center">
        <span>
          0xGeez — Gas-Efficient Endorsements for ZK-aggregated agents. Hedera testnet. Simulated inputs labelled.
        </span>
        <span>Built for ETHGlobal · Smartest DeFi Agent</span>
      </div>
    </footer>
  );
}
