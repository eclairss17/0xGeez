import { useEffect, useState } from "react";
import type { ScenarioName } from "../lib/datasource";
import { EXAMPLE_LEDGER, loadLedger, type Ledger, type LedgerScenario } from "../lib/ledger";
import { BENCH } from "../lib/bench";
import { Badge } from "./ui";

interface Section {
  id: ScenarioName;
  title: string;
  tone: "ok" | "danger" | "sim";
  story: string;
  flow: string[];
  money: string;
  slash: string;
  crypto: string[];
  simulatedNote?: string;
}

const SECTIONS: Section[] = [
  {
    id: "honest",
    title: "Honest payment",
    tone: "ok",
    story: "An agent buys inference and pays only after it receives exactly what it ordered.",
    flow: [
      "Agent locks the price into the Escrow contract, bound to the exact request digest.",
      "Merchant delivers the resource.",
      "Agent dual-endorses the payment id; Escrow releases the funds to the merchant.",
    ],
    money: "The payment sits in the Escrow contract from lock until release; then it moves to the merchant.",
    slash: "Nothing is slashed, the merchant was honest.",
    crypto: [
      `WOTS+/XMSS one-time signature verified on-chain by Escrow (~${BENCH.verifierGasMedian.toLocaleString()} gas).`,
      "A second leanXMSS endorsement over the same 32-byte digest is folded off-chain into a leanVM STARK proof (data availability).",
    ],
  },
  {
    id: "substitute",
    title: "Substitution attack",
    tone: "danger",
    story: "A merchant delivers a different resource than was paid for. It is caught on-chain and loses its bond.",
    flow: [
      "Agent locks payment in Escrow, bound to the request digest.",
      "Merchant serves the wrong resource and signs the response it actually delivered.",
      "A watcher submits proveSubstitution (I3): the served digest ≠ the bound request digest.",
      "Escrow refunds the agent and slashes the merchant's bond.",
    ],
    money: "Payment is held in Escrow; on fraud it is refunded to the agent, never reaching the merchant.",
    slash: "The merchant's posted bond is slashed: refund to the agent, remainder to the treasury.",
    crypto: [
      "WOTS+/XMSS endorsement verified on-chain.",
      "The merchant's response digest is checked with secp256k1 ecrecover, so the fraud is proven by the contract, not asserted by the agent.",
    ],
  },
  {
    id: "overcharge",
    title: "Overcharge attack",
    tone: "danger",
    story: "A merchant bills above the price it committed to. The contract catches it and refunds the agent.",
    flow: [
      "Merchant signs a price commitment; Escrow locks the agent's payment at that price.",
      "Merchant tries to charge above the commitment.",
      "A watcher submits proveOvercharge (I2): the charged amount > the signed commitment.",
      "Escrow refunds the agent and slashes the merchant's bond.",
    ],
    money: "Payment is held in Escrow at the committed price; the overcharge is never settled.",
    slash: "The merchant's bond is slashed: refund to the agent, remainder to the treasury.",
    crypto: [
      "WOTS+/XMSS endorsement verified on-chain.",
      "The signed price commitment is recovered with secp256k1 ecrecover and compared on-chain.",
    ],
  },
  {
    id: "aggregator_fraud",
    title: "Aggregator fraud",
    tone: "danger",
    story: "An aggregator posts a batch claim that no valid signature backs. Anyone can prove it and slash the bond.",
    flow: [
      "Aggregator bonds and posts a 32-byte claims root to the AggregationPool.",
      "A watcher recomputes the leanVM proof and finds a claim with no backing signature.",
      `Challenger submits the signature + RFC 6962 inclusion proof; the on-chain WOTS+ verifier rejects it (~${BENCH.verifierGasMedian.toLocaleString()} gas).`,
      "The aggregator's bond is slashed.",
    ],
    money: "No agent funds are at risk; the aggregator's own bond backs the claims it posts.",
    slash: "The aggregator's bond is slashed: a reward to the challenger, the remainder to the treasury.",
    crypto: [
      "WOTS+/XMSS single-signature verification on-chain settles the challenge.",
      "RFC 6962 inclusion folding matches the posted claims root; the leanVM STARK proof is the off-chain watcher's fast validity check.",
    ],
  },
  {
    id: "cirg_downgrade",
    title: "CIRG downgrade (migration)",
    tone: "sim",
    story: "A SIMULATED, corroborated, practical downgrade of the signing scheme makes the guardian migrate. The real Nov 30 CIRG statement does not, it is galactic, not practical.",
    flow: [
      "A watcher ingests a downgrade and grades it by provenance (Lean-checked, CIRG, peer-reviewed, preprint, social).",
      "Guardian rule R2 fires only on a top-tier (CIRG/Lean), corroborated, practical verdict.",
      "Guardian migrates signing to the hash-based alternative (lean-sphincs) and rotates keys.",
      "Every decision is logged to HCS.",
    ],
    money: "No funds move; this changes which signature scheme future payments use.",
    slash: "Nothing is slashed; this is a scheme migration, not a fraud.",
    crypto: [
      "The guardian is a deterministic state machine (mirrored in a model-checked TLA+ spec); the LLM only narrates.",
      "Keys migrate WOTS+/XMSS → lean-sphincs, both hash-based, so the move never reintroduces a lattice assumption.",
    ],
    simulatedNote: "The downgrade input is SIMULATED and labelled as such. Fed the real CIRG Statement 1, the guardian correctly does not migrate.",
  },
  {
    id: "treasury_rebalance",
    title: "Treasury rebalance (DeFi)",
    tone: "sim",
    story: "When funds are idle and gas is calm, the guardian puts the treasury to work for yield, and unwinds on a downgrade.",
    flow: [
      "Guardian swaps a slice of idle HBAR to USDC on SaucerSwap and supplies it to Bonzo for yield.",
      "On a downgrade it withdraws; an above-cap withdraw requires a PQ-endorsed approval posted to HCS.",
    ],
    money: "Idle treasury HBAR moves into a Bonzo position and back; large withdrawals are gated by an on-chain PQ approval.",
    slash: "Nothing is slashed; spending caps and the PQ-endorsed approval are the guardrails.",
    crypto: [
      "An above-cap treasury move needs a WOTS+/XMSS-endorsed approval, verified on-chain and logged to HCS.",
    ],
    simulatedNote: "The Bonzo deposit is SIMULATED, the testnet rejected the live deposit. The decision, the PQ endorsement and the HCS log are real; the on-chain Bonzo leg is modelled.",
  },
];

const TONE: Record<Section["tone"], string> = {
  ok: "border-state-released/40",
  danger: "border-state-slashed/40",
  sim: "border-state-locked/40",
};

const proofLo = BENCH.agg.length ? Math.min(...BENCH.agg.map((p) => p.proofKB)) : 163;
const proofHi = BENCH.agg.length ? Math.max(...BENCH.agg.map((p) => p.proofKB)) : 197;

const CONTRIBUTIONS: { title: string; metric: string; what: string; evidence: string }[] = [
  {
    title: "Quantum-safe on-chain authorization",
    metric: `~${Math.round(BENCH.verifierGasMedian / 1000)}k gas`,
    what: "The payment itself is authorized by a hash-based WOTS+/XMSS one-time signature, verified on-chain by Hedera, no elliptic curves, no lattices. To our knowledge, verifying a post-quantum signature as the payment authorization at this gas cost is the new part; escrow around it is standard.",
    evidence: `${BENCH.verifierGasMedian.toLocaleString()} gas median of 1,000 (h=10), contracts/src/WotsVerifier.sol, bench/results/gas-wots.json.`,
  },
  {
    title: "leanVM signature aggregation",
    metric: `${BENCH.poolReduction64}× / ~${BENCH.aggThroughput} sig·s⁻¹`,
    what: `Agent signatures are aggregated with leanVM into one near-constant ${proofLo}–${proofHi} KB proof: ${BENCH.poolReduction64}× cheaper authorization per signature at N=64 (up to ${BENCH.poolReductionMax}×), decoded+verified in ${BENCH.verifyMsLo}–${BENCH.verifyMsHi} ms, byte break-even ≈${BENCH.breakEvenN}, gas break-even N=2 (auth) / N=4 (settlement).`,
    evidence: "bench/results/leanvm.json + cost-curve.json; committed proofs in bench/results/proofs/ with negative checks in leanvm-verify.json.",
  },
  {
    title: "Dual endorsement (on- and off-chain)",
    metric: "112 ms / payment",
    what: "Each payment is endorsed twice over one shared 32-byte digest: a keccak WOTS+ signature Hedera enforces on-chain, and a leanXMSS signature the watcher folds into the leanVM proof off-chain, so the aggregate proof covers the actual payments.",
    evidence: "contracts/src/EndorseLib.sol and agent/src/crypto/endorse.ts (identical digest); bench/results/dual-sign.json.",
  },
  {
    title: "Crypto-agility guardian",
    metric: "4 states, TLC-checked",
    what: "A deterministic 4-state guardian (NORMAL/AGGREGATING/MIGRATING/ALERT) decides when to migrate signing schemes. The real Nov 30 CIRG statement produces no migration (galactic, not practical); a simulated corroborated downgrade does. The LLM only narrates.",
    evidence: "spec/Guardian.tla model-checked with TLC (no deadlock, cooldown, ALERT liveness); agent/src/guardian/policy.ts + evidence grader tests.",
  },
  {
    title: "Stateful-key safety",
    metric: `${BENCH.keySafety.compactionX.toLocaleString()}× smaller`,
    what: `Hash-based keys are one-time: reusing a leaf breaks security. A crash-safe reserve-then-sign leaf store is SIGKILL-injected ${BENCH.keySafety.crashKills}× mid-sign and never reuses a leaf, and the secret state is one 32-byte seed instead of a 2.19 MB per-leaf store at height 10.`,
    evidence: "agent/src/keystore + agent/test/crash (SIGKILL); bench/results/signer.json + guardian-keystore.json.",
  },
];

function hbarFromTinybar(tinybar?: number) {
  if (!tinybar) return "n/a";
  return (tinybar / 100_000_000).toLocaleString(undefined, { maximumFractionDigits: 4 });
}

function LedgerView({ sc }: { sc?: LedgerScenario }) {
  if (!sc) return <p className="text-[12px] text-ink-faint">No ledger recorded yet.</p>;

  // Off-chain / simulated scenario (e.g. treasury): note + decisions.
  if (sc.on_chain === false || (!sc.steps?.length && sc.decisions?.length)) {
    return (
      <div>
        {sc.note && (
          <p className="mb-2 rounded-lg border border-state-locked/30 bg-state-locked/5 px-3 py-2 text-[12px] text-state-locked">
            SIMULATED · {sc.note}
          </p>
        )}
        <ul className="space-y-1 text-[12px] text-ink-dim">
          {(sc.decisions ?? []).map((d, i) => (
            <li key={i} className="flex items-start gap-2">
              <span className="mt-0.5">{d.simulated ? "◻" : "•"}</span>
              <span>
                {d.summary} {d.simulated && <Badge tone="sim">sim</Badge>}
              </span>
            </li>
          ))}
        </ul>
      </div>
    );
  }

  const steps = sc.steps ?? [];
  if (!steps.length) return <p className="text-[12px] text-ink-faint">No ledger rows recorded yet.</p>;
  return (
    <div>
      <div className="overflow-x-auto">
        <table className="w-full text-left text-[12px]">
          <thead>
            <tr className="text-ink-faint">
              <th className="py-1.5 pr-3 font-medium">Step</th>
              <th className="py-1.5 pr-3 font-medium">Value</th>
              <th className="py-1.5 pr-3 font-medium">Gas</th>
              <th className="py-1.5 pr-3 font-medium">Result</th>
              <th className="py-1.5 font-medium">Tx</th>
            </tr>
          </thead>
          <tbody>
            {steps.map((r, i) => (
              <tr key={i} className="border-t border-line align-top">
                <td className="py-1.5 pr-3">
                  <span className="mono text-ink">{r.function ?? r.step}</span>
                  {r.simulated && <Badge tone="sim">sim</Badge>}
                  {r.cryptoNote && (
                    <span className="block max-w-[32ch] truncate text-[10px] text-ink-faint" title={r.cryptoNote}>
                      🔑 {r.cryptoNote}
                    </span>
                  )}
                </td>
                <td className="mono py-1.5 pr-3 text-ink-dim">{r.valueTinybar ? `${hbarFromTinybar(r.valueTinybar)} ℏ` : "n/a"}</td>
                <td className="mono py-1.5 pr-3 text-ink-dim">{r.gasUsed?.toLocaleString() ?? "n/a"}</td>
                <td className="py-1.5 pr-3 text-ink-dim">{r.result ?? "n/a"}</td>
                <td className="py-1.5">
                  {r.hashscanUrl ? (
                    <a href={r.hashscanUrl} target="_blank" rel="noreferrer" className="text-brand-soft hover:underline">HashScan ↗</a>
                  ) : (
                    <span className="text-ink-faint">off-chain</span>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {sc.totals && (
        <p className="mt-2 text-[11px] text-ink-faint">
          fees {sc.totals.fees_hbar ?? "n/a"} ℏ · gas {sc.totals.gas_used_total?.toLocaleString() ?? "n/a"}
          {sc.totals.slashed_hbar && Number(sc.totals.slashed_hbar) > 0 && (
            <> · slashed {sc.totals.slashed_hbar} ℏ → {sc.totals.slashed_to}</>
          )}
        </p>
      )}
    </div>
  );
}

export default function HowItWorks({ onBack }: { onBack: () => void }) {
  const [ledger, setLedger] = useState<Ledger>(EXAMPLE_LEDGER);
  useEffect(() => {
    let alive = true;
    void loadLedger().then((l) => alive && setLedger(l));
    return () => {
      alive = false;
    };
  }, []);

  return (
    <main className="section py-10">
      <a href="/" onClick={(e) => { e.preventDefault(); onBack(); }} className="text-sm text-brand-soft hover:underline">
        ← Back to the dashboard
      </a>
      <h1 className="mt-4 text-3xl font-bold">How 0xGeez works</h1>
      <p className="mt-2 max-w-2xl text-sm text-ink-dim">
        One section per scenario: the plain-language story, who pays whom, where the money sits, what gets slashed, the
        cryptography at each step, and the ledger of the latest real testnet run. Everything is testnet; simulated legs
        are labelled.
      </p>

      <section className="mt-8">
        <h2 className="text-xl font-semibold text-ink">What is actually new</h2>
        <p className="mt-1 max-w-3xl text-[13px] text-ink-dim">
          Escrow, bonds and fraud proofs are standard. To our knowledge, the novel contribution is the quantum-safe
          machinery underneath, five pieces, each with a measured number and the real file or test behind it. We make
          no "first in the world" claim.
        </p>
        <div className="mt-4 grid gap-3 md:grid-cols-2">
          {CONTRIBUTIONS.map((c) => (
            <div key={c.title} className="card p-4">
              <div className="flex items-baseline justify-between gap-3">
                <h3 className="text-sm font-semibold text-ink">{c.title}</h3>
                <span className="mono shrink-0 text-sm font-bold text-brand-soft">{c.metric}</span>
              </div>
              <p className="mt-1.5 text-[13px] text-ink-dim">{c.what}</p>
              <p className="mt-2 text-[11px] text-ink-faint">
                <span className="text-ink-dim">Evidence:</span> {c.evidence}
              </p>
            </div>
          ))}
        </div>
      </section>

      <div className="mt-8 space-y-6">
        {SECTIONS.map((s) => {
          const sc = ledger.scenarios[s.id];
          return (
            <section key={s.id} className={`card border-l-2 p-5 ${TONE[s.tone]}`}>
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-xl font-semibold text-ink">{s.title}</h2>
                {s.tone === "sim" && <Badge tone="sim">Simulated input</Badge>}
              </div>
              <p className="mt-2 max-w-3xl text-[14px] text-ink-dim">{s.story}</p>

              <div className="mt-4 grid gap-4 lg:grid-cols-2">
                <div>
                  <h3 className="section-title">Flow</h3>
                  <ol className="mt-2 list-decimal space-y-1 pl-5 text-[13px] text-ink-dim">
                    {s.flow.map((f, i) => <li key={i}>{f}</li>)}
                  </ol>
                  <h3 className="section-title mt-4">Money</h3>
                  <p className="mt-1 text-[13px] text-ink-dim">{s.money}</p>
                  <h3 className="section-title mt-4">Slashing</h3>
                  <p className="mt-1 text-[13px] text-ink-dim">{s.slash}</p>
                </div>
                <div>
                  <h3 className="section-title">Cryptography</h3>
                  <ul className="mt-2 list-disc space-y-1 pl-5 text-[13px] text-ink-dim">
                    {s.crypto.map((c, i) => <li key={i}>{c}</li>)}
                  </ul>
                  {s.simulatedNote && (
                    <p className="mt-3 rounded-lg border border-state-locked/30 bg-state-locked/5 px-3 py-2 text-[12px] text-state-locked">
                      {s.simulatedNote}
                    </p>
                  )}
                </div>
              </div>

              <div className="mt-4">
                <h3 className="section-title mb-2">Ledger, latest run</h3>
                <LedgerView sc={sc} />
              </div>
            </section>
          );
        })}
      </div>
      <p className="mt-6 text-[11px] text-ink-faint">
        Ledger source: docs/results/ledger.json (falls back to a bundled example until the docs agent publishes it).
      </p>
    </main>
  );
}
