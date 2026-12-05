import { describe, it, expect } from "vitest";
import { keccak256, toUtf8Bytes, hexlify, randomBytes } from "ethers";
import { keygen, signLeaf } from "../src/crypto/xmss.js";
import { node } from "../src/crypto/wots.js";
import { Aggregator, type Endorsement } from "../src/aggregator/aggregator.js";

const key = keygen(keccak256(toUtf8Bytes("agg/seed")), keccak256(toUtf8Bytes("agg/master")), 6);

function endorsement(leaf: number): Endorsement {
  const message = hexlify(randomBytes(32));
  const s = signLeaf(key, leaf, message);
  return { agent: `agent-${leaf}`, leaf, message, sig: s.sig, path: s.path };
}

// Mirrors AggregationPool._verifyInclusion: recompute the root from a leaf hash and its proof.
function rootFromProof(leafHash: string, index: number, proof: string[]): string {
  let n = leafHash;
  let idx = index;
  for (const sib of proof) {
    n = (idx & 1) === 0 ? node(n, sib) : node(sib, n);
    idx >>= 1;
  }
  return n;
}

describe("Aggregator", () => {
  it("builds a batch whose inclusion proofs all reconstruct the claims root", () => {
    const agg = new Aggregator({ minFlush: 5, maxWaitMs: 30_000 });
    for (let i = 0; i < 5; i++) agg.add(endorsement(i));
    const batch = agg.build();

    expect(batch.count).toBe(5);
    expect(batch.treeSize).toBe(8); // padded to the next power of two
    for (const c of batch.claims) {
      expect(c.sigHash).toMatch(/^0x[0-9a-f]{64}$/);
      expect(c.inclusion).toHaveLength(3); // log2(8)
      expect(rootFromProof(c.leafHash, c.index, c.inclusion)).toBe(batch.claimsRoot);
    }
  });

  it("is deterministic: the same endorsements give the same root and proof digest", () => {
    const build = () => {
      const a = new Aggregator({ minFlush: 1, maxWaitMs: 0 });
      const s = signLeaf(key, 3, keccak256(toUtf8Bytes("fixed")));
      a.add({ agent: "a", leaf: 3, message: keccak256(toUtf8Bytes("fixed")), sig: s.sig, path: s.path });
      return a.build();
    };
    const b1 = build();
    const b2 = build();
    expect(b1.claimsRoot).toBe(b2.claimsRoot);
    expect(b1.proofDigest).toBe(b2.proofDigest);
  });

  it("clears the queue after build and rejects an empty build", () => {
    const agg = new Aggregator({ minFlush: 1, maxWaitMs: 0 });
    agg.add(endorsement(1));
    agg.build();
    expect(agg.size()).toBe(0);
    expect(() => agg.build()).toThrow(/no pending/);
  });

  it("flushes when full or stale", () => {
    const agg = new Aggregator({ minFlush: 3, maxWaitMs: 10_000 });
    expect(agg.ready(0)).toBe(false);
    agg.add(endorsement(1));
    expect(agg.ready(10_001)).toBe(true); // stale
    agg.add(endorsement(2));
    agg.add(endorsement(3));
    expect(agg.ready(0)).toBe(true); // full
  });
});
