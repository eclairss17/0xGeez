/** Guardian state machine. Transitions are pure functions of structured inputs; the LLM only narrates. */
export type GuardianState = "NORMAL" | "AGGREGATING" | "MIGRATING" | "ALERT";
export type Scheme = "wots-xmss-keccak" | "lean-xmss" | "lean-sphincs";

export interface Observation {
  nowMs: number;
  currentScheme: Scheme;             // scheme the agents sign with right now
  rollingGasPerSig: number;          // measured on-chain
  pendingSigs: number;               // queued endorsements
  oldestPendingMs: number;
  leavesUsed: number; leavesTotal: number;
  aggregateVerifyFailed: boolean;
  evidence: EvidenceVerdict[];       // graded, deduplicated
  humanReset: boolean;               // authorized operator reset from ALERT
}

export type Provenance = "lean-checked" | "cirg" | "peer-reviewed" | "preprint" | "social";
export interface EvidenceVerdict { id: string; source: string; provenance: Provenance; scheme: Scheme | "module-lattice"; direction: "lowers" | "raises" | "neutral"; practical: boolean; summary?: string; simulated?: boolean; }

export interface Decision { from: GuardianState; to: GuardianState; rule: string; actions: Action[]; }
export type Action =
  | { kind: "route"; via: "direct" | "pool" }
  | { kind: "migrate"; to: Scheme }
  | { kind: "rotate-keys"; reason: string }
  | { kind: "page-human"; reason: string }
  | { kind: "treasury"; op: "deposit" | "withdraw"; amountTinybar: bigint };
