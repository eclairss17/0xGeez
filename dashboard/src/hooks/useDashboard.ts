import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { MockDataSource } from "../lib/datasource/mock";
import { ReplaySource } from "../lib/datasource/replaySource";
import { MirrorDataSource } from "../lib/datasource/mirror";
import type { DataSource, Snapshot } from "../lib/datasource";

export type Mode = "REPLAY" | "LIVE";

export interface Dashboard {
  mode: Mode;
  setMode: (m: Mode) => void;
  runnerOnline: boolean;
  source: DataSource;
  snapshot: Snapshot | null;
  loading: boolean;
  refresh: () => void;
}

/**
 * Owns the REPLAY | LIVE switch. REPLAY is the default and loads first. LIVE is selectable only while
 * the runner is online (polled from /api/status); if it goes offline we fall back to REPLAY.
 */
export function useDashboard(pollMs = 3500): Dashboard {
  const devMock = typeof window !== "undefined" && new URLSearchParams(window.location.search).get("ds") === "mock";
  const replay = useMemo(() => new ReplaySource(), []);
  const live = useMemo(() => new MirrorDataSource(), []);
  const mock = useMemo(() => new MockDataSource(true), []);

  const [mode, setModeRaw] = useState<Mode>("REPLAY");
  const [runnerOnline, setRunnerOnline] = useState<boolean>(devMock);
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  const [loading, setLoading] = useState(true);
  const alive = useRef(true);

  const source: DataSource = useMemo(() => {
    if (devMock) return mode === "LIVE" ? mock : replay;
    return mode === "LIVE" && runnerOnline ? live : replay;
  }, [devMock, mode, runnerOnline, mock, replay, live]);

  const setMode = useCallback(
    (m: Mode) => {
      if (m === "LIVE" && !runnerOnline && !devMock) return; // LIVE gated on runner liveness
      setModeRaw(m);
    },
    [runnerOnline, devMock],
  );

  // Poll runner liveness for the LIVE gate.
  useEffect(() => {
    if (devMock) return;
    alive.current = true;
    const check = async () => {
      const on = await live.isOnline();
      if (!alive.current) return;
      setRunnerOnline(on);
      if (!on) setModeRaw((m) => (m === "LIVE" ? "REPLAY" : m));
    };
    void check();
    const t = setInterval(check, pollMs);
    return () => clearInterval(t);
  }, [devMock, live, pollMs]);

  // Poll the active source's snapshot (re-fetches on mode/source change).
  const load = useCallback(async () => {
    try {
      const snap = await source.getSnapshot();
      if (alive.current) setSnapshot(snap);
    } finally {
      if (alive.current) setLoading(false);
    }
  }, [source]);

  useEffect(() => {
    alive.current = true;
    void load();
    const t = setInterval(() => void load(), pollMs);
    return () => {
      alive.current = false;
      clearInterval(t);
    };
  }, [load, pollMs]);

  return { mode, setMode, runnerOnline, source, snapshot, loading, refresh: load };
}
