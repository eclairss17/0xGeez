// Live ChainAdapter: settles the scenarios against the deployed contracts over the Hashio JSON-RPC relay
// and submits the heartbeat to HCS. Used by the runner on a funded account. Values are converted from
// tinybar to weibar (1 HBAR = 1e8 tinybar = 1e18 weibar) for EVM msg.value.
import { Contract, type Log } from "ethers";
import type {
  ChainAdapter, LockParams, DirectParams, BatchReleaseParams, SubstitutionParams, OverchargeParams,
  PostBatchParams, ChallengeParams, TxRef,
} from "../swarm/chain.js";
import type { DaSink } from "./daSink.js";

const TINYBAR_TO_WEIBAR = 10_000_000_000n;

export interface HcsSubmitter { (message: string): Promise<TxRef> }

export class LiveChain implements ChainAdapter {
  readonly network = "hedera-testnet" as const;
  readonly simulated = false;

  constructor(
    private readonly escrow: Contract,
    private readonly pool: Contract,
    private readonly explorer: string,
    private readonly submitHcs?: HcsSubmitter,
    private readonly daSink?: DaSink,
    private readonly escrowAsMerchant?: Contract,
  ) {}

  /** Slashing empties a cheating merchant's bond; re-bond at the minimum before the next lock. */
  private async ensureMerchantBond(merchant: string): Promise<void> {
    if (!this.escrowAsMerchant) return;
    const [bond, min] = await Promise.all([
      this.escrow.getFunction("bondOf")(merchant) as Promise<bigint>,
      this.escrow.getFunction("minBond")() as Promise<bigint>,
    ]);
    if (bond >= min) return;
    const tx = await this.escrowAsMerchant.getFunction("bondMerchant")({ value: (min - bond) * TINYBAR_TO_WEIBAR });
    await tx.wait();
    console.log(`[chain] re-bonded merchant ${merchant}: ${this.explorer}/transaction/${tx.hash}`);
  }

  private ref(hash: string): TxRef {
    return { txId: hash, hashscan: `${this.explorer}/transaction/${hash}` };
  }

  private eventArg(logs: readonly Log[], contract: Contract, name: string, arg: string): unknown {
    for (const log of logs) {
      try {
        const parsed = contract.interface.parseLog({ topics: [...log.topics], data: log.data });
        if (parsed && parsed.name === name) return parsed.args[arg];
      } catch { /* not this contract's event */ }
    }
    throw new Error(`event ${name} not found in receipt`);
  }

  async lock(p: LockParams): Promise<TxRef & { id: string }> {
    await this.ensureMerchantBond(p.merchant);
    const tx = await this.escrow.getFunction("lock")(
      p.merchant, p.requestDigest, p.maxPrice, p.deadline, p.priceSig,
      { value: p.amountTinybar * TINYBAR_TO_WEIBAR },
    );
    const rc = await tx.wait();
    const id = this.eventArg(rc.logs, this.escrow, "Locked", "id") as string;
    return { id, ...this.ref(tx.hash) };
  }

  async releaseDirect(p: DirectParams): Promise<TxRef> {
    const tx = await this.escrow.getFunction("releaseDirect")(p.id, p.leaf, p.sig, p.path);
    await tx.wait();
    return this.ref(tx.hash);
  }

  async releaseViaBatch(p: BatchReleaseParams): Promise<TxRef> {
    const tx = await this.escrow.getFunction("releaseViaBatch")(p.id, p.batchId, p.leaf, p.sigHash, p.inclusion, p.index);
    await tx.wait();
    return this.ref(tx.hash);
  }

  async proveSubstitution(p: SubstitutionParams): Promise<TxRef> {
    const tx = await this.escrow.getFunction("proveSubstitution")(p.id, p.servedDigest, p.merchantSig);
    await tx.wait();
    return this.ref(tx.hash);
  }

  async proveOvercharge(p: OverchargeParams): Promise<TxRef> {
    const tx = await this.escrow.getFunction("proveOvercharge")(p.id, p.charged, p.merchantSig);
    await tx.wait();
    return this.ref(tx.hash);
  }

  async postBatch(p: PostBatchParams): Promise<TxRef & { batchId: number }> {
    const me = await (this.pool.runner as unknown as { getAddress(): Promise<string> }).getAddress();
    const [bond, min] = await Promise.all([
      this.pool.getFunction("bondOf")(me) as Promise<bigint>,
      this.pool.getFunction("minBond")() as Promise<bigint>,
    ]);
    if (bond < min) {
      const b = await this.pool.getFunction("bond")({ value: (min - bond) * TINYBAR_TO_WEIBAR });
      await b.wait();
      console.log(`[chain] bonded aggregator ${me}: ${this.explorer}/transaction/${b.hash}`);
    }
    const tx = await this.pool.getFunction("postBatch")(p.claimsRoot, p.count, p.proofDigest);
    const rc = await tx.wait();
    const batchId = Number(this.eventArg(rc.logs, this.pool, "BatchPosted", "batchId"));
    // Data availability: publish the compact commitment to HCS when a DA topic is configured, else the
    // BatchPosted event above is the on-chain DA record (contract-events fallback).
    await this.daSink?.publish({ batchId, claimsRoot: p.claimsRoot, proofDigest: p.proofDigest, count: p.count }).catch(() => {});
    return { batchId, ...this.ref(tx.hash) };
  }

  async finalize(batchId: number): Promise<TxRef> {
    const tx = await this.pool.getFunction("finalize")(batchId);
    await tx.wait();
    return this.ref(tx.hash);
  }

  async challenge(p: ChallengeParams): Promise<TxRef> {
    const tx = await this.pool.getFunction("challenge")(p.batchId, p.claimIndex, p.claimBytes, p.inclusion, p.signatureBytes);
    await tx.wait();
    return this.ref(tx.hash);
  }

  async heartbeat(spentTinybar: bigint): Promise<TxRef> {
    if (!this.submitHcs) return { txId: null, hashscan: null };
    return this.submitHcs(JSON.stringify({ kind: "heartbeat", ms: Date.now(), spentTinybar: spentTinybar.toString() }));
  }
}
