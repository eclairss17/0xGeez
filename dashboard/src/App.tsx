import { useState } from "react";
import { useSnapshot } from "./hooks/useSnapshot";
import { Badge, Dot } from "./components/ui";
import Hero from "./components/Hero";
import TwoTier from "./components/TwoTier";
import SwarmView from "./components/SwarmView";
import GuardianPanel from "./components/GuardianPanel";
import AttackConsole from "./components/AttackConsole";
import VerifyPanel from "./components/VerifyPanel";
import EvidenceFeed from "./components/EvidenceFeed";
import Numbers from "./components/Numbers";
import Footer from "./components/Footer";

const NAV = [
  ["swarm", "Swarm"],
  ["guardian", "Guardian"],
  ["attack", "Attack"],
  ["verify", "Verify"],
  ["evidence", "Evidence"],
  ["numbers", "Numbers"],
] as const;

export default function App() {
  const { ds, snapshot, loading, refresh } = useSnapshot();
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const status = snapshot?.status;

  return (
    <div className="min-h-screen">
      <header className="sticky top-0 z-40 border-b border-line/80 bg-bg/80 backdrop-blur">
        <div className="section flex h-14 items-center justify-between">
          <a href="#top" className="flex items-center gap-2.5">
            <span className="mono rounded-md border border-brand/40 bg-brand/10 px-1.5 py-0.5 text-sm font-bold text-brand-soft">0x</span>
            <span className="text-sm font-semibold tracking-tight">0xGeez</span>
          </a>
          <nav className="hidden items-center gap-5 text-sm text-ink-dim md:flex">
            {NAV.map(([id, label]) => (
              <a key={id} className="hover:text-ink" href={`#${id}`}>{label}</a>
            ))}
          </nav>
          <div className="flex items-center gap-2">
            <Badge tone="testnet">Testnet</Badge>
            {status && (
              <Badge tone={status.mode === "LIVE" ? "live" : "replay"} title={status.degradedReason ?? "live runner connected"}>
                <Dot className={status.mode === "LIVE" ? "bg-state-released animate-pulse" : "bg-ink-faint"} />
                {status.mode}
              </Badge>
            )}
          </div>
        </div>
      </header>

      <main id="top">
        {loading && !snapshot ? (
          <div className="section py-32 text-center text-ink-dim">Loading live state…</div>
        ) : snapshot ? (
          <div className="space-y-20 py-10">
            <Hero />
            <TwoTier />
            <SwarmView
              agents={snapshot.agents}
              merchants={snapshot.merchants}
              payments={snapshot.payments}
              selectedId={selectedId}
              onSelect={setSelectedId}
            />
            <GuardianPanel guardian={snapshot.guardian} />
            <AttackConsole
              ds={ds}
              canRun={status?.online ?? false}
              degradedReason={status?.degradedReason ?? null}
              onComplete={refresh}
            />
            <VerifyPanel ds={ds} payments={snapshot.payments} selectedId={selectedId} onSelect={setSelectedId} />
            <EvidenceFeed evidence={snapshot.evidence} />
            <Numbers />
            <Footer deployment={snapshot.deployment} />
          </div>
        ) : (
          <div className="section py-32 text-center text-ink-dim">Could not load data.</div>
        )}
      </main>
    </div>
  );
}
