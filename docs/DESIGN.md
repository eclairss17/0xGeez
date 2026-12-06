# Design

How 0xGeez is put together and why each structural choice is the one it is. Cryptographic parameters are
in [CRYPTO.md](./CRYPTO.md); the threat model is in [SECURITY.md](./SECURITY.md); measured numbers are in
[BENCHMARKS.md](./BENCHMARKS.md). This document is about the architecture and the reasoning.

## Contents

- [1. Four layers](#1-four-layers)
- [2. Why the escrow contract holds the funds](#2-why-the-escrow-contract-holds-the-funds)
- [3. Why leanVM proofs are not verified on Hedera](#3-why-leanvm-proofs-are-not-verified-on-hedera)
- [4. The two-tier design](#4-the-two-tier-design)
- [5. The optimistic aggregation pool](#5-the-optimistic-aggregation-pool)
- [6. Request-bound escrow](#6-request-bound-escrow)
- [7. The guardian](#7-the-guardian)
- [8. Evidence grading](#8-evidence-grading)
- [9. Crash-safe keystore](#9-crash-safe-keystore)
- [10. When to batch](#10-when-to-batch)

---

## 1. Four layers

| Layer | Where | Responsibility |
|---|---|---|
| **Contracts** | `contracts/src/` (Solidity, Foundry) | On-chain WOTS+/XMSS verifier, request-bound escrow, optimistic aggregation pool |
| **Agent** | `agent/src/` (TypeScript) | Signer, crash-safe keystore, aggregator, guardian, evidence feeds, Hedera adapter, runner |
| **Spec** | `spec/` (TLA+) | Model of the guardian, model-checked by TLC |
| **Dashboard** | `dashboard/` (React/Vite) | Live view of agents, gas, decisions, and in-browser verification |

The split is deliberate: the contracts enforce, the agent decides, the spec proves the decision logic is
sound, and the dashboard lets anyone check the result against the chain.

---

## 2. Why the escrow contract holds the funds

On Hedera, an account's ID is separate from its key, and the key can be a smart contract. The first
design had an agent *account* whose key was the vault contract, so funds would never leave the agent's
own account ID. That does not work under Hedera's v2 smart-contract security model: **a contract can move
only its own balance.** A contract that is named as an account's key still cannot debit that account's
HBAR; it can only transfer funds the contract itself holds.

So the design is the straightforward one: the **escrow contract holds the funds**. An agent `lock`s HBAR
into the escrow, and release or refund moves the contract's own balance to the merchant or back to the
agent (`contracts/src/Escrow.sol`, `_pay`). This removes any dependence on contract-key debiting
semantics, which is the single assumption the original idea rested on. The hash-based authorization that
the contract-key design was meant to provide instead lives *inside* the escrow: a release requires the
agent's WOTS+ endorsement, verified on-chain (§6).

---

## 3. Why leanVM proofs are not verified on Hedera

leanVM aggregation ([CRYPTO.md §9](./CRYPTO.md#9-leanxmss--leansphincs-and-leanvm-aggregation)) is
attractive — one proof stands in for many signatures — but the proof cannot be checked on Hedera:

- **Size.** A leanVM aggregate proof is roughly 163–197 KB (measured, near-constant across batch size;
  see [BENCHMARKS.md](./BENCHMARKS.md)), larger than a Hedera transaction can carry.
- **Hash and field.** leanXMSS/leanSPHINCS hash with Poseidon over the KoalaBear field, chosen to be
  cheap *inside* a STARK. Recomputing even a single such signature in the EVM is expensive, so a fraud
  proof cannot re-verify one leanXMSS signature on-chain either.
- **No verifier.** Hedera has no STARK verifier precompile, and a Solidity STARK verifier for leanVM does
  not exist today.

The conclusion drives the whole architecture: **the scheme enforced on-chain must be one the EVM can
verify cheaply.** That is the keccak WOTS+/XMSS of [CRYPTO.md](./CRYPTO.md), and it is why there are two
tiers.

---

## 4. The two-tier design

**Tier 1 — on-chain enforcement (keccak WOTS+/XMSS).** Every payment is authorized by a keccak WOTS+
endorsement the Hedera EVM verifies directly (`contracts/src/WotsVerifier.sol`). This tier carries the
escrow, the optimistic pool, and all fraud proofs. It is what actually moves money on Hedera.

**Tier 2 — aggregation of the same payments (leanXMSS + leanVM watcher).** Under **dual endorsement**,
each payment is *also* signed over the same payment digest `e` with **leanXMSS**. The digest `e` binds the
endorse tag, chain id, escrow, payment id, request digest, amount and a nonce, byte-identically in
`contracts/src/EndorseLib.sol` and `agent/src/crypto/endorse.ts`, so the leanVM aggregate covers the
actual payment rather than an opaque id. `agent/src/crypto/dualSigner.ts` reserves both leaf counters
durably, then signs `e` with keccak WOTS+ and leanXMSS; `agent/src/watcher/dualBatch.ts::buildAndWatch`
folds the WOTS+ endorsements into the on-chain claims batch (each claim's `message === e`) and runs the
leanXMSS endorsements through `agent/src/watcher/watcher.ts::watchBatch`, which aggregates them into one
transparent recursive STARK (via `agent/src/crypto/lean.ts` over `@kevaundray/lean-pq`, DKKW 2025
Construction 4, [CRYPTO.md §9](./CRYPTO.md)), verifies it, and emits the proof's **SHA-256 for HCS** (the
full proof exceeds the 1024-byte HCS message limit); the proof bytes are served at
**`GET /api/proof/:batchId`** (`dashboard/api/proof/[batchId].ts`). `AgentRegistry.sol` records each
agent's `(wotsRoot, leanPk)` so a watcher knows which leanXMSS key to expect. If aggregation or
verification fails, `watchBatch` returns `ok:false`, which the runner feeds to the guardian as
`aggregateVerifyFailed` → ALERT (rule R3) and a fall back to per-signature on-chain verification. Because
leanXMSS/leanVM is Ethereum's own scheme, this tier is also the **EIP-8288 migration path**.

> **Status.** Dual endorsement is **wired into the scenarios and the runner**: `agent/src/swarm/scenario.ts`
> dual-signs the digest `e` for every payment via `DualSigner`, settles the WOTS+ endorsement on the
> tier-1 path, routes the batch through `buildAndWatch` → leanVM aggregate+verify, emits a `batch-post`
> event carrying the `proofSha256`, and stores the proof via `storeProof` for `GET /api/proof/:batchId`; a
> failed verify emits the guardian ALERT event. The runner caches the agent's leanXMSS key
> (`agent/.keys/lean.json`) and builds the `DualSigner`. The whole sign → aggregate → verify → ALERT path
> is tested end to end against real `lean-pq` (`agent/test/dualBatch.test.ts`, `watcher.test.ts`,
> `scenarioDual.test.ts`), with the dual-sign cost measured ([BENCHMARKS.md §8](./BENCHMARKS.md)). It
> falls back to WOTS-only when no leanXMSS key is present (fast tests). This **settles on Hedera testnet
> today**: the honest, substitution, overcharge and aggregator-fraud scenarios run against the live Escrow
> (`0.0.11736346`) and AggregationPool (`0.0.11736345`) contracts — `minBond` 0.1 HBAR, confirmed on-chain
> — with the decoded transactions, transfers, events, gas and fees in [results/](./results/). The posted
> batch's `proofDigest` on this deployment is a **data-availability commitment**: the leanVM proof is
> produced and verified off-chain by the watcher (served at `GET /api/proof/:batchId`), because Hedera has
> no STARK verifier to check it on-chain.

**Why two tiers rather than one.** Tier 1 is the only thing the EVM can enforce cheaply; tier 2 is where
Ethereum is going. Separating them means the on-chain security does not wait on a STARK verifier, and the
project is positioned for EIP-8288 the day Hedera gains one — without changing the money path.

---

## 5. The optimistic aggregation pool

`contracts/src/AggregationPool.sol`. Verifying N signatures on-chain costs N verifications. The pool
amortizes that to one 32-byte commitment plus an optimistic challenge:

1. **Bond.** An aggregator posts an HBAR bond (`bond()`, `minBond`).
2. **Post a root.** It posts one claims root over N claim leaves plus a `proofDigest`
   (`postBatch(claimsRoot, count, proofDigest)`). A claim leaf is, RFC 6962 prefixed,
   `keccak256(0x00 ‖ leaf ‖ message ‖ sigHash)` where `sigHash = keccak256(sig ‖ path)`. Binding the
   signature hash into the leaf is what makes a challenge sound (below).
3. **Data availability.** The full signatures are published off-chain so anyone can mount a challenge.
   Primary sink is **HCS** (Hedera Consensus Service); the fallback is contract events if paid HCS
   transactions are unavailable; a local file sink backs the dashboard and tests
   (`agent/src/hedera/dataAvailability.ts`, `withFallback`).
4. **Fraud challenge.** During the challenge window anyone submits one claim, its RFC 6962 inclusion
   proof, and the committed signature (`challenge(...)`). The contract checks inclusion, checks the
   revealed signature hashes to the committed `sigHash`, then calls the verifier's non-consuming
   `verify`. If that signature is **invalid**, the batch is slashed and the aggregator's bond goes to the
   challenger. A fraud challenge is therefore "submit one signature to the on-chain verifier" — nothing
   heavier.
5. **Data-withholding challenge.** An aggregator that posts a root but withholds the signatures cannot be
   challenged on content, so withholding is itself the fault: if the data is not available, the bond is
   at risk. (The DA sink and its fallback exist precisely so honest aggregators are never caught by this.)
6. **Finalize.** After the window with no successful challenge, `finalize` marks the batch final;
   `isClaimFinal` then lets the escrow release a payment carried in that batch (§6).

**Why `sigHash` is bound into the claim leaf.** Without it, a challenger could attach a bogus signature
to an honest claim and frame the aggregator. Binding `sigHash` forces the challenger to reveal the exact
signature the aggregator committed to, so a challenge succeeds only against genuinely invalid content
(`AggregationPool.sol` header comment, and `Escrow.releaseViaBatch` which recomputes the same leaf).

**Why optimistic rather than verify-everything.** Verifying every signature on-chain defeats the point of
aggregating. The optimistic model moves the cost off the happy path: honest batches cost one post and one
finalize; only a disputed claim pays a verification, and the loser pays for it.

---

## 6. Request-bound escrow

`contracts/src/Escrow.sol`. A payment is bound to the exact thing it pays for, so a merchant that
delivers something else, or charges more than it quoted, can be refuted on-chain.

- **Lock.** The agent calls `lock(merchant, requestDigest, maxPrice, deadline, priceCommitmentSig)` with
  HBAR. The merchant must have bonded at least `minBond`, and `priceCommitmentSig` must be the merchant's
  ECDSA signature over `(PRICE_TAG, chainid, escrow, merchant, requestDigest, maxPrice)` — a
  **merchant-signed price commitment** bound to this request and this contract. The payment id is derived
  from all terms plus a nonce.
- **Release (direct).** `releaseDirect(id, leaf, sig, path)` verifies the agent's WOTS+ endorsement of
  the payment id via `verifyAndConsume` (which also burns the leaf) and pays the merchant.
- **Release (via batch).** `releaseViaBatch(...)` releases against a finalized pool claim
  (`pool.isClaimFinal`) instead of an inline signature, so a batched endorsement settles with no on-chain
  verification on the happy path.
- **Invariant I2 — overcharge.** `proveOvercharge(id, charged, merchantChargeSig)`: if the merchant
  signed a `charged` amount greater than its committed `maxPrice`, the payment is refunded and the
  merchant bond slashed to the agent (`Refunded` reason code 2).
- **Invariant I3 — substitution.** `proveSubstitution(id, servedDigest, merchantResponseSig)`: if the
  merchant signed a `servedDigest` that differs from the bound `requestDigest`, the payment is refunded
  and the bond slashed (reason code 3).
- **Expiry.** `refundExpired(id)` returns funds to the agent after the deadline with no release.

**Why fraud proofs rather than trusting the agent's verdict.** Earlier escrow designs trust the paying
agent to decide whether delivery was correct. Here the merchant's own signed commitments are the
evidence: a cheating merchant is slashed *by the contract* on a proof anyone can submit, not on the
agent's say-so. The merchant's bond is what makes cheating lose money.

Fund-safety is covered by `nonReentrant`, `totalLocked`/`totalBonded` accounting, and the invariant
fuzzing in `contracts/test/EscrowInvariant.t.sol` (funds conserved, no double release).

---

## 7. The guardian

`agent/src/guardian/policy.ts`, modelled in `spec/Guardian.tla`. A deterministic four-state machine
decides how the agents behave. The states are **NORMAL**, **AGGREGATING**, **MIGRATING**, **ALERT**.

Rules, evaluated in fixed precedence (highest first), so every decision is replayable from its inputs:

| Rule | Condition | Effect |
|---|---|---|
| **R4** | state is ALERT | Stay in ALERT and page a human; exit **only** on an authorized human reset (`humanReset`) → NORMAL |
| **R3** | an aggregate proof failed verification (`aggregateVerifyFailed`) | → ALERT, page a human |
| **R2** | migration warranted (§8) **and** cooldown elapsed | → MIGRATING, rotate to a hash-based alternative |
| **R1** | rolling gas per signature over threshold | → AGGREGATING (route via pool); else NORMAL (route direct) |

Thresholds (`policy.ts::DEFAULTS`): `gasThreshold = 300,000`, `minFlush = 15`, `maxWaitMs = 30,000`,
`leafMarginPct = 10`, `cooldownMs = 3,600,000` (1 hour). Key rotation is scheduled as an action whenever
the leaf margin is reached, independently of the state transition.

**Precedence matters.** ALERT is checked before everything, so a paged, unresolved fault cannot be
overridden by a routing decision. R3 is checked before R2/R1 so a verification failure always wins over
routine routing. R2 before R1 so a warranted migration is not masked by a gas decision.

**ALERT exits only via an authorized human reset — and this was found, not assumed.** The first spec had
no way out of ALERT. Running TLC on `spec/Guardian.tla` reported a **deadlock**: ALERT was a trap state.
The fix is rule R4's human-reset transition, now modelled (`AlertReset`) and checked
(`Liveness: (mode = "ALERT") ~> (mode = "NORMAL")`, with the reset weakly fair). TLC also checks `TypeOK`
and `NoThrash` (a migration only happens after the cooldown fully elapses — no scheme thrashing).

**Deterministic transitions vs narration.** The transition function is a pure function of structured
inputs. A language model is used only to *narrate* a decision for the dashboard; it never chooses the
transition. This is the property that makes the demo defensible: asked "why did the agent do that?", the
answer is the exact rule that fired and its inputs, not a model's prose.

> **Guardian-gated DeFi treasury action.** A treasury rebalance runs as its own scenario
> (`treasury_rebalance`) and reacts to the guardian's state: in NORMAL it supplies idle escrow funds to a
> Hedera testnet lending protocol, and on a MIGRATING signal it unwinds that exposure. The decision is a
> separate pure policy, `decideTreasury` in `agent/src/defi/treasuryPolicy.ts`, and execution goes through
> a `TreasuryAdapter` — a Bonzo (WETHGateway) adapter on a LIVE run, a mock under SIMULATED. An above-cap
> withdrawal additionally requires a WOTS-endorsed approval recorded on HCS (the same one-time hash-based
> signature, applied as a treasury guardrail). Note the separation: the guardian's own `step()` transition
> function still does **not** emit a treasury action — the `treasury` type in `agent/src/guardian/types.ts`
> is reserved — so the model-checked state machine stays unchanged while the DeFi move is gated on its
> state. The deposit is currently **simulated**: on testnet Bonzo's `depositETH` reverts at gas
> estimation, so the mock adapter runs and no HBAR is sent (see [results/treasury.md](./results/treasury.md)).

---

## 8. Evidence grading

`agent/src/evidence/grade.ts` and `feed.ts`. The guardian migrates schemes only on evidence that clears
a bar set by **provenance**, not by volume or recency.

Provenance tiers, strongest first (`grade.ts::TIER`): `lean-checked` (5) > `cirg` (4) > `peer-reviewed`
(3) > `preprint` (2) > `social` (1). A raw feed item with an unknown provenance, direction, or a
non-boolean `practical` flag is dropped rather than trusted (`feed.ts::grade`).

**Migration is warranted only when** a `lean-checked` or `cirg`-grade verdict says the **current**
scheme's confidence is *practically* lowered (`practical = true`), **and** at least one independent
source corroborates it (`migrationWarranted`: top-tier present and `sources.size >= 2`). A single
preprint or social post can never trigger a migration.

**Why the real Nov 30 2026 CIRG Statement 1 does not migrate hash-based agents.** The real statement
(`agent/src/evidence/fixtures/cirg-statement-1.json`) is CIRG-grade, but it concerns **module-lattices**,
not the deployed `wots-xmss-keccak` scheme, and it is marked `practical = false` (the quasi-polynomial
Module-LWE algorithm is galactic — astronomical constants, no practical break). Both facts independently
fail the bar: the scheme does not match, and the result is not practical. So a correctly-behaving
guardian reads the real statement and does **not** migrate. The demo's `cirg_downgrade` scenario instead
feeds a clearly-labelled **SIMULATED** fixture (`fixtures/simulated-downgrade.json`) that targets the
deployed scheme with `practical = true` plus an independent corroboration, which is what exercises the
migration path. Simulated inputs are labelled `simulated: true` end to end and badged **SIMULATED** in
the UI.

**Why migration only ever goes to a hash-based scheme.** `policy.ts::ALT` maps the current scheme to a
hash-based alternative (`wots-xmss-keccak` ↔ `lean-sphincs`), never to a lattice scheme — the point of
migrating away from a weakened assumption is not to adopt another instance of it.

> **Live evidence watcher.** `agent/src/evidence/watch.ts` polls two real feeds — `anthropics/formal-math`
> commits under `lattices/` (mapped to a `lean-checked`, `neutral`, non-practical verdict) and the CIRG
> statements index at `cirg.org` (a `cirg`-grade verdict whose `practical` flag is true only if the
> statement's own text asserts a practical/feasible result and not a galactic one) — ETag-cached, with a
> fetch failure falling back to the cache. The runner polls every ~10 minutes and merges the verdicts into
> the feed. By construction the watcher never emits `simulated:true` and never reads the SIMULATED
> fixtures, and `practical` defaults to false, so a live feed on its own cannot clear the migration bar
> (which needs a top-tier, practical, corroborated, lowering verdict). The SIMULATED downgrade stays
> confined to the `cirg_downgrade` scenario and stays labelled.

---

## 9. Crash-safe keystore

`agent/src/keystore/leafStore.ts`. Because one WOTS+ leaf must sign once ([CRYPTO.md §6](./CRYPTO.md)), a
crash during signing is a correctness hazard, not just an availability one. The keystore uses a
**write-ahead log** with **reserve-then-sign**: the leaf is appended to the WAL and `fsync`d *before*
`reserve()` returns it to be signed with. Recovery takes `nextLeaf = max(persistedState, lastWalLeaf + 1)`,
so a crash can only skip a leaf, never reuse one. Rotation fires at the **10% margin** so the agent gets a
fresh key epoch well before the current tree is exhausted. The on-chain bitmap (§6) is the backstop: even
a keystore bug cannot cause a reused leaf to settle.

---

## 10. When to batch

Aggregation is not free: below a break-even batch size, a leanVM proof is *larger* than the signatures it
replaces, and small batches add latency. The guardian batches **only above the measured break-even** and
flushes on either a fill threshold or a deadline (`policy.ts`: `pendingSigs >= minFlush ||
oldestPendingMs >= maxWaitMs`; `aggregator.ts::ready`).

The break-even batch size, the compression curve, and the per-payment gas against batch size are measured
in [BENCHMARKS.md](./BENCHMARKS.md): the leanVM proof first beats the raw signatures it replaces at a
batch of **≈73**, and pooling cuts per-signature authorization gas by up to **~997×** at large batches
(**≈62×** at a batch of 64). These are not re-derived here so this document does not drift as the sweep is
extended. The code keeps the two thresholds distinct by name: `minFlush` (15, the queue-fill flush
trigger in `policy.ts`) is **not** the economic break-even, and the watcher's break-even constant
(`watcher.ts::WATCHER_DEFAULTS.breakEven`) is set to the measured **73**.
