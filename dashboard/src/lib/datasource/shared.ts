import { makeKey, signPayments } from "../crypto";
import type {
  Agent,
  EvidenceItem,
  GuardianSnapshot,
  Merchant,
  Payment,
  Snapshot,
} from "./types";
import { hashscanTx } from "../format";

/** On-the-wire shape the runner writes (data/live.json) and replay.json stores. No raw signatures. */
export interface RawPayment {
  id: string;
  agentId: string;
  merchantId: string;
  amountTinybar: number;
  state: Payment["state"];
  route: Payment["route"];
  text: string;
  ageS: number;
  note?: string;
  txId?: string;
}

export interface RawSnapshot {
  agents: Agent[];
  merchants: Merchant[];
  payments: RawPayment[];
  guardian: GuardianSnapshot;
  evidence: EvidenceItem[];
  deployment: Snapshot["deployment"];
}

/** Regenerate each payment's verify bundle from id + text so the verify panel works without raw sigs. */
export function buildPayments(raw: RawSnapshot, nowMs: number): Payment[] {
  return raw.payments
    .map((p) => ({
      id: p.id,
      agentId: p.agentId,
      merchantId: p.merchantId,
      amountTinybar: p.amountTinybar,
      state: p.state,
      route: p.route,
      leaf: 0,
      createdMs: nowMs - p.ageS * 1000,
      note: p.note,
      hashscanUrl: p.txId ? hashscanTx(p.txId) : undefined,
      verify: signPayments(makeKey(p.id), [{ id: p.id, leaf: 0, text: p.text }], p.route === "pool").get(p.id)!,
    }))
    .sort((a, b) => b.createdMs - a.createdMs);
}
