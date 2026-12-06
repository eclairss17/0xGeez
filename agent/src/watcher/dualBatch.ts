// Live batch path for dual endorsement. Each payment is dual-signed over the shared digest e: the WOTS+
// endorsements fold into the on-chain claims batch (what the pool/escrow verify), and the leanXMSS
// endorsements go through the leanVM watcher, which aggregates and verifies them and emits a proof
// digest for HCS. Both cover the SAME e, so the leanVM proof covers the actual payments.
import { Aggregator, type Batch } from "../aggregator/aggregator.js";
import type { DualEndorsement } from "../crypto/dualSigner.js";
import { watchBatch, type EndorsementRecord, type WatcherResult } from "./watcher.js";

export interface DualBatchResult {
  batch: Batch;            // WOTS claims root + inclusion proofs (on-chain)
  watcher: WatcherResult;  // leanVM aggregate proof + sha256 (off-chain, digest to HCS)
}

/** Fold dual endorsements into one batch: WOTS -> claims root, leanXMSS -> leanVM watcher proof. */
export async function buildAndWatch(batchId: number, agentId: string, endorsements: DualEndorsement[]): Promise<DualBatchResult> {
  const agg = new Aggregator({ minFlush: 1, maxWaitMs: 0 });
  for (const d of endorsements) {
    agg.add({ agent: agentId, leaf: d.wots.leaf, message: d.e, sig: d.wots.sig, path: d.wots.path });
  }
  const batch = agg.build();

  const records: EndorsementRecord[] = endorsements.map((d) => ({ leanPk: d.lean.publicKey, e: d.e, leanSig: d.lean.sig }));
  const watcher = await watchBatch(batchId, records);

  return { batch, watcher };
}
