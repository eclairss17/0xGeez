import { describe, it, expect } from "vitest";
import { keccak256, toUtf8Bytes, hexlify, randomBytes } from "ethers";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { keygen } from "../src/crypto/xmss.js";
import { DualSigner } from "../src/crypto/dualSigner.js";
import { LeafStore } from "../src/keystore/leafStore.js";
import { endorseDigest } from "../src/crypto/endorse.js";
import { buildAndWatch } from "../src/watcher/dualBatch.js";
import type { WatcherOk } from "../src/watcher/watcher.js";

const wots = keygen(keccak256(toUtf8Bytes("dl/seed")), keccak256(toUtf8Bytes("dl/master")), 6);

async function signer() {
  const dir = mkdtempSync(join(tmpdir(), "0xgeez-dl-"));
  const store = LeafStore.open(dir, { keyId: "k0", height: 6, counters: ["wots", "lean"] });
  return DualSigner.create(wots, hexlify(randomBytes(32)), store);
}

describe("dual endorsement live batch", () => {
  it("dual-signs e, folds WOTS into the claims batch and leanXMSS into one verified leanVM proof", async () => {
    const s = await signer();
    const ends = [];
    for (let i = 0; i < 3; i++) {
      const e = endorseDigest(296, "0x0000000000000000000000000000000000000001", keccak256(toUtf8Bytes(`pay/${i}`)), keccak256(toUtf8Bytes(`req/${i}`)), 100000, i);
      ends.push(await s.endorse(e));
    }
    const { batch, watcher } = await buildAndWatch(7, "swarm", ends);
    expect(batch.count).toBe(3);
    expect(batch.claims[0].message).toBe(ends[0].e); // on-chain claim is over e
    expect(watcher.ok).toBe(true);
    expect((watcher as WatcherOk).proofSha256).toMatch(/^0x[0-9a-f]{64}$/);
  }, 120_000);

  it("a tampered leanXMSS endorsement fails the watcher (-> guardian ALERT)", async () => {
    const s = await signer();
    const e = endorseDigest(296, "0x0000000000000000000000000000000000000001", keccak256(toUtf8Bytes("pay/x")), keccak256(toUtf8Bytes("req/x")), 100000, 0);
    const d = await s.endorse(e);
    d.lean.sig = `0x${"00".repeat(2404)}`; // corrupt the leanXMSS signature
    const { watcher } = await buildAndWatch(8, "swarm", [d]);
    expect(watcher.ok).toBe(false);
  }, 120_000);
});
