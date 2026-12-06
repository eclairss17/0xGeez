# 0xGeez — on-chain results

Decoded, verified records of a real **Hedera testnet** run of 0xGeez, clicked through the dashboard on
**2026-12-06**. Every number here is read back from the Hedera mirror node
(`https://testnet.mirrornode.hedera.com`) and linked to HashScan — nothing is modelled. Amounts are in
HBAR (1 HBAR = 100,000,000 tinybar).

Machine-readable form of everything below: [`ledger.json`](./ledger.json) (consumed by the
`/how-it-works` page).

## Scenarios

| Scenario | What it shows | Headline | Transactions |
|---|---|---|---|
| [Honest payment](./honest.md) | pay → deliver → release | merchant receives **1 HBAR**; agent pays only fees | 2 |
| [Substitution (I3)](./substitute.md) | merchant serves the wrong thing | agent refunded **1 HBAR** + merchant bond **0.1 HBAR** slashed to agent | 2 |
| [Overcharge (I2)](./overcharge.md) | merchant charges above its commitment | agent refunded **1 HBAR** + **0.1 HBAR** bond slashed to agent | 3 |
| [Aggregator fraud](./aggregator-fraud.md) | invalid claim in a posted batch | one signature slashes the aggregator's **0.1 HBAR** bond | 3 |
| [CIRG downgrade](./cirg-downgrade.md) | crypto-risk guardian | real CIRG statement → **no migration**; SIMULATED downgrade → migrate | off-chain |
| [Treasury rebalance](./treasury.md) | Bonzo treasury move | Bonzo deposit reverted → **SIMULATED** (no HBAR sent) | off-chain |

## Accounts

| Account | Role | EVM alias / address |
|---|---|---|
| `0.0.11726648` | agent / operator | `0x9D3309a88ACf0885F409B2eA1653a64081EaFEbE` |
| `0.0.11736226` | merchant | `0x837b03850dFeb3ded1A546346A24206DC04c4403` |
| `0.0.11736346` | Escrow contract | `0xE480285CC3C91336F9001e948F6032216E0b4809` |
| `0.0.11736345` | AggregationPool contract | `0x24d2820057d32b5d9c144cceE0772221600F6F48` |
| `0.0.802` | Hedera fee-collection account | — |

Other deployed contracts: WotsVerifier `0x24eC004563dCb4b613DF364b099C786b302706c4`, AgentRegistry
`0xd224dfaF2ef8d29d83b18Ecd4F816b16883b8C63`. Payment amount this run: **1 HBAR**; merchant/aggregator
minimum bond: **0.1 HBAR** (10,000,000 tinybar).

## Reading these records

- **Fees** are the Hedera transaction fee, charged to the sending account and collected by `0.0.802`.
- **Bonds persist across scenarios.** The merchant bonds once; the substitution scenario slashes that
  bond, which is why the overcharge scenario begins by **re-bonding** the merchant. Running order was
  honest (02:53) → substitute (02:54) → overcharge (02:55) → aggregator fraud (02:57).
- **Aggregator fraud, honest caveat:** the aggregator and the challenger are the **same operator account**
  in this run, so the slashed bond returned to the same wallet. The mechanism is unchanged; only the two
  roles happen to be one account here.
- **Off-chain scenarios** (CIRG, treasury) produce no transactions; their records are the guardian's
  decisions, with SIMULATED inputs/amounts labelled as such.

## Cryptography across the run

On-chain authorization and fraud checks use **keccak WOTS+/XMSS one-time signatures** (post-quantum,
hash-based; the leaf is burned on use) and merchants' **ECDSA** commitments (`ecrecover`). Off-chain, each
payment is dual-endorsed and the leanXMSS half is aggregated by the **leanVM transparent recursive STARK**
watcher (no trusted setup). Full detail: [../CRYPTO.md](../CRYPTO.md), [../DESIGN.md](../DESIGN.md).
