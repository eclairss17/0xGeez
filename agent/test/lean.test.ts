import { describe, it, expect } from "vitest";
import { keccak256, toUtf8Bytes, hexlify, randomBytes } from "ethers";
import { LeanSigner, leanVerify, leanAggregate, leanVerifyAggregate } from "../src/crypto/lean.js";

const e1 = keccak256(toUtf8Bytes("endorse/1"));
const e2 = keccak256(toUtf8Bytes("endorse/2"));

describe("leanXMSS wrapper", () => {
  it("signs e and verifies; a wrong e is rejected", async () => {
    const k = await LeanSigner.fromSeed(hexlify(randomBytes(32)));
    const sig = await k.sign(e1, 0);
    expect(leanVerify(k.publicKey, e1, sig)).toBe(true);
    expect(leanVerify(k.publicKey, e2, sig)).toBe(false);
  }, 60_000);

  it("aggregates a batch and verifies it; a wrong claim is rejected", async () => {
    const k1 = await LeanSigner.fromSeed(hexlify(randomBytes(32)));
    const k2 = await LeanSigner.fromSeed(hexlify(randomBytes(32)));
    const s1 = await k1.sign(e1, 0);
    const s2 = await k2.sign(e2, 0);
    const proof = await leanAggregate([
      { publicKey: k1.publicKey, message: e1, signature: s1 },
      { publicKey: k2.publicKey, message: e2, signature: s2 },
    ]);
    expect(proof.length).toBeGreaterThan(2);
    expect(await leanVerifyAggregate(proof, [
      { publicKey: k1.publicKey, message: e1 },
      { publicKey: k2.publicKey, message: e2 },
    ])).toBe(true);
    expect(await leanVerifyAggregate(proof, [
      { publicKey: k1.publicKey, message: e1 },
      { publicKey: k2.publicKey, message: e1 }, // wrong message for k2
    ])).toBe(false);
  }, 120_000);
});
