// Chain adapter: the scenario engine computes all cryptography (signing, claims, proofs, fraud proofs)
// and calls this to settle on-chain. The live adapter (used by the runner) is ethers + @hashgraph/sdk
// against Hedera testnet; SimulatedChain below is a deterministic, offline stand-in used by tests and to
// generate dashboard/data/replay.json without a funded account. Both return the same TxRef shape, so the
// scenario engine and its RunEvent output are identical whether live or simulated.
import { keccak256, toUtf8Bytes } from "ethers";

export interface TxRef { txId: string | null; hashscan: string | null }

export interface LockParams { merchant: string; requestDigest: string; maxPrice: bigint; deadline: number; priceSig: string; amountTinybar: bigint }
export interface DirectParams { id: string; leaf: number; sig: string[]; path: string[] }
export interface BatchReleaseParams { id: string; batchId: number; leaf: number; sigHash: string; inclusion: string[]; index: number }
export interface SubstitutionParams { id: string; servedDigest: string; merchantSig: string }
export interface OverchargeParams { id: string; charged: bigint; merchantSig: string }
export interface PostBatchParams { claimsRoot: string; count: number; proofDigest: string }
export interface ChallengeParams { batchId: number; claimIndex: number; claimBytes: string; inclusion: string[]; signatureBytes: string }

export interface ChainAdapter {
  readonly network: "hedera-testnet";
  readonly simulated: boolean;
  lock(p: LockParams): Promise<TxRef & { id: string }>;
  releaseDirect(p: DirectParams): Promise<TxRef>;
  releaseViaBatch(p: BatchReleaseParams): Promise<TxRef>;
  proveSubstitution(p: SubstitutionParams): Promise<TxRef>;
  proveOvercharge(p: OverchargeParams): Promise<TxRef>;
  postBatch(p: PostBatchParams): Promise<TxRef & { batchId: number }>;
  finalize(batchId: number): Promise<TxRef>;
  challenge(p: ChallengeParams): Promise<TxRef>;
  heartbeat(spentTinybar: bigint): Promise<TxRef>;
}

/** Deterministic offline adapter. Tracks just enough state to reject invalid orderings, so scenario
 *  tests exercise real control flow. Every ref is labelled SIM and marked simulated. */
export class SimulatedChain implements ChainAdapter {
  readonly network = "hedera-testnet" as const;
  readonly simulated = true;
  private seq = 0;
  private payments = new Map<string, "locked" | "settled">();
  private finalBatches = new Set<number>();
  private slashed = new Set<number>();

  private ref(): TxRef {
    const n = ++this.seq;
    const txId = `0.0.SIM@${1765_000_000 + n}.000`;
    return { txId, hashscan: `https://hashscan.io/testnet/transaction/${txId}` };
  }

  async lock(p: LockParams): Promise<TxRef & { id: string }> {
    const id = keccak256(toUtf8Bytes(`0xgeez/sim-payment/${++this.seq}`));
    this.payments.set(id, "locked");
    void p;
    return { id, ...this.ref() };
  }

  async releaseDirect(p: DirectParams): Promise<TxRef> {
    this.settle(p.id);
    return this.ref();
  }

  async releaseViaBatch(p: BatchReleaseParams): Promise<TxRef> {
    if (!this.finalBatches.has(p.batchId)) throw new Error("batch not finalized");
    this.settle(p.id);
    return this.ref();
  }

  async proveSubstitution(p: SubstitutionParams): Promise<TxRef> {
    this.settle(p.id);
    return this.ref();
  }

  async proveOvercharge(p: OverchargeParams): Promise<TxRef> {
    this.settle(p.id);
    return this.ref();
  }

  async postBatch(p: PostBatchParams): Promise<TxRef & { batchId: number }> {
    void p;
    const batchId = this.finalBatches.size + this.slashed.size;
    return { batchId, ...this.ref() };
  }

  async finalize(batchId: number): Promise<TxRef> {
    if (this.slashed.has(batchId)) throw new Error("batch slashed");
    this.finalBatches.add(batchId);
    return this.ref();
  }

  async challenge(p: ChallengeParams): Promise<TxRef> {
    this.slashed.add(p.batchId);
    return this.ref();
  }

  async heartbeat(): Promise<TxRef> {
    return this.ref();
  }

  private settle(id: string): void {
    if (this.payments.get(id) !== "locked") throw new Error(`payment ${id} not releasable`);
    this.payments.set(id, "settled");
  }
}
