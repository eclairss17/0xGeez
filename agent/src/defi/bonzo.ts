// Bonzo Finance (Aave v2 fork) treasury adapter for Hedera testnet. Idle HBAR is supplied as native
// value through the WETHGateway (depositETH -> aWHBAR); withdrawing burns aWHBAR back to HBAR
// (withdrawETH, after approving the gateway to move the aToken). Addresses come from
// deployments/testnet.json `defi`. msg.value at the relay is weibar (tinybar * 1e10); aToken amounts
// are the underlying's 8-decimal tinybar, so the withdraw amount is tinybar directly.
import type { TreasuryAdapter } from "./types.js";
import type { TxRef } from "../swarm/chain.js";

const TINYBAR_TO_WEIBAR = 10_000_000_000n;

export const WETH_GATEWAY_ABI = [
  "function depositETH(address lendingPool, address onBehalfOf, uint16 referralCode) payable",
  "function withdrawETH(address lendingPool, uint256 amount, address to)",
];
export const ATOKEN_ABI = [
  "function approve(address spender, uint256 amount) returns (bool)",
  "function balanceOf(address owner) view returns (uint256)",
];

export interface Tx { hash: string; wait(): Promise<unknown> }
export interface GatewayLike {
  depositETH(lendingPool: string, onBehalfOf: string, referralCode: number, overrides: { value: bigint }): Promise<Tx>;
  withdrawETH(lendingPool: string, amount: bigint, to: string): Promise<Tx>;
}
export interface ATokenLike {
  approve(spender: string, amount: bigint): Promise<Tx>;
  balanceOf(owner: string): Promise<bigint>;
}

export interface BonzoConfig {
  gateway: GatewayLike;
  aToken: ATokenLike;
  lendingPool: string;
  gatewayAddress: string;
  onBehalfOf: string;
  explorer: string;
}

export class BonzoTreasuryAdapter implements TreasuryAdapter {
  readonly protocol = "bonzo";
  readonly asset = "HBAR";

  constructor(private readonly c: BonzoConfig) {}

  private ref(hash: string): TxRef {
    return { txId: hash, hashscan: `${this.c.explorer}/transaction/${hash}` };
  }

  async deposit(amountTinybar: bigint): Promise<TxRef> {
    const tx = await this.c.gateway.depositETH(this.c.lendingPool, this.c.onBehalfOf, 0, { value: amountTinybar * TINYBAR_TO_WEIBAR });
    await tx.wait();
    return this.ref(tx.hash);
  }

  async withdraw(amountTinybar: bigint): Promise<TxRef> {
    const approve = await this.c.aToken.approve(this.c.gatewayAddress, amountTinybar);
    await approve.wait();
    const tx = await this.c.gateway.withdrawETH(this.c.lendingPool, amountTinybar, this.c.onBehalfOf);
    await tx.wait();
    return this.ref(tx.hash);
  }

  async supplied(): Promise<bigint> {
    return this.c.aToken.balanceOf(this.c.onBehalfOf);
  }
}
