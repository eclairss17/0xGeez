import { useEffect, useState } from "react";
import type { DataSource, ScenarioName, ScenarioRun, ScenarioStep } from "../lib/datasource";
import type { Mode } from "../hooks/useDashboard";
import { loadDeployments, makeLabeler } from "../lib/onchain";
import { Badge, SectionHeader } from "./ui";
import { hbar } from "../lib/format";

interface ScenarioMeta {
  name: ScenarioName;
  title: string;
  blurb: string;
  plain: string;
  simulated?: boolean;
  tone: "ok" | "danger" | "sim";
}

const SCENARIOS: ScenarioMeta[] = [
  { name: "honest", title: "Honest payment", blurb: "Lock → deliver → WOTS+ endorse → release.", plain: "Pay for a service and release the money only once it arrives.", tone: "ok" },
  { name: "substitute", title: "Substitution attack", blurb: "Merchant serves the wrong resource. Fraud proof I3 refunds and slashes.", plain: "A merchant cheats. Watch it get caught and lose its bond.", tone: "danger" },
  { name: "overcharge", title: "Overcharge attack", blurb: "Merchant bills above its signed price. Fraud proof I2 refunds.", plain: "A merchant overbills. Watch the contract refund you automatically.", tone: "danger" },
  { name: "cirg_downgrade", title: "Crypto downgrade", blurb: "Inject a CIRG-grade practical downgrade; the guardian migrates schemes.", plain: "New research lands. Watch the agent decide whether to switch its crypto.", simulated: true, tone: "sim" },
  { name: "aggregator_fraud", title: "Aggregator fraud", blurb: "Aggregator posts a bad batch claim; a challenge slashes its bond on-chain.", plain: "A batcher lies about a batch. Watch anyone prove it and burn its bond.", tone: "danger" },
  { name: "treasury_rebalance", title: "Treasury rebalance", blurb: "Guardian moves idle funds into yield on SaucerSwap/Bonzo — a real DeFi action.", plain: "Idle funds go to work for yield, and come home when risk rises.", tone: "ok" },
];

const defaultLabeler = makeLabeler(null);

function StepIcon({ status }: { status: ScenarioStep["status"] }) {
  if (status === "done") return <span className="text-state-released">✓</span>;
  if (status === "fail") return <span className="text-state-slashed">✗</span>;
  if (status === "active") return <span className="inline-block h-3 w-3 animate-spin rounded-full border-2 border-brand border-t-transparent" />;
  return <span className="text-ink-faint">○</span>;
}

export default function AttackConsole({
  source,
  mode,
  canRun,
  degradedReason,
  onComplete,
}: {
  source: DataSource;
  mode: Mode;
  canRun: boolean;
  degradedReason: string | null;
  onComplete: () => void;
}) {
  const [runs, setRuns] = useState<Record<string, ScenarioRun>>({});
  const [active, setActive] = useState<ScenarioName | null>(null);
  const [cooldown, setCooldown] = useState(false);
  const [label, setLabel] = useState<(a?: string | null) => string>(() => defaultLabeler);
  useEffect(() => {
    let alive = true;
    void loadDeployments().then((d) => alive && setLabel(() => makeLabeler(d)));
    return () => {
      alive = false;
    };
  }, []);

  async function trigger(name: ScenarioName) {
    if (active || cooldown || !canRun) return;
    setActive(name);
    await source.runScenario(name, (run) => setRuns((r) => ({ ...r, [name]: run })));
    setActive(null);
    onComplete();
    setCooldown(true);
    setTimeout(() => setCooldown(false), 2500);
  }

  const disabled = !canRun || cooldown || active !== null;
  const liveLabel = mode === "LIVE";
  const runVerb = liveLabel ? "Run on testnet" : "Replay recorded run";

  return (
    <section id="attack" className="section">
      <SectionHeader
        index="07"
        kicker="Safety rails"
        title="What happens when someone cheats"
        blurb="Escrow, bonds and fraud proofs are standard DeFi safety rails — not the novel part. What's new sits underneath: the payment each agent authorizes is a quantum-safe WOTS+/XMSS signature Hedera verifies on-chain. These buttons exercise the rails on top of it."
        right={
          <Badge tone={liveLabel ? "live" : "replay"}>{liveLabel ? "Live on Hedera testnet" : "Replay of a recorded testnet run"}</Badge>
        }
      />

      <div className="mb-4 text-[12px] text-ink-faint">
        {liveLabel
          ? "Each button enqueues a real job on the live runner and renders the on-chain steps as they confirm."
          : "Each button replays a recorded testnet run step by step with the real HashScan links — no job is enqueued."}
      </div>
      {mode === "LIVE" && !canRun && (
        <div className="mb-4 rounded-xl border border-state-locked/30 bg-state-locked/5 px-4 py-3 text-sm text-ink-dim">
          Live runner offline{degradedReason ? ` (${degradedReason})` : ""}. Switch to REPLAY to watch the recorded run.
        </div>
      )}

      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
        {SCENARIOS.map((s) => {
          const run = runs[s.name];
          return (
            <div key={s.name} className="card flex flex-col p-4">
              <div className="flex items-center gap-2">
                <h3 className="text-sm font-semibold text-ink">{s.title}</h3>
                {s.simulated && <Badge tone="sim">Simulated</Badge>}
              </div>
              <p className="mt-1 text-[13px] font-medium text-ink">{s.plain}</p>
              <p className="mt-1 text-[11px] leading-snug text-ink-faint">{s.blurb}</p>

              <button
                className={`mt-3 ${s.tone === "ok" ? "btn-primary" : "btn-ghost"} text-xs`}
                disabled={disabled}
                onClick={() => trigger(s.name)}
              >
                {active === s.name ? (liveLabel ? "Running…" : "Replaying…") : cooldown ? "…" : runVerb}
              </button>

              {run && (
                <>
                  <div className="mt-3 border-t border-line pt-2 text-[10px] uppercase tracking-wider text-ink-faint">{run.label}</div>
                  <ol className="mt-2 space-y-1.5">
                    {run.steps.map((st, i) => (
                      <li key={i} className="flex items-start gap-2 text-[12px]">
                        <span className="mt-0.5 w-3 shrink-0 text-center"><StepIcon status={st.status} /></span>
                        <span className={st.status === "pending" ? "text-ink-faint" : "text-ink-dim"}>
                          <span className={st.status === "fail" ? "text-state-slashed" : ""}>{st.label}</span>
                          {(st.from || st.amountTinybar) && (
                            <span className="mono block text-[10px] text-ink-faint">
                              {st.from && st.to ? `${label(st.from)} → ${label(st.to)}` : ""}
                              {st.amountTinybar ? ` · ${hbar(st.amountTinybar)}` : ""}
                            </span>
                          )}
                          {st.reason && <span className="text-state-slashed"> — {st.reason}</span>}
                          {st.hashscanUrl && (
                            <>
                              {" "}
                              <a href={st.hashscanUrl} target="_blank" rel="noreferrer" className="text-brand-soft hover:underline">HashScan ↗</a>
                            </>
                          )}
                        </span>
                      </li>
                    ))}
                  </ol>
                </>
              )}
            </div>
          );
        })}
      </div>
    </section>
  );
}
