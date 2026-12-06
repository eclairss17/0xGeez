// Reads a recorded live run (dashboard/data/live.json, gitignored) and exposes the real Hedera tx
// references so genReplay can overlay them onto the SIMULATED scenario trace: an event that actually
// settled on testnet carries its real 0x tx hash + HashScan link and drops its `simulated` flag, while
// anything that was never run live stays SIMULATED. smoke.ts writes the labels this maps from.
import { existsSync, readFileSync } from "node:fs";
import type { Scenario } from "./events.js";

export interface LiveRef {
  txId: string;
  hashscan: string;
  paymentId?: string;
  leaf?: number;
}

export interface LiveEvent {
  label: string;
  txId: string;
  hashscan: string;
  paymentId?: string;
  leaf?: number;
}

export interface LiveRun {
  label: string;
  recordedAtIso: string;
  network: string;
  deployer?: string;
  merchant?: string;
  contracts?: Record<string, { address: string | null; txHash: string | null }>;
  hcs?: { topicId: string | null; mode: string; detail: string };
  agentSpentHbar?: string;
  events: LiveEvent[];
}

/** Named settlement slots a scenario's RunEvent trace can be overlaid with. */
export interface ScenarioLive {
  lock?: LiveRef;          // escrow lock
  release?: LiveRef;       // honest releaseDirect
  settle?: LiveRef;        // substitution/overcharge refund (+ slash, same tx)
  batchPost?: LiveRef;     // aggregator pool postBatch (fraudulent batch)
  challenge?: LiveRef;     // challenge (+ slash, same tx)
  honestBatchPost?: LiveRef; // a separate honest batch postBatch
  finalize?: LiveRef;      // honest batch finalize
  deposit?: LiveRef;       // treasury deposit
  withdraw?: LiveRef;      // treasury withdraw
}

/** Maps each smoke.ts live.json event label to the scenario slot it settles. Labels not listed here
 *  (merchant bonds, redeploy) are real infra txs kept in live.json + the report, but have no place in
 *  the dashboard's per-scenario RunEvent kinds, so they are intentionally not overlaid. */
const LABEL_MAP: Record<string, { scenario: Scenario; slot: keyof ScenarioLive }> = {
  "lock(honest)": { scenario: "honest", slot: "lock" },
  "releaseDirect(honest)": { scenario: "honest", slot: "release" },
  "lock(substitute)": { scenario: "substitute", slot: "lock" },
  "proveSubstitution(I3)": { scenario: "substitute", slot: "settle" },
  "lock(overcharge)": { scenario: "overcharge", slot: "lock" },
  "proveOvercharge(I2)": { scenario: "overcharge", slot: "settle" },
  "postBatch(fraud)": { scenario: "aggregator_fraud", slot: "batchPost" },
  "challenge(fraud)": { scenario: "aggregator_fraud", slot: "challenge" },
  "postBatch(honest)": { scenario: "aggregator_fraud", slot: "honestBatchPost" },
  "finalize(honest)": { scenario: "aggregator_fraud", slot: "finalize" },
  "treasury.deposit": { scenario: "treasury_rebalance", slot: "deposit" },
  "treasury.withdraw": { scenario: "treasury_rebalance", slot: "withdraw" },
};

export type LiveByScenario = Partial<Record<Scenario, ScenarioLive>>;

/** Load live.json (if present) into a per-scenario slot map. Returns {} when there is no live run. */
export function loadLiveRun(path: string): { run: LiveRun | null; byScenario: LiveByScenario } {
  if (!existsSync(path)) return { run: null, byScenario: {} };
  const run = JSON.parse(readFileSync(path, "utf8")) as LiveRun;
  const byScenario: LiveByScenario = {};
  for (const e of run.events ?? []) {
    const m = LABEL_MAP[e.label];
    if (!m) continue; // bondMerchant / redeploy: real infra, no scenario slot
    const ref: LiveRef = { txId: e.txId, hashscan: e.hashscan, paymentId: e.paymentId, leaf: e.leaf };
    (byScenario[m.scenario] ??= {})[m.slot] = ref;
  }
  return { run, byScenario };
}
