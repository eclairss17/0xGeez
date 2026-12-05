# Why 0xGeez

The problem, why it is urgent now, and what is new here against prior art. This document states what is
verified and flags what is not, so a reader can check every claim.

> **Verification key.** **[verified]** — confirmed against this repo's code or a stable primary source
> (standard, paper, or EIP). **[reported]** — drawn from the project's research and the dated
> announcements below; summarized here but not independently re-verified in this document. Treat
> **[reported]** items as context to confirm before relying on them.

## Contents

- [1. The problem](#1-the-problem)
- [2. Why now](#2-why-now)
- [3. What is new here vs prior art](#3-what-is-new-here-vs-prior-art)
- [4. Sources](#4-sources)

---

## 1. The problem

AI agents are starting to pay for things on their own — inference, data, compute, other agents' work.
Every such payment needs a signature the chain can check. Two facts collide:

1. **Post-quantum signatures are large, and verifying them on-chain is expensive.** Hash-based and
   lattice post-quantum signatures run from roughly 2 KB to 8 KB each, versus 64 bytes for Ed25519. On
   an EVM chain, verifying one per payment is a gas cliff. 0xGeez measures its own keccak WOTS+/XMSS
   verification cost directly ([BENCHMARKS.md](./BENCHMARKS.md)); the point is structural, not scheme-
   specific — per-signature on-chain verification does not scale to millions of agent payments. **[verified: signature sizes in [CRYPTO.md §7](./CRYPTO.md#7-sizes); gas in BENCHMARKS.md]**

2. **The scheme the industry planned to migrate to lost margin.** Much of the post-quantum migration
   points at ML-DSA (FIPS 204), a lattice scheme resting on Module-LWE. If long-term confidence in that
   assumption drops, an agent needs a way to move to a more conservative scheme — and to decide *when* to
   move on defensible grounds rather than panic. **[verified: FIPS 204 is the ML-DSA standard; [reported] for any confidence change]**

An agent paying autonomously therefore has to answer two questions by itself: *which scheme can I trust
this week*, and *how do I pay without a gas cliff*. 0xGeez is an answer to both, with every answer
checkable on-chain.

---

## 2. Why now

- **Nov 30 2026 — Module-LWE results and CIRG Statement 1.** The project's research reports Anthropic
  lattice papers describing a quasi-polynomial quantum algorithm against Module-LWE (the assumption under
  ML-KEM/ML-DSA), and a Cryptography Incident Review Group (CIRG) Statement 1 classifying it as galactic
  — astronomical constants, no practical break, a slight long-term reduction in confidence in structured
  lattices. This is exactly the shape of signal the guardian is built to handle *without* over-reacting:
  the real statement is CIRG-grade but not practical, so a correct guardian does **not** migrate (see
  [DESIGN.md §8](./DESIGN.md#8-evidence-grading), fixture
  `agent/src/evidence/fixtures/cirg-statement-1.json`). **[verified: the fixture and guardian behavior exist in-repo] [reported: the external papers and the CIRG statement — confirm before citing publicly]**

- **EIP-8288 — signature aggregation.** A live Ethereum draft for aggregating post-quantum signatures.
  It is 0xGeez's tier-2 migration target: the leanVM aggregation path is Ethereum's own scheme, so the
  guardian can switch on-chain verification to it the day a STARK verifier exists
  ([DESIGN.md §4](./DESIGN.md#4-the-two-tier-design)). **[reported: EIP-8288 status — confirm the current draft]**

- **Hedera post-quantum user keys targeted for 2027.** The project's research reports Hedera's roadmap
  places PQ user keys in 2027, so until then agent balances sit behind classical keys. 0xGeez puts
  hash-based authorization in a contract today, ahead of native support, which is the reason it is
  interesting on Hedera specifically. **[reported: Hedera 2027 PQ roadmap — confirm before citing]**

The timing is the point: the research landed in the days before the build, and the architecture is a
direct, shippable response rather than a general "quantum-safe" claim.

---

## 3. What is new here vs prior art

0xGeez is, as far as the project's search found, the first to combine agent-native post-quantum
aggregation, deterministic evidence-driven scheme migration, and request-bound escrow with on-chain fraud
proofs — on Hedera. The pieces against the nearest prior art:

| Prior art | What it does | What 0xGeez adds |
|---|---|---|
| **x402 payment gateways** (pay-per-call HTTP 402 facilitators) | Let an agent pay per API call | Payments are **quantum-safe and request-bound**, and a cheating merchant is **refunded on-chain by fraud proof**, not trusted |
| **AgentPay-style spend controls** | Spend caps and provider trust | Guarantees enforced by **contracts** (escrow, bond slashing), not by client-side policy |
| **QueueBit / EIP-8288 aggregation** | Aggregate PQ signatures in an Ethereum mempool, typically with a trusted aggregator root | **Fraud-provable** aggregation — a bad claim slashes the aggregator — plus agent-native routing and scheme migration |
| **DeFi / treasury agents** (market-risk reactive) | React to market risk | React to **cryptographic** risk, from research/CIRG signals graded by provenance, with model-checked transitions |

The distinction that holds up under questioning: other systems trust an operator, an aggregator, or a
merchant at some point. Here each of those is bonded and refutable on-chain, and the agent's decision to
batch, migrate, or rotate is a deterministic function of graded evidence, not a model's free choice.
**[verified: the mechanisms are in this repo; the prior-art summaries are [reported] from the project's search and are not exhaustive]**

---

## 4. Sources

Stable primary identifiers (safe to cite):

- RFC 6962, *Certificate Transparency* (Merkle leaf/node `0x00`/`0x01` domain separation). https://www.rfc-editor.org/rfc/rfc6962
- RFC 8391, *XMSS: eXtended Merkle Signature Scheme*. https://www.rfc-editor.org/rfc/rfc8391
- NIST SP 800-208, *Stateful Hash-Based Signature Schemes*. https://csrc.nist.gov/pubs/sp/800/208/final
- FIPS 204, *ML-DSA*. https://csrc.nist.gov/pubs/fips/204/final — FIPS 205, *SLH-DSA (SPHINCS+)*. https://csrc.nist.gov/pubs/fips/205/final
- EIP-8288, *signature aggregation* (draft — confirm status). https://eips.ethereum.org/
- Drake, Khovratovich, Kudinov, Wagner, *"Hash-Based Multi-Signatures for Post-Quantum Ethereum"*, IACR Communications in Cryptology **2(1), 2025** (leanVM aggregation construction; Construction 4 / Theorem 2). https://cic.iacr.org/
- `lean-pq-bindings` rev `0514694…` and leanVM rev `2836865…` ([CRYPTO.md §9](./CRYPTO.md#9-leanxmss--leansphincs-and-leanvm-aggregation)).

**[reported]** items to verify before any public, dated claim: the Nov 30 2026 Anthropic Module-LWE
papers, CIRG Statement 1, the exact EIP-8288 draft status, and Hedera's 2027 PQ-user-key roadmap. Paths
to the primary announcements are tracked in the internal design notes.
