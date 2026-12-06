# Cheating merchant — overcharge (I2)

The merchant charges more than the price it committed to. The agent proves it on-chain with the
merchant's own signed charge, is refunded, and the merchant's bond is slashed. Three real Hedera testnet
transactions from the 2026-12-06 UI-click run, decoded from the mirror node. This scenario ran after the
substitution one, which had slashed the merchant's bond — so it opens by re-bonding the merchant.

Accounts: agent/operator `0.0.11726648`, merchant `0.0.11736226`, Escrow `0.0.11736346`, fee `0.0.802`.

## Step 1 — `bondMerchant` (re-bond)

- **Time (UTC):** 2026-12-06T02:55:46Z
- **Function:** `Escrow.bondMerchant` → `0.0.11736346` (sent by the merchant account)
- **HashScan:** https://hashscan.io/testnet/transaction/0x2d673caa385c2092142d7e7229604ffd3f1343b1609d759b7f50ce2b78ae6b02
- **Gas used:** 67,218 · **Fee:** 0.10754880 HBAR

| Transfer | Account | Amount (HBAR) | Meaning |
|---|---|---:|---|
| out | `0.0.11736226` merchant | −0.20754880 | 0.10000000 bond + 0.10754880 fee |
| in | `0.0.11736346` Escrow | +0.10000000 | merchant bond held by the contract |
| fee | `0.0.802` fee account | +0.10754880 | Hedera fee |

**Events:** `MerchantBonded(merchant=0x837b03…4403, amount=10000000)`

## Step 2 — `lock`

- **Time (UTC):** 2026-12-06T02:55:51Z
- **Function:** `Escrow.lock` → `0.0.11736346`
- **HashScan:** https://hashscan.io/testnet/transaction/0x3ffaefd8e96f554287e3136b71c65eb4595f1e04af4ec2dfd3b7e9c241224723
- **Gas used:** 176,497 · **Fee:** 0.28239520 HBAR

| Transfer | Account | Amount (HBAR) | Meaning |
|---|---|---:|---|
| out | `0.0.11726648` agent/operator | −1.28239520 | 1 HBAR into escrow + 0.28239520 fee |
| in | `0.0.11736346` Escrow | +1.00000000 | payment locked |
| fee | `0.0.802` fee account | +0.28239520 | Hedera fee |

**Events:** `Locked(id=0xf044f3…0dd6, agent=0x9D3309…FEbE, merchant=0x837b03…4403, amount=100000000, requestDigest=0x9ac2be…f09e)`

## Step 3 — `proveOvercharge`

- **Time (UTC):** 2026-12-06T02:55:56Z
- **Function:** `Escrow.proveOvercharge` → `0.0.11736346`
- **HashScan:** https://hashscan.io/testnet/transaction/0xd4c9b4c908de687fd3d157ac383da5105a65ce6df552921dee93f997aee49b7b
- **Gas used:** 59,587 · **Fee:** 0.09533920 HBAR

| Transfer | Account | Amount (HBAR) | Meaning |
|---|---|---:|---|
| in | `0.0.11726648` agent/operator | +1.00466080 | 1 HBAR refund + 0.10000000 slashed bond − 0.09533920 fee |
| out | `0.0.11736346` Escrow | −1.10000000 | refund (1) + slashed bond (0.1) paid out |
| fee | `0.0.802` fee account | +0.09533920 | Hedera fee |

**Events:** `MerchantSlashed(merchant=0x837b03…4403, id=0xf044f3…0dd6, amount=10000000)` then `Refunded(id=0xf044f3…0dd6, reasonCode=2)` (reason 2 = overcharge, I2)

## Scenario totals

| Metric | Value |
|---|---|
| Agent/operator net | **−0.27773440 HBAR** (fees, net of the 1 HBAR refund + 0.1 slash it got back) |
| Merchant net | **−0.20754880 HBAR** (re-bonded 0.1 + fee, bond then slashed) |
| Escrow net | 0.00000000 HBAR (0.1 bond in, 1 payment in, 1.1 out) |
| Slashed | **0.10000000 HBAR → agent/operator** (`0.0.11726648`) |
| Fees (to `0.0.802`) | 0.48528320 HBAR (merchant paid 0.10754880, agent paid 0.37773440) |
| Gas used (three txs) | 303,302 |

## In plain language

The merchant re-posted its 0.1 HBAR bond, the agent locked 1 HBAR, and then the merchant tried to charge
more than the price it had signed. The agent submitted the merchant's own signed charge; because it
exceeded the committed price, the contract refunded the agent's 1 HBAR and gave it the merchant's 0.1 HBAR
bond. The merchant is down its bond and its fees and earned nothing.

## Cryptography used

- **`bondMerchant`:** no signature; posts an HBAR bond.
- **`lock`:** merchant's **ECDSA** price commitment verified (`ecrecover`); HBAR bound to the request.
- **`proveOvercharge`:** the merchant's own **ECDSA-signed charge** is verified on-chain; it exceeds the
  committed `maxPrice` (invariant **I2**), so the contract refunds and slashes. Classical-signature fraud
  proof — no post-quantum signature on the refund path.
