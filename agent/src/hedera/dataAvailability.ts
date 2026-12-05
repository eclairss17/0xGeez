// Data availability for aggregated batches. The aggregator posts only a 32-byte claims root on-chain;
// the full signatures must be published somewhere anyone can fetch them to mount a fraud challenge.
// Primary is HCS; the fallback is on-chain contract events. A local file sink is used for the dashboard
// and tests. withFallback() tries the primary and falls back on failure, which is how the runner wires
// HCS -> events when paid gRPC-web transactions are unavailable.
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Batch } from "../aggregator/aggregator.js";

export type DaKind = "hcs" | "events" | "local";
export interface DaResult { kind: DaKind; ref: string } // ref: HCS topic seq, tx hash, or file path

export interface DataAvailability {
  publish(batch: Batch): Promise<DaResult>;
}

/** Writes the full batch (claims + signatures) as JSON the dashboard can read and verify in-browser. */
export class LocalFileDataAvailability implements DataAvailability {
  constructor(private readonly dir: string) {}

  async publish(batch: Batch): Promise<DaResult> {
    mkdirSync(this.dir, { recursive: true });
    const path = join(this.dir, `batch-${batch.claimsRoot.slice(2, 14)}.json`);
    writeFileSync(path, JSON.stringify({ ...batch, postedAt: Date.now() }));
    return { kind: "local", ref: path };
  }
}

/** Try the primary sink; on any failure, publish through the fallback instead. */
export function withFallback(primary: DataAvailability, fallback: DataAvailability): DataAvailability {
  return {
    async publish(batch: Batch): Promise<DaResult> {
      try {
        return await primary.publish(batch);
      } catch {
        return fallback.publish(batch);
      }
    },
  };
}
