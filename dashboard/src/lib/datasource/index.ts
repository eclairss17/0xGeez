import { MockDataSource } from "./mock";
import { MirrorDataSource } from "./mirror";
import type { DataSource } from "./types";

export * from "./types";

/**
 * Pick the data source. Switching is one line / one URL param:
 *   ?ds=mock   — interactive demo with real verifiable signatures, scenarios enabled
 *   ?ds=replay — the same recorded showcase with scenarios disabled (LIVE badge off)
 *   ?ds=mirror — live: runner API (status/scenario/proof) + deployments, auto-falls back to the
 *                recorded showcase when the runner is offline
 * Default: mirror in production (degrades on its own), mock in dev.
 */
export function selectDataSource(): DataSource {
  const param = new URLSearchParams(window.location.search).get("ds");
  const choice = param ?? (import.meta.env.DEV ? "mock" : "mirror");
  switch (choice) {
    case "mock":
      return new MockDataSource(true);
    case "replay":
      return new MockDataSource(false);
    case "mirror":
    default:
      return new MirrorDataSource();
  }
}
