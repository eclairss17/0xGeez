import { MockDataSource } from "./mock";
import { ReplayDataSource } from "./replay";
import { MirrorDataSource } from "./mirror";
import type { DataSource } from "./types";

export * from "./types";

/**
 * Pick the data source. Switching is one line / one URL param:
 *   ?ds=mock   — fully offline, animated demo data with real verifiable signatures
 *   ?ds=replay — the recorded run (data/replay.json), scenarios disabled
 *   ?ds=mirror — live: runner API + snapshot, auto-falls back to replay when the runner is offline
 * Default: mirror in production (falls back to replay on its own), mock in dev.
 */
export function selectDataSource(): DataSource {
  const param = new URLSearchParams(window.location.search).get("ds");
  const choice = param ?? (import.meta.env.DEV ? "mock" : "mirror");
  switch (choice) {
    case "mock":
      return new MockDataSource();
    case "replay":
      return new ReplayDataSource();
    case "mirror":
    default:
      return new MirrorDataSource();
  }
}
