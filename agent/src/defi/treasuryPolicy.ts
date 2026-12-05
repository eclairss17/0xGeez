// Treasury policy — the DeFi half of the guardian. Decides one treasury action from the guardian state
// and balances, deterministically (same spirit as the guardian: replayable, no freeform reasoning):
//   MIGRATING                     -> withdraw the whole position (unwind exposure)
//   idle < an upcoming payment    -> withdraw the shortfall (ensure liquidity before paying)
//   NORMAL and idle above floor+threshold -> deposit the surplus (earn yield on idle)
// An action above the per-action cap is flagged needsApproval: the executor must attach a PQ-endorsed
// (WOTS) approval recorded on HCS before it runs.
import type { GuardianState } from "../guardian/types.js";

export interface TreasuryConfig {
  floorTinybar: bigint;            // always keep this much liquid
  depositThresholdTinybar: bigint; // only supply when the surplus is at least this large
  perActionCapTinybar: bigint;     // actions above this need a PQ-endorsed approval
}

export const TREASURY_DEFAULTS: TreasuryConfig = {
  floorTinybar: 100_000_000n,       // 1 HBAR kept liquid
  depositThresholdTinybar: 50_000_000n, // 0.5 HBAR
  perActionCapTinybar: 500_000_000n,    // 5 HBAR
};

export interface TreasuryObservation {
  idleTinybar: bigint;
  suppliedTinybar: bigint;
  upcomingPaymentTinybar?: bigint;
}

export interface TreasuryAction {
  op: "deposit" | "withdraw";
  amountTinybar: bigint;
  reason: string;
  needsApproval: boolean;
}

export function decideTreasury(state: GuardianState, obs: TreasuryObservation, cfg: TreasuryConfig = TREASURY_DEFAULTS): TreasuryAction | null {
  const flag = (a: Omit<TreasuryAction, "needsApproval">): TreasuryAction => ({ ...a, needsApproval: a.amountTinybar > cfg.perActionCapTinybar });

  if (state === "MIGRATING" && obs.suppliedTinybar > 0n) {
    return flag({ op: "withdraw", amountTinybar: obs.suppliedTinybar, reason: "unwind exposure on scheme migration" });
  }

  const upcoming = obs.upcomingPaymentTinybar ?? 0n;
  if (upcoming > obs.idleTinybar && obs.suppliedTinybar > 0n) {
    const shortfall = upcoming - obs.idleTinybar;
    const amount = shortfall < obs.suppliedTinybar ? shortfall : obs.suppliedTinybar;
    return flag({ op: "withdraw", amountTinybar: amount, reason: "ensure liquidity before paying" });
  }

  if (state === "NORMAL") {
    const surplus = obs.idleTinybar - cfg.floorTinybar;
    if (surplus >= cfg.depositThresholdTinybar) {
      return flag({ op: "deposit", amountTinybar: surplus, reason: "supply idle balance to earn yield" });
    }
  }
  return null;
}
