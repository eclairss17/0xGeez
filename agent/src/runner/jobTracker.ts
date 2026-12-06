// LIVE job tracking (docs/API.md §12). As the runner executes a queued job it builds a JobRecord and
// writes it to KV (`0xgeez:job:<id>`) after every step, so the dashboard can poll a live progress view.
// Every on-chain step's from / to / amount / fee / events come from the REAL receipt + mirror node — never
// hard-coded — and a step is only `confirmed` once its receipt reports SUCCESS; a revert records the
// decoded custom-error reason. Pure helpers (enrichStep, decodeEvents, decodeRevertReason) are chain-free
// so they unit-test with plain mocks.
import type { EventKind, RunEvent, Scenario } from "../swarm/events.js";

export type JobStatus = "queued" | "running" | "done" | "failed";
export type StepStatus = "pending" | "confirmed" | "failed";

export interface JobEvent { name: string; args: Record<string, string> }

export interface JobStep {
  label: string;
  kind: string;               // RunEvent kind (the frontend maps progress on this), e.g. "lock"
  fn: string;                 // contract function, or "" for off-chain steps
  status: StepStatus;
  txId: string | null;        // 0x EVM tx hash (consistent with RunEvent / live.json), null off-chain
  hashscan: string | null;
  from: string | null;        // real EVM sender from the receipt (not a role label)
  to: string | null;          // real EVM recipient (the contract) from the receipt
  amountTinybar: string | null;
  amountHbar: string | null;
  feeTinybar: string | null;
  events: JobEvent[];
  reason: string | null;      // decoded revert reason when status === "failed"
  simulated: boolean;
  cryptoNote: string | null;
}

export interface JobRecord {
  id: string;
  scenario: Scenario;
  status: JobStatus;
  startedMs: number;
  updatedMs: number;
  error: string | null;
  steps: JobStep[];
}

/** Minimal shapes the enrichment reads — satisfied by an ethers TransactionReceipt and a Hedera mirror
 *  `/api/v1/contracts/results/{hash}` response, but kept structural so tests pass plain objects. */
export interface ReceiptLike {
  from?: string | null;
  to?: string | null;
  status?: number | null;        // 1 = SUCCESS, 0 = reverted
  gasUsed: bigint;
  gasPrice?: bigint | null;
  logs: ReadonlyArray<{ topics: ReadonlyArray<string>; data: string }>;
}
export interface MirrorResultLike {
  from?: string;
  to?: string;
  amount?: number | string | null;   // tinybar moved by the top-level call
  result?: string;                    // "SUCCESS" | "CONTRACT_REVERT_EXECUTED" | ...
  error_message?: string | null;      // 0x revert data (custom error) or null
}
export interface AbiLike {
  parseLog(l: { topics: string[]; data: string }): { name: string; args: Record<string, unknown> } | null;
  parseError(data: string): { name: string; args: ReadonlyArray<unknown> } | null;
}

const TINYBAR_PER_WEIBAR = 10_000_000_000n;
const str = (v: unknown): string => (typeof v === "bigint" ? v.toString() : String(v));

/** Map a RunEvent kind to the on-chain function it settled (best effort; "" for off-chain kinds). */
const FN_BY_KIND: Partial<Record<EventKind, string>> = {
  lock: "lock",
  "release-direct": "releaseDirect",
  "release-batch": "finalize",
  "batch-post": "postBatch",
  challenge: "challenge",
};
const CRYPTO_NOTE: Partial<Record<EventKind, string>> = {
  sign: "WOTS+/leanXMSS dual endorsement over the payment digest e",
  "release-direct": "WOTS+ one-time signature verified on-chain (verifyAndConsume burns the leaf)",
  "release-batch": "optimistic claim finalized after the challenge window",
  "batch-post": "RFC 6962 claims root posted; full signatures published for data availability",
  challenge: "challenger reveals the committed WOTS+ signature; an invalid one slashes the aggregator",
  slash: "aggregator bond transferred to the challenger on a proven fraud",
  migrate: "migrating to a hash-based scheme — never a lattice scheme",
  rotate: "fresh XMSS key epoch (leaf margin / scheme change)",
  guardian: "deterministic guardian transition (pure function of the inputs)",
};

/** A JobStep seeded from a RunEvent, before on-chain enrichment. */
export function baseStep(e: RunEvent): JobStep {
  const txId = typeof e.txId === "string" && e.txId.startsWith("0x") ? e.txId : null;
  return {
    label: e.summary,
    kind: e.kind,
    fn: FN_BY_KIND[e.kind] ?? "",
    status: "pending",
    txId,
    hashscan: txId ? e.hashscan : null,
    from: null, to: null, amountTinybar: null, amountHbar: null, feeTinybar: null,
    events: [],
    reason: null,
    simulated: e.simulated,
    cryptoNote: CRYPTO_NOTE[e.kind] ?? null,
  };
}

/** Decode a receipt's logs into named events using whichever ABI recognises each log. */
export function decodeEvents(logs: ReceiptLike["logs"], abis: AbiLike[]): JobEvent[] {
  const out: JobEvent[] = [];
  for (const log of logs) {
    for (const abi of abis) {
      try {
        const parsed = abi.parseLog({ topics: [...log.topics], data: log.data });
        if (parsed) {
          const args: Record<string, string> = {};
          for (const [k, v] of Object.entries(parsed.args)) if (!/^\d+$/.test(k)) args[k] = str(v);
          out.push({ name: parsed.name, args });
          break;
        }
      } catch { /* not this ABI's event */ }
    }
  }
  return out;
}

/** Decode a revert: a custom-error name from the 0x error data, else the raw string, else null. */
export function decodeRevertReason(abis: AbiLike[], errorData?: string | null): string | null {
  if (!errorData) return null;
  if (errorData.startsWith("0x") && errorData.length >= 10) {
    for (const abi of abis) {
      try {
        const e = abi.parseError(errorData);
        if (e) return e.args.length ? `${e.name}(${e.args.map(str).join(", ")})` : e.name;
      } catch { /* not this ABI's error */ }
    }
  }
  return errorData.startsWith("0x") ? null : errorData;
}

export type StepEnrichment = Pick<JobStep, "from" | "to" | "amountTinybar" | "amountHbar" | "feeTinybar" | "events" | "status" | "reason">;

/** An internal HBAR movement from a mirror `/contracts/results/{hash}/actions` entry (tinybar). */
export interface HbarTransfer { from: string; to: string; amountTinybar: string }

/** The dominant HBAR movement: value-bearing transfers aggregated by (from→to), largest total wins.
 *  Captures escrow→merchant on a release and escrow→agent (refund+slash) on a prove*, not the tx-level
 *  operator→escrow call. */
export function primaryTransfer(transfers: HbarTransfer[]): HbarTransfer | null {
  const byPair = new Map<string, { from: string; to: string; total: bigint }>();
  for (const t of transfers) {
    let v: bigint;
    try { v = BigInt(t.amountTinybar); } catch { continue; }
    if (v <= 0n) continue;
    const key = `${t.from}->${t.to}`;
    const cur = byPair.get(key) ?? { from: t.from, to: t.to, total: 0n };
    cur.total += v;
    byPair.set(key, cur);
  }
  let best: { from: string; to: string; total: bigint } | null = null;
  for (const e of byPair.values()) if (!best || e.total > best.total) best = e;
  return best ? { from: best.from, to: best.to, amountTinybar: best.total.toString() } : null;
}

/** Build a step's on-chain fields from the real receipt + mirror result + internal transfers. The HBAR
 *  amount and from/to come from the actual value movement (transfers) when present, falling back to the
 *  mirror top-level amount + the tx-level from/to. `confirmed` requires SUCCESS. */
export function enrichStep(receipt: ReceiptLike, mirror: MirrorResultLike | null, abis: AbiLike[], transfers: HbarTransfer[] = []): StepEnrichment {
  const feeTinybar = ((receipt.gasUsed * (receipt.gasPrice ?? 0n)) / TINYBAR_PER_WEIBAR).toString();
  const primary = transfers.length ? primaryTransfer(transfers) : null;
  const amount = primary?.amountTinybar ?? (mirror?.amount != null && mirror.amount !== "" ? String(mirror.amount) : null);
  const succeeded = receipt.status === 1 && (mirror?.result ? mirror.result === "SUCCESS" : true);
  return {
    from: primary?.from ?? receipt.from ?? mirror?.from ?? null,
    to: primary?.to ?? receipt.to ?? mirror?.to ?? null,
    amountTinybar: amount,
    amountHbar: amount != null ? (Number(amount) / 1e8).toString() : null,
    feeTinybar,
    events: decodeEvents(receipt.logs, abis),
    status: succeeded ? "confirmed" : "failed",
    reason: succeeded ? null : decodeRevertReason(abis, mirror?.error_message) ?? "transaction reverted",
  };
}

export type EnrichTx = (txHash: string) => Promise<StepEnrichment>;
export type WriteJob = (record: JobRecord) => Promise<void>;

/** Tracks one job's record and persists it after every step. */
export class JobTracker {
  private rec: JobRecord;
  constructor(id: string, scenario: Scenario, private readonly write: WriteJob, private readonly now: () => number = Date.now) {
    this.rec = { id, scenario, status: "queued", startedMs: now(), updatedMs: now(), error: null, steps: [] };
  }

  record(): JobRecord { return this.rec; }

  private async flush(): Promise<void> {
    this.rec.updatedMs = this.now();
    await this.write(this.rec);
  }

  async running(): Promise<void> {
    this.rec.status = "running";
    await this.flush();
  }

  /** Record a completed run's events, enriching each on-chain step from the receipt/mirror and writing
   *  the record to KV after every step. Off-chain steps confirm immediately. */
  async recordRun(events: RunEvent[], enrich: EnrichTx): Promise<void> {
    this.rec.status = "running";
    await this.flush();
    for (const e of events) {
      const step = baseStep(e);
      this.rec.steps.push(step);
      if (step.txId) {
        try { Object.assign(step, await enrich(step.txId)); }
        catch (err) { step.status = "failed"; step.reason = (err as Error).message; }
      } else if (step.simulated) {
        // A modeled/simulated step is not a real on-chain confirmation: leave it non-confirmed.
      } else {
        step.status = "confirmed";
      }
      await this.flush();
    }
    const failedStep = this.rec.steps.find((s) => s.status === "failed");
    this.rec.status = failedStep ? "failed" : "done";
    if (failedStep) this.rec.error = failedStep.reason ?? "a step failed";
    await this.flush();
  }

  /** The scenario threw before completing (e.g. a reverted tx): record a decoded failure. */
  async fail(err: unknown, abis: AbiLike[] = []): Promise<void> {
    const data = (err as { data?: string; revert?: { data?: string }; info?: { error?: { data?: string } } });
    const reason = decodeRevertReason(abis, data.data ?? data.revert?.data ?? data.info?.error?.data ?? null);
    this.rec.status = "failed";
    this.rec.error = reason ?? (err as Error).message ?? "job failed";
    const last = this.rec.steps.at(-1);
    if (last && last.status === "pending") { last.status = "failed"; last.reason = this.rec.error; }
    await this.flush();
  }
}
