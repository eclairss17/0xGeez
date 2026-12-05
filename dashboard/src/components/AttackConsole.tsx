import { useState } from "react";
import type { DataSource, ScenarioName, ScenarioRun, ScenarioStep } from "../lib/datasource";
import { Badge, SectionHeader } from "./ui";

interface ScenarioMeta {
  name: ScenarioName;
  title: string;
  blurb: string;
  simulated?: boolean;
  tone: "ok" | "danger" | "sim";
}

const SCENARIOS: ScenarioMeta[] = [
  { name: "honest", title: "Honest payment", blurb: "Lock → deliver → WOTS+ endorse → release.", tone: "ok" },
  { name: "substitute", title: "Substitution attack", blurb: "Merchant serves the wrong resource. Fraud proof I3 refunds and slashes.", tone: "danger" },
  { name: "overcharge", title: "Overcharge attack", blurb: "Merchant bills above its signed price. Fraud proof I2 refunds.", tone: "danger" },
  { name: "cirg_downgrade", title: "Crypto downgrade", blurb: "Inject a CIRG-grade practical downgrade; the guardian migrates schemes.", simulated: true, tone: "sim" },
  { name: "aggregator_fraud", title: "Aggregator fraud", blurb: "Aggregator posts a bad batch claim; a challenge slashes its bond on-chain.", tone: "danger" },
  { name: "treasury_rebalance", title: "Treasury rebalance", blurb: "Guardian moves idle funds into yield on SaucerSwap/Bonzo — a real DeFi action.", tone: "ok" },
];

function StepIcon({ status }: { status: ScenarioStep["status"] }) {
  if (status === "done") return <span className="text-state-released">✓</span>;
  if (status === "fail") return <span className="text-state-slashed">✕</span>;
  if (status === "active") return <span className="inline-block h-3 w-3 animate-spin rounded-full border-2 border-brand border-t-transparent" />;
  return <span className="text-ink-faint">○</span>;
}

export default function AttackConsole({
  ds,
  canRun,
  degradedReason,
  onComplete,
}: {
  ds: DataSource;
  canRun: boolean;
  degradedReason: string | null;
  onComplete: () => void;
}) {
  const [runs, setRuns] = useState<Record<string, ScenarioRun>>({});
  const [active, setActive] = useState<ScenarioName | null>(null);
  const [cooldown, setCooldown] = useState(false);

  async function trigger(name: ScenarioName) {
    if (active || cooldown || !canRun) return;
    setActive(name);
    await ds.runScenario(name, (run) => setRuns((r) => ({ ...r, [name]: run })));
    setActive(null);
    onComplete();
    setCooldown(true);
    setTimeout(() => setCooldown(false), 3500);
  }

  const disabled = !canRun || cooldown || active !== null;

  return (
    <section id="attack" className="section">
      <SectionHeader
        index="04"
        kicker="Attack console"
        title="Try to break it"
        blurb="Each button runs one fixed scenario on Hedera testnet, then links the resulting transactions on HashScan. Honest payments settle; attacks are caught on-chain."
        right={
          canRun ? (
            <Badge tone="live">runner online</Badge>
          ) : (
            <Badge tone="replay" title={degradedReason ?? undefined}>
              disabled · {degradedReason ? "replay" : "offline"}
            </Badge>
          )
        }
      />

      {!canRun && (
        <div className="mb-4 rounded-xl border border-state-locked/30 bg-state-locked/5 px-4 py-3 text-sm text-ink-dim">
          Live runner offline{degradedReason ? ` (${degradedReason})` : ""}. Showing the recorded run in REPLAY mode;
          scenario buttons are disabled.
        </div>
      )}

      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
        {SCENARIOS.map((s) => {
          const run = runs[s.name];
          return (
            <div key={s.name} className="card flex flex-col p-4">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <div className="flex items-center gap-2">
                    <h3 className="text-sm font-semibold text-ink">{s.title}</h3>
                    {s.simulated && <Badge tone="sim">Simulated</Badge>}
                  </div>
                  <p className="mt-1 text-[12px] leading-snug text-ink-dim">{s.blurb}</p>
                </div>
              </div>

              <button
                className={`mt-3 ${s.tone === "ok" ? "btn-primary" : "btn-ghost"} text-xs`}
                disabled={disabled}
                onClick={() => trigger(s.name)}
              >
                {active === s.name ? "Running…" : cooldown ? "Cooling down…" : "Run scenario"}
              </button>

              {run && (
                <ol className="mt-3 space-y-1.5 border-t border-line pt-3">
                  {run.steps.map((st, i) => (
                    <li key={i} className="flex items-start gap-2 text-[12px]">
                      <span className="mt-0.5 w-3 shrink-0 text-center"><StepIcon status={st.status} /></span>
                      <span className={st.status === "pending" ? "text-ink-faint" : "text-ink-dim"}>
                        {st.label}
                        {st.detail && <span className="text-state-slashed"> — {st.detail}</span>}
                        {st.hashscanUrl && (
                          <>
                            {" "}
                            <a href={st.hashscanUrl} target="_blank" rel="noreferrer" className="text-brand-soft hover:underline">
                              HashScan ↗
                            </a>
                          </>
                        )}
                      </span>
                    </li>
                  ))}
                </ol>
              )}
            </div>
          );
        })}
      </div>
    </section>
  );
}
