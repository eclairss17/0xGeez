# Concepts

The vocabulary behind 0xGeez, one concept at a time, each with why it matters and a line you can say in
the pitch. Depth lives in [CRYPTO.md](./CRYPTO.md) and [DESIGN.md](./DESIGN.md); this page is the map.

## Contents

- [Transparent setup](#transparent-setup)
- [Reed–Solomon rate exponent](#reedsolomon-rate-exponent)
- [Recursive STARK](#recursive-stark)
- [Why leanVM](#why-leanvm)
- [Why XMSS](#why-xmss)
- [Our construction (two-tier)](#our-construction-two-tier)
- [Why optimistic + HCS data availability](#why-optimistic--hcs-data-availability)
- [Why a deterministic guardian](#why-a-deterministic-guardian)

---

## Transparent setup

Nothing in the 0xGeez stack needs a trusted setup. WOTS+/XMSS and the Merkle commitments rest only on a
hash function, and the leanVM aggregate is a STARK, whose security comes from public randomness rather
than secret parameters. By contrast, KZG-commitment systems need a one-time *powers-of-tau* ceremony that
produces a structured reference string — for example Aztec's Ignition ceremony — and the result is secure
only if at least one participant discarded their secret contribution. That is a sound and widely-used
model; 0xGeez simply does not take on that assumption, because its primitives do not require one.

*Say it in the pitch:* "No trusted setup anywhere in the stack — hashes and a transparent STARK, no
powers-of-tau ceremony to trust."

## Reed–Solomon rate exponent

A STARK proves a computation by testing that certain functions are close to low-degree polynomials, and
to do that it encodes them as a Reed–Solomon code with rate `rho = 2^-k`, a blowup of `2^k`. A lower rate
(larger `k`) spreads the data over a longer codeword, so each random query catches a cheating prover with
higher probability — fewer queries are needed for the same soundness, which makes the proof smaller, at
the cost of more prover work to build the longer codeword. 0xGeez pins `k = LOG_INV_RATE = 2`, i.e. rate
`1/4`, a middle setting; the bindings accept `k` in 1–4. The measured sweep is in
[BENCHMARKS.md §10](./BENCHMARKS.md): at N=256, rate 4 yields a ~44% smaller proof than rate 1 but proves
~2.5× slower, while verification stays roughly flat — which is why rate 2 is the shipped balance point.

*Say it in the pitch:* "Lower Reed–Solomon rate means fewer queries and smaller proofs but more prover
work; we run rate 1/4 as the balance point."

## Recursive STARK

A recursive STARK is a proof that verifies other proofs inside itself. leanVM aggregates up to 16 child
aggregates per proof, so many signatures fold into an aggregation *tree* rather than one flat proof, and
the tree can be built in parallel and extended incrementally as new signatures arrive. Because each level
re-proves a bounded verification, the final proof stays near-constant in size regardless of how many
signatures `N` are underneath it ([BENCHMARKS.md](./BENCHMARKS.md) shows the size-vs-`N` curve). That
constant-size, gossipable artifact is what fits the EIP-8288 mempool aggregation model.

*Say it in the pitch:* "Proofs that verify proofs — up to 16 children per level — so a whole batch
compresses to one near-constant-size proof you can gossip."

## Why leanVM

leanVM is the Ethereum Foundation's minimal zkVM aimed squarely at recursion and at aggregating
hash-based signatures for a post-quantum Ethereum. Using it means our aggregation layer is Ethereum's own
path, not a bespoke one, which is why it doubles as our migration target. We pin exact revisions for
reproducibility — `lean-pq-bindings` `0514694…` and leanVM `2836865…` — and build only what those
revisions expose ([CRYPTO.md §9](./CRYPTO.md#9-leanxmss--leansphincs-and-leanvm-aggregation)).

*Say it in the pitch:* "We aggregate with leanVM, the EF's zkVM for post-quantum signature aggregation —
Ethereum's own direction, pinned to exact revisions."

## Why XMSS

XMSS draws its security from the properties of a hash function alone — preimage and second-preimage
resistance — with no structured-lattice assumption. That is precisely the assumption the Nov 30 2026
Module-LWE result put under question, so a hash-based scheme is the conservative choice when that
confidence drifts. XMSS is *stateful* (each leaf signs once), which is what keeps its signatures smaller
than the stateless SPHINCS+; it sits in the standardized stateful hash-based family (RFC 8391, NIST SP
800-208). We handle the statefulness head-on: an on-chain used-leaf bitmap plus a crash-safe write-ahead-
log keystore ([CRYPTO.md §6](./CRYPTO.md#6-statefulness-and-the-on-chain-leaf-bitmap)).

*Say it in the pitch:* "XMSS is security from hashing alone — no lattice assumption — and we make its
one-time-key statefulness safe on-chain with a leaf bitmap and a crash-safe keystore."

## Our construction (two-tier)

0xGeez uses **dual endorsement**: every payment is signed over the *same* payment digest twice — once
with **keccak WOTS+/XMSS** (tier 1, verified on Hedera; carries the escrow, the optimistic pool, and the
fraud proofs that move money) and once with **leanXMSS** (tier 2, aggregated by a leanVM watcher into one
transparent recursive STARK, DKKW 2025 Construction 4). The watcher posts the proof's SHA-256 to HCS and
serves the proof bytes at `GET /api/proof/:batchId`. So the two tiers cover the *same* payments: tier 1
is what the EVM can verify cheaply today, and tier 2 aggregates those same endorsements and is the
EIP-8288 migration path ([DESIGN.md §4](./DESIGN.md#4-the-two-tier-design)). _Status: the dual-endorsement
path — sign the shared digest under both schemes, aggregate and verify the leanXMSS half with leanVM,
guardian to ALERT on a bad proof — is implemented and tested end to end against real `lean-pq`, and the
payment and fraud scenarios settle on Hedera testnet ([results/](./results/)). The leanVM proof is
verified off-chain by the watcher; Hedera has no STARK verifier, so it is not checked on-chain._

*Say it in the pitch:* "Every payment is signed twice over one digest — keccak WOTS+ enforced on Hedera,
leanXMSS aggregated by a leanVM watcher — same payments, two tiers."

## Why optimistic + HCS data availability

Verifying every signature on-chain would undo the point of aggregating, so the pool is optimistic: an
aggregator bonds and posts one 32-byte claims root, and only a *disputed* claim ever pays for a
verification — the loser pays. For a challenge to be possible the signatures must be fetchable, so they
are published to HCS as the data-availability layer (contract-events fallback), which turns Hedera's
consensus service into real infrastructure rather than a logging afterthought
([DESIGN.md §5](./DESIGN.md#5-the-optimistic-aggregation-pool)).

*Say it in the pitch:* "Optimistic aggregation — post one root, challenge a bad claim with a single
signature — and HCS carries the data so anyone can challenge."

## Why a deterministic guardian

The guardian's four-state machine transitions are pure functions of structured inputs; a language model
only narrates the result for the dashboard, it never chooses the move. That separation is what makes the
system defensible: asked "why did the agent do that?", the answer is the exact rule and its inputs, and
the whole machine is model-checked in TLA+ (TLC found and we fixed an ALERT deadlock)
([DESIGN.md §7](./DESIGN.md#7-the-guardian)).

*Say it in the pitch:* "The agent's decisions are deterministic rules, model-checked in TLA+ — the LLM
narrates, it never decides."
