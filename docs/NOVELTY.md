# What's new

What 0xGeez contributes, stated conservatively. For each contribution: what already exists, what we add,
the evidence (a committed file and a measured number), and the honest limits. We say **"to our
knowledge"** and never claim to be first; the prior-art notes are our own reading, not an exhaustive
survey.

The framing that matters: **escrow, merchant bonds and fraud proofs are standard building blocks and are
not the claim.** The contribution is making **post-quantum authorization affordable on-chain** and
aggregating it, with the agent deciding when to migrate schemes.

All numbers match [BENCHMARKS.md](./BENCHMARKS.md). Gas is local-EVM (not Hedera's fee schedule);
wall-clock is on a shared 8-core box (upper bounds under contention).

## Contents

- [1. On-chain post-quantum authorization](#1-on-chain-post-quantum-authorization)
- [2. leanVM signature aggregation](#2-leanvm-signature-aggregation)
- [3. Dual endorsement](#3-dual-endorsement)
- [4. Crypto-agility guardian](#4-crypto-agility-guardian)
- [5. Stateful-key safety](#5-stateful-key-safety)
- [What we do not claim](#what-we-do-not-claim)

---

## 1. On-chain post-quantum authorization

**Exists already.** WOTS+/XMSS is a standardized hash-based signature family (RFC 8391, NIST SP 800-208),
and SPHINCS+/SLH-DSA (FIPS 205) is its stateless cousin. On-chain, EVM contracts routinely verify ECDSA
(`ecrecover`) and chains expose Ed25519 precompiles. Lattice signatures (ML-DSA, FIPS 204) are the usual
post-quantum migration target.

**What we add.** A WOTS+/XMSS verifier that authorizes a *payment* on the Hedera EVM in **~108k gas** and
burns the one-time leaf in the same call, using keccak as the chain function so verification is cheap.
The point is cost: a post-quantum signature that an agent can actually afford to put behind every
payment, resting only on keccak pre-image resistance (Grover) — the one assumption the Nov 30 2026
Module-LWE result does not touch (it is about lattices). To our knowledge a keccak WOTS+/XMSS payment
authorizer at this measured cost on Hedera is not otherwise available.

**Evidence.** `verifyAndConsume` median **108,247 gas** at h=10 over 1,000 random messages
([`gas-wots.json`](../bench/results/gas-wots.json)); the scheme comparison with per-scheme quantum
assumptions is in [`comparison.json`](../bench/results/comparison.json); construction in
[CRYPTO.md](./CRYPTO.md).

**Honest limits.** Gas is measured on a local EVM, not Hedera's fee schedule; the Dec 6 testnet run in
[results/](./results/) shows the actual on-chain `gas_used` and HBAR fees. The security argument is the
conventional hash-based reasoning (Grover on a 256-bit hash), not a proof ([CRYPTO.md §8](./CRYPTO.md#8-security-level-stated-carefully)).

## 2. leanVM signature aggregation

**Exists already.** Signature aggregation is the subject of EIP-8288; leanVM and `lean-pq-bindings` are
the Ethereum Foundation's own tooling for aggregating hash-based signatures (DKKW 2025, Construction 4).
STARK aggregation and recursion are established techniques.

**What we add.** We measure and apply that aggregation to **agent payment authorization** and quantify
the on-chain cost collapse: folding many agents' signatures into one near-constant-size proof so the
per-signature authorization cost drops sharply, with a measured break-even. To our knowledge this
agent-payment aggregation path, measured on this hardware with a committed, re-verifiable proof, is not
otherwise published for Hedera.

**Evidence.** **~195 sig/s** into a **163–197 KB** near-constant proof (N=16→512), **16–19 ms** to
decode+verify, byte break-even **≈73** ([`leanvm.json`](../bench/results/leanvm.json), committed proofs +
sha256 under [`bench/results/proofs/`](../bench/results/proofs) with negative checks in
[`leanvm-verify.json`](../bench/results/leanvm-verify.json)). Per-signature authorization gas **62× lower
at N=64** (up to ~997× at 1024), gas break-even **N=2** authorize / **N=4** settle
([`cost-curve.json`](../bench/results/cost-curve.json)). Rate/size trade-off in the Reed-Solomon sweep
([`rs-sweep.csv`](../bench/results/rs-sweep.csv)).

**Honest limits.** The ~190 KB proof is **not verified on-chain** — Hedera has no STARK verifier, and
leanXMSS hashes with Poseidon over KoalaBear, which is expensive in the EVM. On the posting path the pool
carries a 32-byte data-availability commitment; the leanVM proof is produced and verified **off-chain** by
the watcher. Throughput/latency are on a shared box (upper bounds).

## 3. Dual endorsement

**Exists already.** Dual/hybrid signing (sign the same message under two schemes) is a known migration
pattern.

**What we add.** Binding **one** payment digest `e` so the on-chain keccak WOTS+ signature that *settles*
and the leanXMSS signature that is *aggregated* are about exactly the same payment — the aggregate is then
a validity statement over the payments that actually settled, not a separate set. The shared digest is
byte-identical across Solidity (`EndorseLib.sol`) and TypeScript (`endorse.ts`), covered by a
cross-language fixture.

**Evidence.** **112 ms/payment** to produce both endorsements ([`dual-sign.json`](../bench/results/dual-sign.json));
wiring and the ALERT-on-bad-proof path in [DESIGN.md §4](./DESIGN.md#4-the-two-tier-design), tested in
`agent/test/dualBatch.test.ts` / `scenarioDual.test.ts`.

**Honest limits.** The per-payment latency is dominated by leanXMSS (≈5× WOTS+) and is a shared-box upper
bound. Because tier 2 is off-chain (see §2), dual endorsement's benefit is a watcher-verifiable aggregate,
not an on-chain proof.

## 4. Crypto-agility guardian

**Exists already.** Policy/state-machine agents are common; so are "AI agent" framings. Evidence feeds and
risk scoring exist in many forms.

**What we add.** A **deterministic** four-state machine whose transitions are pure functions of
**provenance-graded** evidence and are **model-checked in TLA+/TLC**, so "why did it act?" has a checked
answer rather than a model's prose (the LLM only narrates). The migration bar is specific enough that the
**real** Nov 30 CIRG statement correctly triggers **no** migration (galactic, and about lattices), while a
labelled simulated, corroborated, practical downgrade does. To our knowledge a model-checked,
evidence-graded crypto-agility controller tied to on-chain hash-based signing is not otherwise available.

**Evidence.** TLC: **no error**, 10 distinct states, no deadlock, no thrash, ALERT escapable
([`spec/Guardian.tla`](../spec/Guardian.tla), [`spec/Guardian.cfg`](../spec/Guardian.cfg)); `step()` is a
pure function at **11.4M decisions/s** ([`guardian-keystore.json`](../bench/results/guardian-keystore.json));
grading rules and the CIRG fixtures in [DESIGN.md §8](./DESIGN.md#8-evidence-grading).

**Honest limits.** Migration to **leanSPHINCS is a logged decision, not enforced on-chain** — there is no
on-chain verifier for it, so the switch changes what the agent signs with and is recorded, not checked by
a contract. The migrating trigger in the demo is a clearly-labelled **SIMULATED** fixture; the live
evidence watcher reads real feeds but, by construction, can never alone clear the migration bar.

## 5. Stateful-key safety

**Exists already.** The hazard is well known: an XMSS/WOTS+ leaf must sign once, and stateful hash-based
signatures (NIST SP 800-208) come with explicit state-management warnings.

**What we add.** Defence in depth that makes one-time keys safe to operate: the **contract** rejects a
reused leaf via an on-chain bitmap, and the **client** reserves each leaf durably (write-ahead log +
fsync, reserve-then-sign) so a crash can only skip a leaf, never reuse one — demonstrated under repeated
SIGKILL. Plus master-seed key compaction so the secret state is 32 bytes.

**Evidence.** SIGKILL crash injection: **no leaf reused**; crash recovery **1.28 ms**
([`guardian-keystore.json`](../bench/results/guardian-keystore.json), tests in `agent/test/crash/`); key
compaction **68,608× at h=10** (2.19 MB → 32 B) ([`signer.json`](../bench/results/signer.json),
[CRYPTO.md §5–§6](./CRYPTO.md#5-key-compaction-from-a-32-byte-master-seed)).

**Honest limits.** Compaction trades storage for recompute (keygen rebuilds the tree, ~37.5 s at h=10).
Theft of the 32-byte master seed is out of scope (key custody). Crash-test timings are on a shared box.

## What we do not claim

- Not "first" at anything — only "to our knowledge, not available together like this."
- Escrow, bonds and fraud proofs are **standard**; they are plumbing here, not the contribution.
- Gas figures are **local-EVM**, not Hedera's fee schedule (real testnet gas/fees are in [results/](./results/)).
- The leanVM proof is **not verified on-chain**; leanSPHINCS migration is **not enforced on-chain**.
- The treasury action is **simulated** (Bonzo `depositETH` reverts at gas estimation; no HBAR moves).
- Wall-clock numbers are **upper bounds** on a shared machine; we do not quote leanVM soundness bits
  ([CRYPTO.md §10](./CRYPTO.md#10-what-is-deliberately-not-claimed)).
