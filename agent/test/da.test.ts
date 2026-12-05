import { describe, it, expect } from "vitest";
import { readFileSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { keccak256, toUtf8Bytes } from "ethers";
import { keygen, signLeaf } from "../src/crypto/xmss.js";
import { Aggregator } from "../src/aggregator/aggregator.js";
import { LocalFileDataAvailability, withFallback, type DataAvailability } from "../src/hedera/dataAvailability.js";

const key = keygen(keccak256(toUtf8Bytes("da/seed")), keccak256(toUtf8Bytes("da/master")), 6);

function batch() {
  const agg = new Aggregator({ minFlush: 1, maxWaitMs: 0 });
  const s = signLeaf(key, 2, keccak256(toUtf8Bytes("da/msg")));
  agg.add({ agent: "a", leaf: 2, message: keccak256(toUtf8Bytes("da/msg")), sig: s.sig, path: s.path });
  return agg.build();
}

describe("data availability", () => {
  it("local sink writes a readable batch file with the full signatures", async () => {
    const dir = mkdtempSync(join(tmpdir(), "0xgeez-da-"));
    const b = batch();
    const res = await new LocalFileDataAvailability(dir).publish(b);
    expect(res.kind).toBe("local");
    const stored = JSON.parse(readFileSync(res.ref, "utf8"));
    expect(stored.claimsRoot).toBe(b.claimsRoot);
    expect(stored.claims[0].signatureBytes).toBe(b.claims[0].signatureBytes);
  });

  it("falls back when the primary sink throws", async () => {
    const failing: DataAvailability = { publish: async () => { throw new Error("gRPC-web BUSY"); } };
    const dir = mkdtempSync(join(tmpdir(), "0xgeez-da-"));
    const res = await withFallback(failing, new LocalFileDataAvailability(dir)).publish(batch());
    expect(res.kind).toBe("local");
  });
});
