# Cheating merchant — substitution (I3)

The merchant takes the payment but serves the wrong resource. The agent proves it on-chain with the
merchant's own signed response, is refunded in full, and the merchant's bond is slashed to the agent.
Two real Hedera testnet transactions from the 2026-12-06 UI-click run, decoded from the mirror node.

Accounts: agent/operator `0.0.11726648`, merchant `0.0.11736226`, Escrow `0.0.11736346`, fee `0.0.802`.

## Step 1 — `lock`

- **Time (UTC):** 2026-12-06T02:54:46Z
- **Function:** `Escrow.lock` → `0.0.11736346`
- **HashScan:** https://hashscan.io/testnet/transaction/0xe10d9de4a8d717b4c36128af950caa1d430616379cd3a8a3c7729a4f3ea202d2
- **Gas used:** 176,471 · **Fee:** 0.28235360 HBAR

| Transfer | Account | Amount (HBAR) | Meaning |
|---|---|---:|---|
| out | `0.0.11726648` agent/operator | −1.28235360 | 1 HBAR into escrow + 0.28235360 fee |
| in | `0.0.11736346` Escrow | +1.00000000 | payment locked |
| fee | `0.0.802` fee account | +0.28235360 | Hedera fee |

**Events:** `Locked(id=0xd0e8db…22b0, agent=0x9D3309…FEbE, merchant=0x837b03…4403, amount=100000000, requestDigest=0x735169…88e9)`

## Step 2 — `proveSubstitution`

- **Time (UTC):** 2026-12-06T02:54:51Z
- **Function:** `Escrow.proveSubstitution` → `0.0.11736346`
- **HashScan:** https://hashscan.io/testnet/transaction/0x4593b137759d3e0ba0b07008221c98f2deb27ce0ff268313c07a7e906cc43a51
- **Gas used:** 59,772 · **Fee:** 0.09563520 HBAR

| Transfer | Account | Amount (HBAR) | Meaning |
|---|---|---:|---|
| in | `0.0.11726648` agent/operator | +1.00436480 | 1 HBAR refund + 0.10000000 slashed bond − 0.09563520 fee |
| out | `0.0.11736346` Escrow | −1.10000000 | refund (1) + slashed merchant bond (0.1) paid out |
| fee | `0.0.802` fee account | +0.09563520 | Hedera fee |

**Events:** `MerchantSlashed(merchant=0x837b03…4403, id=0xd0e8db…22b0, amount=10000000)` then `Refunded(id=0xd0e8db…22b0, reasonCode=3)` (reason 3 = substitution, I3)

## Scenario totals

| Metric | Value |
|---|---|
| Agent/operator net | **−0.27798880 HBAR** (fees, net of the 1 HBAR refund + 0.1 slash it got back) |
| Merchant received | **0 HBAR** (cheated; lost its 0.1 HBAR bond) |
| Escrow net | −0.10000000 HBAR (paid out the merchant's pre-held bond) |
| Slashed | **0.10000000 HBAR → agent/operator** (`0.0.11726648`) |
| Fees (to `0.0.802`) | 0.37798880 HBAR |
| Gas used (both txs) | 236,243 |

> The slashed 0.1 HBAR was the merchant's bond, posted to the Escrow in an earlier step and held there;
> that is why the Escrow's net for this scenario is −0.1 while the merchant has no transfer row here.

## In plain language

The agent locked 1 HBAR. The merchant served the wrong thing, so the agent submitted the merchant's own
signed "served" statement, which did not match the request it was paid for. The contract refunded the
agent's 1 HBAR and handed the agent the merchant's 0.1 HBAR bond on top. The merchant earned nothing and
lost its bond; the agent's only real cost was the two fees (0.378 HBAR).

## Cryptography used

- **`lock`:** merchant's **ECDSA** price commitment verified (`ecrecover`); HBAR bound to the request.
- **`proveSubstitution`:** the merchant's own **ECDSA-signed served-digest** is verified on-chain; it
  differs from the bound request digest (invariant **I3**), so the contract refunds and slashes. This is a
  classical-signature fraud proof — no post-quantum signature is on the refund path. (The post-quantum
  WOTS+/XMSS signature is what authorizes an *honest* release; see [honest.md](./honest.md).)
