# Lying aggregator — fraud challenge

An aggregator bonds and posts a batch whose claim #1 carries an invalid signature. A challenger submits
that one signature to the on-chain verifier; it fails, and the aggregator's bond is slashed to the
challenger. Three real Hedera testnet transactions from the 2026-12-06 UI-click run, decoded from the
mirror node.

> **Honest caveat about this run.** The aggregator and the challenger are the **same operator account**
> (`0.0.11726648`) here, so the slashed bond went back to the same account it came from. The mechanism —
> post a root, challenge one claim, slash on an invalid signature — is exactly what runs; only the two
> roles happen to be one wallet in this demo.

Accounts: aggregator/challenger/operator `0.0.11726648`, AggregationPool `0.0.11736345`, fee `0.0.802`.

## Step 1 — `bond`

- **Time (UTC):** 2026-12-06T02:57:18Z
- **Function:** `AggregationPool.bond` → `0.0.11736345`
- **HashScan:** https://hashscan.io/testnet/transaction/0xec937a416fb5dcf7fb2b5024b95ba9c44f21f3252d25af120f5290a127f15ad8
- **Gas used:** 65,675 · **Fee:** 0.10508000 HBAR

| Transfer | Account | Amount (HBAR) | Meaning |
|---|---|---:|---|
| out | `0.0.11726648` operator | −0.20508000 | 0.10000000 bond + 0.10508000 fee |
| in | `0.0.11736345` Pool | +0.10000000 | aggregator bond held by the pool |
| fee | `0.0.802` fee account | +0.10508000 | Hedera fee |

**Events:** none.

## Step 2 — `postBatch`

- **Time (UTC):** 2026-12-06T02:57:25Z
- **Function:** `AggregationPool.postBatch` → `0.0.11736345`
- **HashScan:** https://hashscan.io/testnet/transaction/0xc9d2ae8fbbe060514a6c36d3a5d36c837ed2998685f5a69ca6b4ed3714ad163f
- **Gas used:** 99,471 · **Fee:** 0.15915360 HBAR

| Transfer | Account | Amount (HBAR) | Meaning |
|---|---|---:|---|
| out | `0.0.11726648` operator | −0.15915360 | network fee only |
| fee | `0.0.802` fee account | +0.15915360 | Hedera fee |

**Events:** `BatchPosted(batchId=2, aggregator=0x9D3309…FEbE, claimsRoot=0x06f15f…1367, count=2, proofDigest=0x0085a9…54bf)`

## Step 3 — `challenge`

- **Time (UTC):** 2026-12-06T02:57:34Z
- **Function:** `AggregationPool.challenge` → `0.0.11736345`
- **HashScan:** https://hashscan.io/testnet/transaction/0x7a456e586a4eb79a18eb990caa075f41a041af1526a9f07a116b623bc687c017
- **Gas used:** 186,876 · **Fee:** 0.29900160 HBAR

| Transfer | Account | Amount (HBAR) | Meaning |
|---|---|---:|---|
| in | `0.0.11726648` challenger | −0.19900160 | +0.10000000 slashed bond − 0.29900160 fee |
| out | `0.0.11736345` Pool | −0.10000000 | aggregator bond slashed out to the challenger |
| fee | `0.0.802` fee account | +0.29900160 | Hedera fee |

**Events:** `BatchChallenged(batchId=2, challenger=0x9D3309…FEbE, claimIndex=1)` (claim #1 is the invalid one)

## Scenario totals

| Metric | Value |
|---|---|
| Operator net | **−0.56323520 HBAR** — exactly the fees; the 0.1 bond went out and came back (same account) |
| Pool net | 0.00000000 HBAR (0.1 bond in, 0.1 slashed out) |
| Slashed | **0.10000000 HBAR → challenger = aggregator = operator** (`0.0.11726648`, same account this run) |
| Fees (to `0.0.802`) | 0.56323520 HBAR |
| Gas used (three txs) | 352,022 |

## In plain language

The aggregator bonded 0.1 HBAR and posted a 2-claim batch where claim #1 held a bad signature. The
challenger pointed at claim #1 and handed the contract that exact committed signature; the on-chain
verifier rejected it, so the pool slashed the aggregator's bond to the challenger. Because both roles were
the same wallet here, the 0.1 HBAR simply returned to it; the only real cost was the three fees.

## Cryptography used

- **`bond`:** no signature; posts an HBAR bond.
- **`postBatch`:** posts a 32-byte claims root over the agents' WOTS+ endorsements plus a
  data-availability `proofDigest` (a keccak commitment over the committed signatures — **not** a leanVM
  proof on this challenge path). Optimistic: nothing is verified at post time.
- **`challenge`:** the contract **re-verifies claim #1's committed WOTS+/XMSS signature on-chain**
  (non-consuming `verify`). It is invalid, so the bond is slashed. The keccak hash-based verification is
  the fraud check — one signature settles the dispute.
