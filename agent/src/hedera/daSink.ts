// Data-availability sink for posted aggregation batches. When an HCS DA topic id is configured
// (deployments.hcs.daTopicId, created by `npm run hcs:setup` on the owner's laptop), the batch's DA
// commitment is published to that topic; otherwise the on-chain BatchPosted event is the DA record
// (contract-events fallback, used wherever native HCS gRPC is unavailable). HCS messages cap at 1024 B,
// so only the compact commitment (root + proof digest + batch id + count) goes to HCS — the full
// signatures live in the batch-*.json DA file / the leanVM proof in KV.
import type { TxRef } from "../swarm/chain.js";

export interface DaRecord {
  batchId: number | string;
  claimsRoot: string;
  proofDigest: string;
  count: number;
}

export interface DaSink {
  readonly mode: "hcs" | "events";
  publish(r: DaRecord): Promise<TxRef>;
}

/** Contract-events DA: the pool's BatchPosted(batchId, aggregator, claimsRoot, count, proofDigest) event
 *  already commits the batch on-chain, so there is nothing extra to submit. */
export class EventsDaSink implements DaSink {
  readonly mode = "events" as const;
  async publish(): Promise<TxRef> {
    return { txId: null, hashscan: null };
  }
}

export type TopicSubmit = (message: string) => Promise<TxRef>;

/** HCS DA: publish the compact commitment to the configured DA topic. */
export class HcsDaSink implements DaSink {
  readonly mode = "hcs" as const;
  constructor(private readonly submit: TopicSubmit, private readonly maxBytes = 1024) {}
  async publish(r: DaRecord): Promise<TxRef> {
    const msg = JSON.stringify({ kind: "da", batchId: r.batchId, claimsRoot: r.claimsRoot, proofDigest: r.proofDigest, count: r.count });
    if (Buffer.byteLength(msg, "utf8") > this.maxBytes) throw new Error(`DA record ${Buffer.byteLength(msg)}B exceeds HCS ${this.maxBytes}B cap`);
    return this.submit(msg);
  }
}

/** Pick the DA sink: HCS when a DA topic id AND a topic submitter are both available, else events. */
export function selectDaSink(daTopicId: string | null | undefined, submit?: TopicSubmit): DaSink {
  return daTopicId && submit ? new HcsDaSink(submit) : new EventsDaSink();
}
