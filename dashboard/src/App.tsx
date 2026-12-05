import { useState } from "react";
import { useSnapshot } from "./hooks/useSnapshot";
import { Badge, Dot } from "./components/ui";
import Hero from "./components/Hero";
import SwarmView from "./components/SwarmView";

export default function App() {
  const { snapshot, loading } = useSnapshot();
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const status = snapshot?.status;

  return (
    <div className="min-h-screen">
      <header className="sticky top-0 z-40 border-b border-line/80 bg-bg/80 backdrop-blur">
        <div className="section flex h-14 items-center justify-between">
          <a href="#top" className="flex items-center gap-2.5">
            <span className="mono rounded-md border border-brand/40 bg-brand/10 px-1.5 py-0.5 text-sm font-bold text-brand-soft">
              0x
            </span>
            <span className="text-sm font-semibold tracking-tight">0xGeez</span>
          </a>
          <nav className="hidden items-center gap-5 text-sm text-ink-dim md:flex">
            <a className="hover:text-ink" href="#swarm">Swarm</a>
            <a className="hover:text-ink" href="#guardian">Guardian</a>
            <a className="hover:text-ink" href="#attack">Attack</a>
            <a className="hover:text-ink" href="#verify">Verify</a>
            <a className="hover:text-ink" href="#evidence">Evidence</a>
            <a className="hover:text-ink" href="#numbers">Numbers</a>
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
        ) : (
          <div className="space-y-24 py-10">
            <Hero />
            {snapshot && (
              <SwarmView
                agents={snapshot.agents}
                merchants={snapshot.merchants}
                payments={snapshot.payments}
                selectedId={selectedId}
                onSelect={setSelectedId}
              />
            )}
          </div>
        )}
      </main>
    </div>
  );
}
