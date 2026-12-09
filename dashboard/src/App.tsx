import { useEffect, useState } from "react";
import { useDashboard, type Mode } from "./hooks/useDashboard";
import { Badge, Dot } from "./components/ui";
import Hero from "./components/Hero";
import TwoTier from "./components/TwoTier";
import SwarmView from "./components/SwarmView";
import GuardianPanel from "./components/GuardianPanel";
import AttackConsole from "./components/AttackConsole";
import VerifyPanel from "./components/VerifyPanel";
import EvidenceFeed from "./components/EvidenceFeed";
import Numbers from "./components/Numbers";
import KeySafety from "./components/KeySafety";
import Footer from "./components/Footer";
import HowItWorks from "./components/HowItWorks";
import Benchmarks from "./components/Benchmarks";
import Protocol from "./components/Protocol";

const NAV = [
  ["numbers", "Results"],
  ["verify", "Verify"],
  ["guardian", "Guardian"],
  ["evidence", "Evidence"],
  ["keysafety", "Keys"],
  ["attack", "Safety rails"],
] as const;

function ModeSwitch({ mode, setMode, online }: { mode: Mode; setMode: (m: Mode) => void; online: boolean }) {
  return (
    <div className="flex items-center rounded-lg border border-line bg-bg-raised p-0.5 text-xs">
      <button
        onClick={() => setMode("REPLAY")}
        className={`rounded-md px-2.5 py-1 font-semibold transition-colors ${mode === "REPLAY" ? "bg-bg-hover text-ink" : "text-ink-dim hover:text-ink"}`}
      >
        REPLAY
      </button>
      <button
        onClick={() => online && setMode("LIVE")}
        disabled={!online}
        title={online ? "Live on Hedera testnet" : "LIVE is available only when the runner is online"}
        className={`rounded-md px-2.5 py-1 font-semibold transition-colors ${
          mode === "LIVE" ? "bg-state-released/15 text-state-released" : online ? "text-ink-dim hover:text-ink" : "cursor-not-allowed text-ink-faint/50"
        }`}
      >
        LIVE
      </button>
    </div>
  );
}

export default function App() {
  const { mode, setMode, runnerOnline, source, snapshot, loading, refresh } = useDashboard();
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [route, setRoute] = useState<string>(typeof window !== "undefined" ? window.location.pathname : "/");

  useEffect(() => {
    const onPop = () => setRoute(window.location.pathname);
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);

  const navigate = (path: string) => {
    window.history.pushState({}, "", path);
    setRoute(path);
    window.scrollTo(0, 0);
  };

  const status = snapshot?.status;
  const onHow = route === "/how-it-works";
  const onBench = route === "/benchmarks";
  const onProtocol = route === "/protocol";
  const onSub = onHow || onBench || onProtocol;
  const canRun = mode === "REPLAY" || runnerOnline;

  return (
    <div className="min-h-screen">
      <header className="sticky top-0 z-40 border-b border-line/80 bg-bg/80 backdrop-blur">
        <div className="section flex h-14 items-center justify-between">
          <a href="/" onClick={(e) => { e.preventDefault(); navigate("/"); }} className="flex items-center gap-2.5">
            <span className="mono rounded-md border border-brand/40 bg-brand/10 px-1.5 py-0.5 text-sm font-bold text-brand-soft">0x</span>
            <span className="text-sm font-semibold tracking-tight">0xGeez</span>
          </a>
          {!onSub ? (
            <nav className="hidden items-center gap-5 text-sm text-ink-dim md:flex">
              {NAV.map(([id, label]) => (
                <a key={id} className="hover:text-ink" href={`#${id}`}>{label}</a>
              ))}
              <a className="hover:text-ink" href="/protocol" onClick={(e) => { e.preventDefault(); navigate("/protocol"); }}>
                Protocol
              </a>
              <a className="hover:text-ink" href="/benchmarks" onClick={(e) => { e.preventDefault(); navigate("/benchmarks"); }}>
                Benchmarks
              </a>
              <a className="hover:text-ink" href="/how-it-works" onClick={(e) => { e.preventDefault(); navigate("/how-it-works"); }}>
                How it works
              </a>
            </nav>
          ) : (
            <a href="/" onClick={(e) => { e.preventDefault(); navigate("/"); }} className="text-sm text-ink-dim hover:text-ink">
              ← Dashboard
            </a>
          )}
          <div className="flex items-center gap-2">
            <ModeSwitch mode={mode} setMode={setMode} online={runnerOnline} />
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

      {onHow ? (
        <HowItWorks onBack={() => navigate("/")} />
      ) : onBench ? (
        <Benchmarks onBack={() => navigate("/")} />
      ) : onProtocol ? (
        <Protocol payments={snapshot?.payments ?? []} onBack={() => navigate("/")} />
      ) : (
        <main id="top">
          {loading && !snapshot ? (
            <div className="section py-32 text-center text-ink-dim">Loading…</div>
          ) : snapshot ? (
            <div className="space-y-20 py-10">
              <Hero />
              <Numbers />
              <TwoTier />
              <VerifyPanel ds={source} payments={snapshot.payments} selectedId={selectedId} onSelect={setSelectedId} mode={mode} />
              <GuardianPanel guardian={snapshot.guardian} />
              <EvidenceFeed evidence={snapshot.evidence} />
              <KeySafety />
              <SwarmView
                agents={snapshot.agents}
                merchants={snapshot.merchants}
                payments={snapshot.payments}
                selectedId={selectedId}
                onSelect={setSelectedId}
              />
              <AttackConsole source={source} mode={mode} canRun={canRun} degradedReason={status?.degradedReason ?? null} onComplete={refresh} />
              <Footer deployment={snapshot.deployment} />
            </div>
          ) : (
            <div className="section py-32 text-center text-ink-dim">Could not load data.</div>
          )}
        </main>
      )}
    </div>
  );
}
