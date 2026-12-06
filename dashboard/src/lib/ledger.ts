import type { ScenarioName } from "./datasource";

// Ledger of the latest real testnet run, per scenario, for the /how-it-works page.
// Produced by the docs agent (thread 74) at docs/results/ledger.json → copied to /results/ledger.json
// at build. On-chain scenarios carry `steps[]` + `totals`; off-chain/simulated ones carry `note`
// + `decisions[]`. Shape mirrors the committed file; EXAMPLE_LEDGER is a fallback if the fetch fails.

export interface LedgerStep {
  step: string;
  function?: string;
  contract?: string;
  result?: string;
  valueTinybar?: number;
  gasUsed?: number;
  feeHbar?: string;
  hashscanUrl?: string;
  cryptoNote?: string;
  simulated?: boolean;
}

export interface LedgerDecision {
  summary: string;
  simulated?: boolean;
  op?: string;
  amountTinybar?: string;
}

export interface LedgerTotals {
  fees_hbar?: string;
  gas_used_total?: number;
  slashed_hbar?: string;
  slashed_to?: string | null;
}

export interface LedgerScenario {
  on_chain?: boolean;
  note?: string;
  cryptoNote?: string;
  steps?: LedgerStep[];
  decisions?: LedgerDecision[];
  totals?: LedgerTotals;
}

export interface Ledger {
  generatedAtIso?: string;
  network?: string;
  explorer?: string;
  scenarios: Partial<Record<ScenarioName, LedgerScenario>>;
}

const scan = (tx: string) => `https://hashscan.io/testnet/transaction/${tx}`;

export const EXAMPLE_LEDGER: Ledger = {
  generatedAtIso: "2026-12-06T02:53:00Z",
  network: "hedera-testnet",
  scenarios: {
    honest: {
      on_chain: true,
      steps: [
        { step: "lock", function: "lock", contract: "escrow", result: "SUCCESS", valueTinybar: 100000000, gasUsed: 176485, feeHbar: "0.28237600", hashscanUrl: scan("0x916bbc1d"), cryptoNote: "Merchant ECDSA price commitment verified on-chain (ecrecover); HBAR bound to requestDigest." },
        { step: "release", function: "releaseDirect", contract: "escrow", result: "SUCCESS", valueTinybar: 0, gasUsed: 177344, feeHbar: "0.28375040", hashscanUrl: scan("0xc8faf594"), cryptoNote: "Agent WOTS+/XMSS one-time signature verified on-chain (verifyAndConsume), leaf burned; leanXMSS-endorsed and leanVM-aggregated off-chain on the pooled path." },
      ],
      totals: { fees_hbar: "0.56612640", gas_used_total: 353829, slashed_hbar: "0.00000000", slashed_to: null },
    },
    substitute: {
      on_chain: true,
      steps: [
        { step: "lock", function: "lock", contract: "escrow", result: "SUCCESS", valueTinybar: 80000000, gasUsed: 176485, hashscanUrl: scan("0xlock2") },
        { step: "proveSubstitution", function: "proveSubstitution", contract: "escrow", result: "SUCCESS", gasUsed: 59758, hashscanUrl: scan("0xsub1"), cryptoNote: "Served digest ≠ bound requestDigest; merchant ECDSA signature recovered on-chain, bond slashed." },
      ],
      totals: { fees_hbar: "0.37798880", gas_used_total: 236243, slashed_hbar: "0.10000000", slashed_to: "agent/operator" },
    },
    treasury_rebalance: {
      on_chain: false,
      note: "The Bonzo depositETH reverted at estimateGas (require(false)); the adapter used the MOCK path and NO HBAR was sent. Amounts are SIMULATED.",
      decisions: [
        { summary: "Idle balance above floor: supply to Bonzo.", simulated: false },
        { summary: "SIMULATED: supply 2 HBAR to Bonzo.", op: "deposit", amountTinybar: "200000000", simulated: true },
      ],
    },
  },
};

export async function loadLedger(): Promise<Ledger> {
  try {
    const res = await fetch("/results/ledger.json", { cache: "no-store" });
    if (res.ok) {
      const j = (await res.json()) as Ledger;
      if (j && j.scenarios) return j;
    }
  } catch {
    /* fall through */
  }
  return EXAMPLE_LEDGER;
}
