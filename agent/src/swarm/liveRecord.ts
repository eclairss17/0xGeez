// Shared append-only writer for dashboard/data/live.json (gitignored local record). smoke.ts seeds the
// escrow run; the later live scenario scripts (aggregator_fraud, treasury_rebalance) append their real
// tx events and accumulate per-role HBAR spend here, so genReplay can overlay the whole live run and the
// final report has one source of truth. Never holds keys — only addresses, tx hashes and amounts.
import { existsSync, readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { dirname } from "node:path";

export interface LiveEventRecord {
  label: string;
  txId: string;
  hashscan: string;
  scenario?: string;
  paymentId?: string;
  leaf?: number;
  detail?: Record<string, unknown>;
}

export interface LiveRecord {
  label: "LIVE";
  recordedAtIso: string;
  network: string;
  deployer?: string;
  merchant?: string;
  contracts?: unknown;
  hcs?: unknown;
  spendHbar?: Record<string, string>;
  events: LiveEventRecord[];
  [k: string]: unknown;
}

export function loadOrInitLive(path: string, contracts: unknown): LiveRecord {
  if (existsSync(path)) return JSON.parse(readFileSync(path, "utf8")) as LiveRecord;
  return { label: "LIVE", recordedAtIso: new Date().toISOString(), network: "hedera-testnet", contracts, spendHbar: {}, events: [] };
}

/** Accumulate spend for a role (weibar delta), kept as a 4-dp HBAR string for the report. */
export function addSpend(rec: LiveRecord, role: string, weiDelta: bigint): void {
  rec.spendHbar ??= {};
  const prev = rec.spendHbar[role] ? Math.round(parseFloat(rec.spendHbar[role]) * 1e8) : 0;
  const next = prev + Number(weiDelta / 10_000_000_000n); // weibar -> tinybar
  rec.spendHbar[role] = (next / 1e8).toFixed(4);
}

export function saveLive(path: string, rec: LiveRecord): void {
  mkdirSync(dirname(path), { recursive: true });
  rec.recordedAtIso = new Date().toISOString();
  writeFileSync(path, JSON.stringify(rec, null, 2) + "\n");
}
