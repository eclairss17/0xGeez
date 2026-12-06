# Treasury rebalance (Bonzo)

This scenario is **off-chain for its DeFi legs**: the guardian decides a treasury move keyed to its
state, but the Bonzo deposit did not execute on testnet. Decisions below are from the recorded run
(`dashboard/data/replay.json`).

> **Plainly: nothing was sent to Bonzo.** The Bonzo `depositETH` call **reverted at `estimateGas`
> (`require(false)`)**, so the treasury adapter fell back to its **mock** path. Every HBAR amount in this
> scenario is **SIMULATED**; no HBAR moved on-chain.

## Guardian + treasury decisions

| t (ms) | State | Kind | Label | Decision |
|---|---|---|---|---|
| 19100 | NORMAL | guardian (R1:direct) | real | Idle balance above the floor: supply to Bonzo. |
| 19500 | NORMAL | treasury `deposit` | **SIMULATED** | Supplied 200,000,000 tinybar (2 HBAR) to the **mock** adapter (Bonzo `depositETH` reverted at `estimateGas`). |
| 19900 | MIGRATING | guardian (R2:migrate) | trigger SIMULATED | A simulated downgrade: unwind treasury exposure. |
| 20300 | MIGRATING | treasury (approval) | **SIMULATED** | Above-cap withdraw: **PQ-endorsed (WOTS) approval recorded on HCS**, leaf 2, digest `0xd1abb2…84f8`. |
| 20700 | MIGRATING | treasury `withdraw` | **SIMULATED** | Unwound 600,000,000 tinybar (6 HBAR) from the **mock** adapter. |

## In plain language

The guardian treats idle escrow funds as something to manage: in normal operation it proposes supplying
them to Bonzo for yield, and when a (simulated) downgrade tells it to de-risk, it unwinds that position.
A withdrawal above the configured cap is gated behind a post-quantum (WOTS+) one-time approval recorded
on HCS before it can proceed. In this run the Bonzo deposit reverted during gas estimation, so the mock
adapter stood in and **no funds were moved** — the amounts are illustrative and labelled SIMULATED.

## Cryptography / decision logic

The treasury decision is the pure `decideTreasury` policy keyed to the guardian's state (supply on
NORMAL, unwind on MIGRATING); it is not emitted by the model-checked `step()` transition. An above-cap
withdrawal requires a **WOTS+ one-time approval** (the same hash-based signature family used on-chain)
recorded on HCS as a guardrail. Live execution is a real Bonzo (WETHGateway) adapter, which reverted
here; see [../DESIGN.md §7](../DESIGN.md#7-the-guardian) and [../SECURITY.md](../SECURITY.md).
