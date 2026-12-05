import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { selectDataSource, type DataSource, type Snapshot } from "../lib/datasource";

export interface UseSnapshot {
  ds: DataSource;
  snapshot: Snapshot | null;
  loading: boolean;
  error: string | null;
  refresh: () => void;
}

/** Load the selected data source once and poll it. Default cadence 3s (matches the mirror-node poll). */
export function useSnapshot(pollMs = 3000): UseSnapshot {
  const ds = useMemo(() => selectDataSource(), []);
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const alive = useRef(true);

  const load = useCallback(async () => {
    try {
      const snap = await ds.getSnapshot();
      if (!alive.current) return;
      setSnapshot(snap);
      setError(null);
    } catch (e) {
      if (!alive.current) return;
      setError(e instanceof Error ? e.message : "failed to load data");
    } finally {
      if (alive.current) setLoading(false);
    }
  }, [ds]);

  useEffect(() => {
    alive.current = true;
    void load();
    const t = setInterval(() => void load(), pollMs);
    return () => {
      alive.current = false;
      clearInterval(t);
    };
  }, [load, pollMs]);

  return { ds, snapshot, loading, error, refresh: load };
}
