// Treasury adapter: the DeFi position the guardian manages. The agent supplies idle HBAR to earn yield
// in NORMAL, withdraws to pay or to unwind exposure in MIGRATING. Protocol-agnostic so the chosen
// lending market (Bonzo on Hedera testnet) sits behind one interface and tests run against a mock.
import type { TxRef } from "../swarm/chain.js";

export interface TreasuryAdapter {
  readonly protocol: string;
  readonly asset: string; // the supplied asset symbol, e.g. "HBAR"
  /** Supply `amountTinybar` of the asset to the market. */
  deposit(amountTinybar: bigint): Promise<TxRef>;
  /** Withdraw `amountTinybar` of the supplied position back to the agent. */
  withdraw(amountTinybar: bigint): Promise<TxRef>;
  /** Current supplied position, in tinybar. */
  supplied(): Promise<bigint>;
}

/** In-memory adapter for tests and SimulatedChain runs. Tracks the supplied position; rejects an
 *  over-withdraw exactly as the lending market would. */
export class MockTreasuryAdapter implements TreasuryAdapter {
  readonly protocol = "mock";
  readonly asset = "HBAR";
  private position = 0n;
  private seq = 0;

  constructor(initialSupplied = 0n) {
    this.position = initialSupplied;
  }

  private ref(): TxRef {
    const txId = `0.0.SIM@${1765_000_000 + ++this.seq}.000`;
    return { txId, hashscan: `https://hashscan.io/testnet/transaction/${txId}` };
  }

  async deposit(amountTinybar: bigint): Promise<TxRef> {
    if (amountTinybar <= 0n) throw new Error("deposit amount must be positive");
    this.position += amountTinybar;
    return this.ref();
  }

  async withdraw(amountTinybar: bigint): Promise<TxRef> {
    if (amountTinybar <= 0n) throw new Error("withdraw amount must be positive");
    if (amountTinybar > this.position) throw new Error("withdraw exceeds supplied position");
    this.position -= amountTinybar;
    return this.ref();
  }

  async supplied(): Promise<bigint> {
    return this.position;
  }
}
