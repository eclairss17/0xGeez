// Aggregator: collects many agents' one-time WOTS+ endorsements and folds them into a single posted
// batch. It builds the RFC 6962 claims tree (agent/src/crypto/merkle.ts, byte-identical to
// AggregationPool.sol), produces per-claim inclusion proofs, and a data-availability commitment over
// the raw signatures. The full signatures are published off-chain (HCS, or contract events as a
// fallback) so anyone can challenge a bad claim on-chain within the window.
import { keccak256, concat } from "ethers";
import { buildTree, inclusionProof, claimLeaf, claimBytes, signatureBytes, sigHashOf } from "../crypto/merkle.js";

export interface Endorsement { agent: string; leaf: number; message: string; sig: string[]; path: string[]; }

export interface ClaimRecord {
  index: number;
  agent: string;
  leaf: number;
  message: string;
  sigHash: string;
  leafHash: string;
  claimBytes: string;      // abi.encode(uint256 leaf, bytes32 message, bytes32 sigHash)
  signatureBytes: string;  // abi.encode(bytes32[67] sig, bytes32[] path), published for data availability
  inclusion: string[];
}

export interface Batch {
  claimsRoot: string;
  count: number;
  treeSize: number;
  proofDigest: string;     // DA commitment over the signatures (stands in for the leanVM proof digest)
  claims: ClaimRecord[];
}

export class Aggregator {
  private pending: Endorsement[] = [];

  constructor(private readonly cfg: { minFlush: number; maxWaitMs: number }) {}

  add(e: Endorsement): void {
    this.pending.push(e);
  }

  size(): number {
    return this.pending.length;
  }

  /** The aggregator flushes once the batch is full or the oldest endorsement has waited too long. */
  ready(oldestPendingMs: number): boolean {
    return this.pending.length >= this.cfg.minFlush || oldestPendingMs >= this.cfg.maxWaitMs;
  }

  /** Fold the pending endorsements into one batch and clear the queue. */
  build(): Batch {
    if (this.pending.length === 0) throw new Error("no pending endorsements");
    const items = this.pending;
    this.pending = [];

    const partial = items.map((e) => {
      const sigHash = sigHashOf(e.sig, e.path);
      return {
        agent: e.agent,
        leaf: e.leaf,
        message: e.message,
        sigHash,
        leafHash: claimLeaf(e.leaf, e.message, sigHash),
        claimBytes: claimBytes(e.leaf, e.message, sigHash),
        signatureBytes: signatureBytes(e.sig, e.path),
      };
    });

    const tree = buildTree(partial.map((p) => p.leafHash));
    const claims: ClaimRecord[] = partial.map((p, index) => ({ index, ...p, inclusion: inclusionProof(tree, index) }));
    const proofDigest = keccak256(concat(claims.map((c) => c.signatureBytes)));

    return { claimsRoot: tree.root, count: claims.length, treeSize: tree.size, proofDigest, claims };
  }
}
