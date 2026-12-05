// Watcher: for a batch above the break-even size (or on deadline), fold the agents' leanXMSS
// endorsements over e into one leanVM proof and verify it. On success it returns the proof (base64) and
// its sha256 — only the digest (with N and prove_ms) goes to HCS, which caps messages at 1024 bytes. On
// aggregation or verification failure it returns ok:false; the runner feeds that to the guardian as
// aggregateVerifyFailed, which forces ALERT and a fall back to per-signature on-chain verification.
import { createHash } from "node:crypto";
import { leanAggregate, leanVerifyAggregate, type HexSignedMessage, type HexClaim } from "../crypto/lean.js";

/** One agent's second endorsement over the shared digest e. */
export interface EndorsementRecord { leanPk: string; e: string; leanSig: string }

export interface WatcherConfig { breakEven: number }
export const WATCHER_DEFAULTS: WatcherConfig = { breakEven: 70 };

/** Aggregate when the batch beats the break-even size, or on a deadline with any endorsements. */
export function shouldAggregate(n: number, deadlineReached: boolean, cfg: WatcherConfig = WATCHER_DEFAULTS): boolean {
  return n >= cfg.breakEven || (deadlineReached && n > 0);
}

export interface WatcherOk { ok: true; batchId: number; n: number; proveMs: number; proofSha256: string; proofBase64: string }
export interface WatcherFail { ok: false; batchId: number; n: number; reason: string }
export type WatcherResult = WatcherOk | WatcherFail;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function withBackoff<T>(fn: () => Promise<T>, tries = 3): Promise<T> {
  let delay = 50;
  for (let i = 0; i < tries; i++) {
    try {
      return await fn();
    } catch (e) {
      if (i === tries - 1) throw e;
      console.error(`[watcher] aggregate attempt ${i + 1} failed, retrying in ${delay}ms:`, (e as Error).message);
      await sleep(delay);
      delay *= 2;
    }
  }
  throw new Error("unreachable");
}

/** Aggregate and verify a batch. A single bad leanSig makes aggregate reject (raw sigs are checked first). */
export async function watchBatch(batchId: number, records: EndorsementRecord[], cfg: WatcherConfig = WATCHER_DEFAULTS): Promise<WatcherResult> {
  void cfg;
  const n = records.length;
  const signed: HexSignedMessage[] = records.map((r) => ({ publicKey: r.leanPk, message: r.e, signature: r.leanSig }));
  const claims: HexClaim[] = records.map((r) => ({ publicKey: r.leanPk, message: r.e }));
  try {
    const t0 = Date.now();
    const proofHex = await withBackoff(() => leanAggregate(signed));
    if (!(await leanVerifyAggregate(proofHex, claims))) {
      return { ok: false, batchId, n, reason: "aggregate verification failed" };
    }
    const proofBytes = Buffer.from(proofHex.slice(2), "hex");
    return {
      ok: true,
      batchId,
      n,
      proveMs: Date.now() - t0,
      proofSha256: `0x${createHash("sha256").update(proofBytes).digest("hex")}`,
      proofBase64: proofBytes.toString("base64"),
    };
  } catch (e) {
    return { ok: false, batchId, n, reason: (e as Error).message };
  }
}

/** HCS message for a verified batch: digest only (stays under the 1024-byte HCS limit). */
export function hcsProofMessage(r: WatcherOk): string {
  return JSON.stringify({ kind: "proof", batchId: r.batchId, n: r.n, proveMs: r.proveMs, proofSha256: r.proofSha256 });
}
