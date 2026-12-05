import { describe, it, expect } from "vitest";
import { MockTreasuryAdapter } from "../src/defi/types.js";
import { BonzoTreasuryAdapter, type GatewayLike, type ATokenLike, type Tx } from "../src/defi/bonzo.js";
import { decideTreasury, TREASURY_DEFAULTS } from "../src/defi/treasuryPolicy.js";

const tx = (hash: string): Tx => ({ hash, wait: async () => undefined });

describe("MockTreasuryAdapter", () => {
  it("tracks the supplied position and rejects over-withdraw", async () => {
    const a = new MockTreasuryAdapter();
    await a.deposit(1000n);
    await a.deposit(500n);
    expect(await a.supplied()).toBe(1500n);
    await a.withdraw(600n);
    expect(await a.supplied()).toBe(900n);
    await expect(a.withdraw(1000n)).rejects.toThrow(/exceeds/);
  });
});

describe("BonzoTreasuryAdapter", () => {
  it("supplies native HBAR as weibar and withdraws after approving the aToken", async () => {
    const calls: Array<[string, bigint]> = [];
    const gateway: GatewayLike = {
      async depositETH(_p, _o, _r, ov) { calls.push(["deposit", ov.value]); return tx("0xdep"); },
      async withdrawETH(_p, amount) { calls.push(["withdraw", amount]); return tx("0xwd"); },
    };
    const aToken: ATokenLike = {
      async approve(_s, amount) { calls.push(["approve", amount]); return tx("0xap"); },
      async balanceOf() { return 42_000n; },
    };
    const a = new BonzoTreasuryAdapter({ gateway, aToken, lendingPool: "0xpool", gatewayAddress: "0xgw", onBehalfOf: "0xme", explorer: "https://hashscan.io/testnet" });

    const dep = await a.deposit(100n);
    expect(dep.txId).toBe("0xdep");
    expect(calls).toContainEqual(["deposit", 100n * 10_000_000_000n]); // tinybar -> weibar at the relay

    const wd = await a.withdraw(50n);
    expect(wd.txId).toBe("0xwd");
    expect(calls).toContainEqual(["approve", 50n]);
    expect(calls).toContainEqual(["withdraw", 50n]);

    expect(await a.supplied()).toBe(42_000n);
  });
});

describe("decideTreasury", () => {
  it("unwinds the whole position on MIGRATING", () => {
    const d = decideTreasury("MIGRATING", { idleTinybar: 0n, suppliedTinybar: 3_000_000_000n });
    expect(d).toMatchObject({ op: "withdraw", amountTinybar: 3_000_000_000n });
  });

  it("supplies the surplus above the floor in NORMAL", () => {
    const d = decideTreasury("NORMAL", { idleTinybar: 300_000_000n, suppliedTinybar: 0n });
    expect(d).toMatchObject({ op: "deposit", amountTinybar: 200_000_000n }); // idle 3 - floor 1 = 2 HBAR
  });

  it("does nothing when the surplus is below the deposit threshold", () => {
    expect(decideTreasury("NORMAL", { idleTinybar: 120_000_000n, suppliedTinybar: 0n })).toBeNull();
  });

  it("withdraws the shortfall to cover an upcoming payment", () => {
    const d = decideTreasury("NORMAL", { idleTinybar: 10_000_000n, suppliedTinybar: 1_000_000_000n, upcomingPaymentTinybar: 60_000_000n });
    expect(d).toMatchObject({ op: "withdraw", amountTinybar: 50_000_000n, reason: "ensure liquidity before paying" });
  });

  it("flags actions above the per-action cap for PQ approval", () => {
    const d = decideTreasury("MIGRATING", { idleTinybar: 0n, suppliedTinybar: TREASURY_DEFAULTS.perActionCapTinybar + 1n });
    expect(d?.needsApproval).toBe(true);
  });
});
