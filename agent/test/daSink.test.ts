import { describe, it, expect } from "vitest";
import { selectDaSink, HcsDaSink, EventsDaSink } from "../src/hedera/daSink.js";
import type { TxRef } from "../src/swarm/chain.js";

const rec = { batchId: 7, claimsRoot: "0x" + "ab".repeat(32), proofDigest: "0x" + "cd".repeat(32), count: 4 };

describe("DA sink selection (HCS when topic present, else contract events)", () => {
  it("selects the events sink when no DA topic id is configured", async () => {
    const sink = selectDaSink(null);
    expect(sink).toBeInstanceOf(EventsDaSink);
    expect(sink.mode).toBe("events");
    // events DA is the on-chain BatchPosted event; nothing extra is submitted.
    expect(await sink.publish(rec)).toEqual({ txId: null, hashscan: null });
  });

  it("selects the events sink when a topic id exists but no submitter is available", () => {
    expect(selectDaSink("0.0.5005").mode).toBe("events");
  });

  it("selects the HCS sink and publishes a compact commitment when a topic id and submitter are present", async () => {
    const seen: string[] = [];
    const submit = async (m: string): Promise<TxRef> => { seen.push(m); return { txId: "0.0.1@2.3", hashscan: "https://hashscan.io/testnet/transaction/0.0.1@2.3" }; };
    const sink = selectDaSink("0.0.5005", submit);
    expect(sink).toBeInstanceOf(HcsDaSink);
    expect(sink.mode).toBe("hcs");
    const ref = await sink.publish(rec);
    expect(ref.txId).toBe("0.0.1@2.3");
    expect(seen).toHaveLength(1);
    const msg = JSON.parse(seen[0]);
    expect(msg).toMatchObject({ kind: "da", batchId: 7, claimsRoot: rec.claimsRoot, proofDigest: rec.proofDigest, count: 4 });
  });

  it("rejects a DA record that would exceed the 1024-byte HCS message cap", async () => {
    const submit = async (): Promise<TxRef> => ({ txId: "x", hashscan: "x" });
    const tiny = new HcsDaSink(submit, 8);
    await expect(tiny.publish(rec)).rejects.toThrow(/exceeds HCS/);
  });
});
