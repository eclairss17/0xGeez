# Honest payment

An agent pays a merchant 1 HBAR for a service; the merchant delivers, and the agent releases the escrow
with its one-time post-quantum signature. Two real Hedera testnet transactions from the 2026-12-06
UI-click run. Every number below is decoded from the mirror node
(`https://testnet.mirrornode.hedera.com`); amounts in HBAR (1 HBAR = 100,000,000 tinybar).

Accounts: agent/operator `0.0.11726648`, merchant `0.0.11736226`, Escrow `0.0.11736346`, Hedera fee
account `0.0.802`.

## Step 1 — `lock` (escrow the payment)

- **Time (UTC):** 2026-12-06T02:53:16Z
- **Function:** `Escrow.lock` → contract `0.0.11736346`
- **HashScan:** https://hashscan.io/testnet/transaction/0x916bbc1dbb32f10e786ce36c1badc19d3d09d1a166b8c9aecb7f231f6cd9a3a3
- **Gas used:** 176,485 · **Fee:** 0.28237600 HBAR

| Transfer | Account | Amount (HBAR) | Meaning |
|---|---|---:|---|
| out | `0.0.11726648` agent/operator | −1.28237600 | 1 HBAR payment into escrow + 0.28237600 network fee |
| in | `0.0.11736346` Escrow | +1.00000000 | payment locked, bound to the request |
| fee | `0.0.802` fee account | +0.28237600 | Hedera transaction fee |

**Events (Logs):** `Locked(id=0x3ac1f3fa…24cdba, agent=0x9D3309…FEbE, merchant=0x837b03…4403, amount=100000000, requestDigest=0x9a2395…e325)`

## Step 2 — `releaseDirect` (deliver and release)

- **Time (UTC):** 2026-12-06T02:53:23Z
- **Function:** `Escrow.releaseDirect` → contract `0.0.11736346`
- **HashScan:** https://hashscan.io/testnet/transaction/0xc8faf59459ec0b9e592b1d69f72fa7512cab7a6685ceabe196bdeedc69f19929
- **Gas used:** 177,344 · **Fee:** 0.28375040 HBAR

| Transfer | Account | Amount (HBAR) | Meaning |
|---|---|---:|---|
| out | `0.0.11726648` agent/operator | −0.28375040 | network fee only (no new HBAR spent on the payment) |
| in | `0.0.11736226` merchant | +1.00000000 | escrowed payment released to the merchant |
| out | `0.0.11736346` Escrow | −1.00000000 | escrow pays out the locked amount |
| fee | `0.0.802` fee account | +0.28375040 | Hedera transaction fee |

**Events (Logs):** `Consumed(leaf=18, message=0x3ac1f3fa…24cdba)` then `Released(id=0x3ac1f3fa…24cdba, amount=100000000)`

## Scenario totals

| Metric | Value |
|---|---|
| Agent/operator net | **−1.56612640 HBAR** (1 HBAR to merchant + 0.56612640 fees) |
| Merchant received | **+1.00000000 HBAR** |
| Escrow net | 0.00000000 HBAR (in then out) |
| Slashed | none |
| Fees (to `0.0.802`) | 0.56612640 HBAR |
| Gas used (both txs) | 353,829 |

## In plain language

The agent put 1 HBAR into the escrow contract, bound to the exact request. The merchant delivered, so
the agent released the payment and the merchant received the full 1 HBAR. The agent's only extra cost was
the two network fees (0.566 HBAR total); the escrow held nothing at the end.

## Cryptography used

- **`lock`:** the merchant's **ECDSA** price commitment is verified on-chain (`ecrecover`, EIP-2 low-`s`),
  and the HBAR is bound to the request digest. No post-quantum signature is needed to lock.
- **`releaseDirect`:** the agent's **WOTS+/XMSS one-time signature is verified on-chain** and its leaf is
  burned in the used-leaf bitmap (the `Consumed(leaf=18, …)` event) — the hash-based, keccak256
  post-quantum authorization. Under dual endorsement the same payment digest is also leanXMSS-endorsed and
  aggregated off-chain by the **leanVM transparent STARK** watcher on the pooled path; a direct release
  like this one settles with the on-chain WOTS+ signature and does not post a batch. See
  [../CRYPTO.md](../CRYPTO.md) and [../DESIGN.md](../DESIGN.md).
