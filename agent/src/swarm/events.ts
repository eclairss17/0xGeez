// Shared run-trace types. These match docs/API.md §2 and §4 exactly; the dashboard renders RunEvent[]
// and the scenario enum is the only accepted POST /api/scenario value.
import type { GuardianState } from "../guardian/types.js";

export const SCENARIOS = ["honest", "substitute", "overcharge", "cirg_downgrade", "aggregator_fraud", "treasury_rebalance"] as const;
export type Scenario = (typeof SCENARIOS)[number];

export function isScenario(x: unknown): x is Scenario {
  return typeof x === "string" && (SCENARIOS as readonly string[]).includes(x);
}

export type EventKind =
  | "sign" | "lock" | "release-direct" | "release-batch" | "batch-post" | "challenge"
  | "slash" | "refund" | "guardian" | "migrate" | "rotate" | "heartbeat" | "treasury";

export interface RunEvent {
  t: number;                 // ms since run start
  kind: EventKind;
  scenario: Scenario;
  simulated: boolean;
  guardianState: GuardianState;
  rule: string | null;       // guardian rule id when kind === "guardian"
  txId: string | null;       // Hedera tx id or 0x EVM tx hash
  hashscan: string | null;
  summary: string;
  detail?: Record<string, unknown>;
}

export interface GasSummary {
  direct: { perPaymentGas: number; samples: number };
  pool: { perPaymentGas: number; batchSize: number; samples: number };
}

/** A real payment produced by a live scenario run, carrying a verify bundle so the dashboard's Verify
 *  panel recomputes it. The runner appends these to the pushed snapshot's payments (docs/API.md §11). */
export interface PaymentRecord {
  id: string;                 // the 32-byte message the WOTS+ signature covers (= verify.message)
  agentId: string;
  merchantId: string;
  amountTinybar: number;      // real escrow amount (1 HBAR = 100000000)
  createdMs: number;          // real wall-clock time
  state: "released" | "refunded" | "slashed";
  route: "direct" | "pool";
  leaf: number;
  hashscanUrl: string | null; // the settling tx (releaseDirect / proveSubstitution / proveOvercharge)
  verify: { seed: string; root: string; message: string; leaf: number; sig: string[]; path: string[] };
}

export interface RunResult {
  label: "LIVE" | "REPLAY";
  recordedAtIso: string;
  network: "hedera-testnet";
  gas: GasSummary;
  events: RunEvent[];
  payments?: PaymentRecord[]; // real payments this run settled (payment scenarios only)
}
