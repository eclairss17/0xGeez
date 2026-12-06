// Domain types for the dashboard. These mirror the on-chain + agent contracts so that switching from
// mock data to the live Hedera mirror node is a one-line change in index.ts. Nothing here is specific
// to the mock: the same shapes are produced by replay.json and by the mirror-node adapter.

export type GuardianState = "NORMAL" | "AGGREGATING" | "MIGRATING" | "ALERT";
export type Scheme = "wots-xmss-keccak" | "lean-xmss" | "lean-sphincs";
export type Provenance = "lean-checked" | "cirg" | "peer-reviewed" | "preprint" | "social";

export type PaymentState = "locked" | "released" | "refunded" | "slashed";
export type Route = "direct" | "pool";

/** Everything the in-browser verify panel needs to recompute a payment's proof from scratch. */
export interface VerifyBundle {
  /** WOTS+/XMSS membership (signature validity): leafFromSig -> auth path -> root. */
  seed: string;
  root: string;
  message: string;
  leaf: number;
  sig: string[];
  path: string[];
  /** RFC 6962 inclusion of this payment's claim in a finalized batch root (pooled payments only). */
  pool?: {
    claimsRoot: string;
    index: number;
    proof: string[];
  };
}

export interface Payment {
  id: string;
  agentId: string;
  merchantId: string;
  amountTinybar: number;
  state: PaymentState;
  route: Route;
  leaf: number;
  createdMs: number;
  note?: string;
  hashscanUrl?: string;
  /** Aggregation batch this payment's second endorsement was folded into (pooled payments only). */
  batchId?: string;
  verify: VerifyBundle;
}

/**
 * Tier-2 endorsement: the leanXMSS signatures of a whole batch aggregated by leanVM into one proof.
 * Enforced off-chain by watchers (the proof is ~190 KB — too large for Hedera); its sha256 is anchored
 * on HCS as data availability. Tier 1 (keccak WOTS+) is what the Hedera contract verifies.
 */
export interface BatchProof {
  batchId: string;
  scheme: "lean-xmss";
  n: number;
  proofBytes: number;
  sha256: string;
  hcsMessageSha256: string;
  proveMs: number;
  claimIndices?: number[];
  hcsUrl?: string;
  simulated?: boolean;
}

export interface Agent {
  id: string;
  label: string;
  scheme: Scheme;
  leavesUsed: number;
  leavesTotal: number;
}

export interface Merchant {
  id: string;
  label: string;
  honest: boolean;
  bondTinybar: number;
}

export interface GuardianTraceEntry {
  id: string;
  ts: number;
  from: GuardianState;
  to: GuardianState;
  rule: string;
  inputs: Record<string, string | number | boolean>;
  narration: string;
  hcsUrl?: string;
  simulated?: boolean;
}

export interface TreasuryPosition {
  venue: string; // e.g. "SaucerSwap", "Bonzo"
  asset: string; // e.g. "HBAR", "USDC"
  amountTinybar: number;
}

export interface TreasuryAction {
  summary: string;
  venue: string;
  ts: number;
  hashscanUrl?: string;
}

export interface GuardianSnapshot {
  state: GuardianState;
  scheme: Scheme;
  rollingGasPerSig: number;
  pendingSigs: number;
  leavesUsed: number;
  leavesTotal: number;
  trace: GuardianTraceEntry[];
  /** Present once the runner manages treasury on SaucerSwap/Bonzo (docs/API.md). */
  treasury?: {
    positions: TreasuryPosition[];
    lastAction?: TreasuryAction;
  };
}

export interface EvidenceItem {
  id: string;
  source: string;
  provenance: Provenance;
  scheme: Scheme | "module-lattice";
  direction: "lowers" | "raises" | "neutral";
  practical: boolean;
  summary: string;
  simulated: boolean;
  hcsUrl?: string;
  /** Live watcher fields: canonical source link and when it was fetched. */
  url?: string;
  fetchedAtMs?: number;
}

export type ScenarioName =
  | "honest"
  | "substitute"
  | "overcharge"
  | "cirg_downgrade"
  | "aggregator_fraud"
  | "treasury_rebalance";

export interface ScenarioStep {
  label: string;
  status: "pending" | "active" | "done" | "fail";
  hashscanUrl?: string;
  detail?: string;
  amountTinybar?: number;
  from?: string;
  to?: string;
  reason?: string;
  simulated?: boolean;
}

export interface ScenarioRun {
  name: ScenarioName;
  steps: ScenarioStep[];
  done: boolean;
  /** "Replay of a recorded testnet run" | "Live on Hedera testnet" */
  label: string;
  jobId?: string;
}

/** Live job (GET /api/job/:id) — proposed shape, coordinated with the coder (thread 75). */
export interface JobStep {
  label: string;
  kind?: string;
  status: "pending" | "active" | "confirmed" | "failed";
  amountTinybar?: string | number;
  from?: string;
  to?: string;
  txId?: string;
  hashscan?: string;
  reason?: string;
  simulated?: boolean;
}
export interface JobResponse {
  id: string;
  scenario: ScenarioName;
  status: "queued" | "running" | "done" | "failed";
  steps: JobStep[];
}

export type Mode = "LIVE" | "REPLAY";

export interface RunnerStatus {
  mode: Mode;
  online: boolean;
  lastHeartbeatMs: number | null;
  queueDepth: number;
  network: "testnet";
  /** Reason the UI is in REPLAY (null when LIVE). */
  degradedReason: string | null;
}

export interface Snapshot {
  status: RunnerStatus;
  agents: Agent[];
  merchants: Merchant[];
  payments: Payment[];
  guardian: GuardianSnapshot;
  evidence: EvidenceItem[];
  deployment: {
    hcsTopicId: string | null;
    contracts: Record<string, string>;
    mirrorBase: string;
  };
}

/**
 * Single abstraction the whole UI reads through. Mock, replay and mirror-node adapters all implement
 * it; selectDataSource() in index.ts picks one. Switching data sources is one line.
 */
export interface DataSource {
  readonly kind: "mock" | "replay" | "mirror";
  /** Full current snapshot. Cheap to call; adapters cache and poll underneath. */
  getSnapshot(): Promise<Snapshot>;
  /** Trigger a scenario. Mock/replay animate locally; mirror POSTs /api/scenario. */
  runScenario(name: ScenarioName, onStep: (run: ScenarioRun) => void): Promise<ScenarioRun>;
  /** Whether scenario buttons are enabled right now (false => disabled, REPLAY). */
  canRunScenarios(): boolean;
  /** Tier-2 leanVM aggregate proof metadata for a batch (null if not available). */
  getProof(batchId: string): Promise<BatchProof | null>;
}
