# 0xGeez

**Gas-Efficient Endorsements for ZK-aggregated agents — quantum-safe payments for AI agents on Hedera.**

AI agents are starting to pay for things on their own, and the signatures that authorize those payments
have an expiry date. The post-quantum signatures meant to replace ECDSA are large and **expensive to
verify on-chain** — kilobytes each, hundreds of thousands of gas — so an agent can't realistically put
one behind every payment. **0xGeez makes quantum-safe authorization affordable on-chain:** it authorizes
each agent payment with a hash-based WOTS+/XMSS signature the Hedera EVM verifies in **~108k gas**,
aggregates many agents' signatures with a **leanVM** transparent STARK so the per-signature cost
collapses, and wraps both in a crypto-agility guardian that migrates schemes on graded evidence.

Escrow, merchant bonds and fraud proofs are in the system, but those are **standard building blocks** —
they are not the claim. The contribution is the post-quantum **authorization** layer and its cost.

> **Status:** active development. Everything runs on Hedera **testnet**. Inputs that model an event
> rather than observe one are labelled **SIMULATED**. All numbers below match
> [docs/BENCHMARKS.md](docs/BENCHMARKS.md) (gas on a local EVM; wall-clock on a shared 8-core box).

- **Live demo:** _<live link — added at submission>_
- **What's new:** [docs/NOVELTY.md](docs/NOVELTY.md) · **Benchmarks:** [docs/BENCHMARKS.md](docs/BENCHMARKS.md) · **Crypto:** [docs/CRYPTO.md](docs/CRYPTO.md) · **Design:** [docs/DESIGN.md](docs/DESIGN.md)

---

## What's new — five contributions

Each with a measured number and the bench file behind it. To our knowledge these are not available
together elsewhere; see [docs/NOVELTY.md](docs/NOVELTY.md) for prior art and honest limits.

1. **On-chain post-quantum authorization.** Each payment is authorized by a keccak **WOTS+/XMSS** one-time
   signature the Hedera EVM verifies — and whose leaf it burns — in **~108k gas** (h=10, median over 1,000
   random messages; ~170k for the full EOA transaction). 2,471-byte signature, 64-byte key; security rests
   only on keccak pre-image resistance (Grover), the one assumption the Nov 30 2026 Module-LWE result does
   not touch. [`gas-wots.json`](bench/results/gas-wots.json), [`comparison.json`](bench/results/comparison.json), [docs/CRYPTO.md](docs/CRYPTO.md).
2. **leanVM signature aggregation.** A leanVM transparent recursive STARK folds **~195 signatures/s** into
   one **near-constant 163–197 KB proof** (N=16→512), decoded and verified in **16–19 ms**. Per-signature
   authorization gas drops **62× at a batch of 64** (up to ~997× at 1024); byte break-even **≈73**, gas
   break-even **N=2** to authorize / **N=4** to settle. [`leanvm.json`](bench/results/leanvm.json), [`cost-curve.json`](bench/results/cost-curve.json).
3. **Dual endorsement.** Every payment is signed over one shared digest by both schemes — WOTS+ for
   on-chain enforcement and leanXMSS for off-chain aggregation — at **112 ms/payment**, so the aggregate
   attests exactly the payments that settle. [`dual-sign.json`](bench/results/dual-sign.json), [docs/DESIGN.md §4](docs/DESIGN.md#4-the-two-tier-design).
4. **Crypto-agility guardian.** A deterministic four-state machine, **model-checked in TLA+/TLC** (no
   deadlock, no thrash, ALERT always escapable). The **real** Nov 30 CIRG statement is galactic, so it
   triggers **no migration**; a clearly-labelled **simulated**, corroborated, practical downgrade makes it
   migrate to leanSPHINCS. That scheme switch is a **logged decision** — Hedera has no STARK verifier, so
   leanSPHINCS/leanVM is not enforced on-chain. [`guardian-keystore.json`](bench/results/guardian-keystore.json), [`spec/Guardian.tla`](spec/Guardian.tla), [docs/DESIGN.md §7–§8](docs/DESIGN.md#7-the-guardian).
5. **Stateful-key safety.** One-time keys are made safe to use: an on-chain used-leaf bitmap plus a
   crash-safe write-ahead keystore, **SIGKILL-tested with no leaf ever reused** (recovery 1.28 ms), and a
   **32-byte master seed in place of a 2.19 MB per-leaf store (68,608× at h=10)**. [`signer.json`](bench/results/signer.json), [`guardian-keystore.json`](bench/results/guardian-keystore.json), [docs/CRYPTO.md §5–§6](docs/CRYPTO.md#5-key-compaction-from-a-32-byte-master-seed).

## How a payment flows (the standard building blocks)

An agent locks HBAR into an **escrow** bound to a request digest and the merchant's signed price, then
releases it with its WOTS+ endorsement (direct, or carried in a finalized aggregation batch). A cheating
merchant is refuted on-chain by its own signed commitment and its bond is slashed; an aggregator that
posts a bad batch is slashed when anyone submits the one offending signature to the verifier. Measured
gas for these pieces — lock 180k, direct release 112k, batch release 65k, fraud refund+slash ~73k — is in
[`gas-escrow-pool.json`](bench/results/gas-escrow-pool.json). These mechanisms are well understood; 0xGeez
uses them to carry the post-quantum authorization above, not as the novelty.

---

## Architecture

```mermaid
flowchart TB
  subgraph Agents["Agent layer (agent/, TypeScript)"]
    S["Signer<br/>WOTS+/XMSS keccak + leanXMSS"]
    K["Crash-safe keystore<br/>WAL, reserve-then-sign"]
    G["Guardian<br/>4-state, deterministic"]
    E["Evidence feeds<br/>provenance-graded"]
    A["Aggregator + watcher<br/>RFC 6962 tree, leanVM proof"]
  end
  subgraph Chain["Hedera testnet (contracts/, Solidity)"]
    V["WotsVerifier<br/>+ used-leaf bitmap"]
    X["Escrow<br/>request-bound, fraud proofs"]
    P["AggregationPool<br/>optimistic, bond + slash"]
  end
  subgraph DA["Data availability / audit"]
    H["HCS topics<br/>(events fallback)"]
  end
  S --> X
  K --> S
  E --> G
  G --> A
  A --> P
  A --> H
  X --> V
  P --> V
  X -. HashScan .-> UI["Dashboard (dashboard/)"]
  P -. mirror node .-> UI
  H -. topic messages .-> UI
```

Two tiers: **tier 1** is keccak WOTS+/XMSS enforced on Hedera; **tier 2** is leanXMSS over the same
payment digest, aggregated by leanVM (DKKW 2025 Construction 4) as the aggregation/migration path. See
[docs/DESIGN.md §4](docs/DESIGN.md#4-the-two-tier-design).

---

## Measured numbers

Measured on this project's hardware (AMD EPYC 7R13, 8 vCPU); gas is local-EVM, **not** Hedera testnet.
Every figure, its sample size, and its MEASURED/CITED marking is in
**[docs/BENCHMARKS.md](docs/BENCHMARKS.md)**; the headlines:

- **On-chain WOTS+/XMSS verification: ~108k gas median** (`verifyAndConsume`, h=10, 1,000 uniform-random
  messages; range ~59k–215k across the message-digit distribution).
- **Pooling cuts per-signature authorization gas up to ~997×** (≈62× at a batch of 64).
- **leanVM aggregation: ~195 signatures/s** (AVX2), into one **near-constant ~163–197 KB proof** (N=16→512),
  **decode+verify 16–19 ms**; batch-size **break-even ≈73**.
- **Fraud-provable escrow:** direct release ~112k gas, batch release ~65k gas, cheating merchant refunded
  and slashed in ~73k gas.
- **Key compaction: 68,608× at h=10** — one 32-byte master seed replaces a naive per-leaf secret store.
- **Dual-endorsement signing: 112 ms/payment** (keccak WOTS+ and leanXMSS over the same digest).
- Signature/key sizes are exact in [docs/CRYPTO.md §7](docs/CRYPTO.md#7-sizes) (2,471 B sig / 64 B pk /
  2,404 B leanXMSS).

---

## Quickstart

Prerequisites: Node 20, Foundry (via Docker is fine), and — for the aggregation benchmark — a Rust
toolchain. Everything targets Hedera **testnet** (chain 296, Hashio JSON-RPC).

```sh
# Contracts: build, test, fuzz, gas
cd contracts && forge test -vvv

# Agent: unit tests (signer, keystore, guardian, evidence, aggregator, scenarios)
cd agent && npm ci && npm test

# Guardian model check (Java 17; see spec/README.md to supply tla2tools.jar)
cd spec && java -cp tla2tools.jar tlc2.TLC -config Guardian.cfg Guardian.tla

# leanVM aggregation benchmark (pinned revisions; see bench/)
cd bench/leanagg && cargo run --release

# Dashboard (reads mirror node + data JSON; no secrets)
cd dashboard && npm ci && npm run dev
```

Deploying to testnet and running the live demo runner are described in `docs/RUNNER.md`. The dashboard
holds no key and falls back to a labelled **REPLAY** when the runner is offline.

---

## Repository map

| Path | What it is |
|---|---|
| `contracts/` | Solidity (Foundry): `WotsVerifier`, `Escrow`, `AggregationPool`, tests + fuzz/invariant suites |
| `agent/crypto/` | WOTS+/XMSS signer, the shared payment digest, the RFC 6962 claim/Merkle tree, and the leanXMSS wrapper for the second (dual) endorsement |
| `agent/keystore/` | Crash-safe leaf reservation (write-ahead log + fsync) for both schemes' counters |
| `agent/guardian/` | Deterministic 4-state machine (NORMAL / AGGREGATING / MIGRATING / ALERT) |
| `agent/evidence/` | Provenance-graded research feed; migration needs top-tier corroborated evidence |
| `agent/aggregator/`, `watcher/`, `swarm/`, `runner.ts` | Batching, leanVM aggregation/verification, scenarios, and the outbound-only runner |
| `spec/` | TLA+ model of the guardian, checked by TLC |
| `dashboard/` | React/Vite live view + `dashboard/api/` serverless functions (no Hedera key) |
| `bench/` | Gas and leanVM aggregation measurements, environment capture, results |
| `deployments/` | `testnet.json` — addresses, HCS topics, agent public key (null until deployed) |
| `docs/` | The documentation index below |

---

## Live on testnet

Running on Hedera testnet today, against the deployed contracts (Escrow `0.0.11736346` /
`0xE480285CC3C91336F9001e948F6032216E0b4809`, AggregationPool `0.0.11736345` /
`0x24d2820057d32b5d9c144cceE0772221600F6F48`, `minBond` 0.1 HBAR confirmed on-chain):

- **On-chain settlement.** The **honest**, **substitution**, **overcharge** and **aggregator-fraud**
  scenarios settle on-chain — escrow lock/release, fraud-proof refund + merchant-bond slash, and the pool
  bond/post/challenge/slash. Dual endorsement is wired into the scenarios and runner (shared digest
  `EndorseLib.sol` / `endorse.ts`, `DualSigner`, `dualBatch.ts::buildAndWatch` → leanVM aggregate+verify →
  proof SHA-256 for HCS, served at `GET /api/proof/:batchId`; a tampered proof drives the guardian to
  ALERT). The decoded transactions, transfers, events, gas and fees are in
  [docs/results/](docs/results/).
- **Bonzo treasury rebalance.** Runs through `decideTreasury` + a Bonzo (WETHGateway) adapter, gated on
  guardian state. The deposit is currently **simulated**: Bonzo's `depositETH` reverts at gas estimation,
  so the mock path runs and no HBAR is sent ([docs/results/treasury.md](docs/results/treasury.md)).
- **Live evidence watcher.** `evidence/watch.ts` polls the real feeds (`anthropics/formal-math`,
  `cirg.org`), ETag-cached, and can never trigger a migration on its own.
- **Scheme migration (leanSPHINCS).** A **logged guardian decision**, not an on-chain event: Hedera has
  no STARK verifier, so the leanVM proof stays an off-chain watcher artifact and migration is recorded,
  not verified on-chain.

---

## Documentation

| Doc | Contents |
|---|---|
| [docs/CONCEPTS.md](docs/CONCEPTS.md) | The pitch vocabulary — one "why" per concept |
| [docs/NOVELTY.md](docs/NOVELTY.md) | The five contributions — prior art, what we add, evidence, honest limits |
| [docs/SUBMISSION.md](docs/SUBMISSION.md) | Submission text — short description, how it's made, headline numbers |
| [docs/WHY.md](docs/WHY.md) | The problem, why now (Nov 30 context), what's new vs prior art, sources |
| [docs/DESIGN.md](docs/DESIGN.md) | Four layers, two-tier model, pool, escrow, guardian, evidence |
| [docs/CRYPTO.md](docs/CRYPTO.md) | WOTS+/XMSS parameters, tweaks, RFC 6962, key compaction, leanVM aggregation |
| [docs/SECURITY.md](docs/SECURITY.md) | Threat model, mitigations, out-of-scope, known limitations |
| [docs/BENCHMARKS.md](docs/BENCHMARKS.md) | Measured numbers (maintained by the benchmarking layer) |
| [docs/TESTING.md](docs/TESTING.md) | Test suites and how to reproduce them |
| [docs/API.md](docs/API.md) | Dashboard ↔ backend data contract |
| [docs/VIDEO.md](docs/VIDEO.md) | Demo video script |

---

## How it's made

0xGeez was built with AI coding agents working under the author's direction. The author set the
architecture, the design decisions, and the priorities; the agents implemented the contracts, the signer
and agent code, the benchmarks, the dashboard, and this documentation, committing in small steps. Every
cryptographic parameter and security claim is grounded in the code or a cited source, and measured
numbers are reproduced by the scripts in `bench/`.

## License

MIT. See [LICENSE](LICENSE).
