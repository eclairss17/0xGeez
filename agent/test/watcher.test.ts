import { describe, it, expect } from "vitest";
import { keccak256, toUtf8Bytes, hexlify, randomBytes } from "ethers";
import { LeanSigner } from "../src/crypto/lean.js";
import { watchBatch, shouldAggregate, hcsProofMessage, type EndorsementRecord, type WatcherOk } from "../src/watcher/watcher.js";
import { step } from "../src/guardian/policy.js";
import type { Observation } from "../src/guardian/types.js";

async function record(label: string): Promise<EndorsementRecord> {
  const k = await LeanSigner.fromSeed(hexlify(randomBytes(32)));
  const e = keccak256(toUtf8Bytes(label));
  return { leanPk: k.publicKey, e, leanSig: await k.sign(e, 0) };
}

function obs(p: Partial<Observation> = {}): Observation {
  return {
    nowMs: 1, currentScheme: "wots-xmss-keccak", rollingGasPerSig: 100_000, pendingSigs: 0, oldestPendingMs: 0,
    leavesUsed: 0, leavesTotal: 1024, aggregateVerifyFailed: false, evidence: [], humanReset: false, ...p,
  };
}

describe("watcher", () => {
  it("shouldAggregate on break-even or deadline", () => {
    expect(shouldAggregate(73, false)).toBe(true);
    expect(shouldAggregate(72, false)).toBe(false);
    expect(shouldAggregate(3, true)).toBe(true);
    expect(shouldAggregate(0, true)).toBe(false);
  });

  it("aggregates and verifies a good batch and digests the proof", async () => {
    const records = [await record("pay/1"), await record("pay/2"), await record("pay/3")];
    const r = await watchBatch(42, records);
    expect(r.ok).toBe(true);
    const ok = r as WatcherOk;
    expect(ok.n).toBe(3);
    expect(ok.proofSha256).toMatch(/^0x[0-9a-f]{64}$/);
    expect(Buffer.from(ok.proofBase64, "base64").length).toBeGreaterThan(100);
    expect(hcsProofMessage(ok).length).toBeLessThanOrEqual(1024);
  }, 120_000);

  it("rejects a batch containing one bad leanSig", async () => {
    const records = [await record("pay/1"), await record("pay/2")];
    records[1].leanSig = await (await LeanSigner.fromSeed(hexlify(randomBytes(32)))).sign(records[1].e, 0); // wrong key for this pk
    const r = await watchBatch(43, records);
    expect(r.ok).toBe(false);
  }, 120_000);

  it("a watcher failure drives the guardian to ALERT", () => {
    const d = step("AGGREGATING", obs({ aggregateVerifyFailed: true }), 0);
    expect(d.to).toBe("ALERT");
    expect(d.actions).toContainEqual({ kind: "page-human", reason: "aggregate proof failed verification" });
  });
});
