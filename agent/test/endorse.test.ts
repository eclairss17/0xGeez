import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { endorseDigest } from "../src/crypto/endorse.js";

interface Vec { chainId: number; escrow: string; paymentId: string; requestDigest: string; amount: number; nonce: number; e: string }

describe("endorsement digest", () => {
  it("matches the committed cross-language fixtures", () => {
    const { vectors } = JSON.parse(readFileSync(new URL("../../contracts/test/fixtures/endorse-vectors.json", import.meta.url), "utf8")) as { vectors: Vec[] };
    expect(vectors.length).toBeGreaterThan(0);
    for (const v of vectors) {
      expect(endorseDigest(v.chainId, v.escrow, v.paymentId, v.requestDigest, v.amount, v.nonce)).toBe(v.e);
    }
  });

  it("changes when the amount changes (binds the payment)", () => {
    const base = endorseDigest(296, "0x000000000000000000000000000000000000a6e5", "0x".padEnd(66, "1"), "0x".padEnd(66, "2"), 1000, 0);
    const more = endorseDigest(296, "0x000000000000000000000000000000000000a6e5", "0x".padEnd(66, "1"), "0x".padEnd(66, "2"), 1001, 0);
    expect(base).not.toBe(more);
  });
});
