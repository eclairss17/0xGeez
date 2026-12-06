# 0xGeez

**Gas-Efficient Endorsements for ZK-aggregated agents — quantum-safe payments for AI agents on Hedera.**

AI agents are starting to pay for things on their own. 0xGeez lets them do it with post-quantum,
hash-based signatures, batches those signatures so on-chain verification does not become a gas cliff,
binds every payment to the exact request it pays for (so a cheating merchant is refunded on-chain), and
runs a deterministic guardian that decides when to batch, when to migrate signature schemes, and when to
rotate keys — logging every decision to Hedera Consensus Service.

> **Status:** active development. Everything runs on Hedera **testnet**. Inputs that model an event
> rather than observe one are labelled **SIMULATED**.

- **Live demo:** _<live link — added at submission>_
- **Benchmarks:** [docs/BENCHMARKS.md](docs/BENCHMARKS.md) · **Concepts:** [docs/CONCEPTS.md](docs/CONCEPTS.md) · **Design:** [docs/DESIGN.md](docs/DESIGN.md)

---

## The 60-second version

An agent locks HBAR into an **escrow** contract, bound to a request digest and the merchant's signed
price. To release the payment, the agent signs the payment id with a **hash-based WOTS+/XMSS** one-time
key that the Hedera EVM verifies directly — no lattice assumption, no trusted setup. Each payment is
**dual-endorsed**: the same digest is also signed with **leanXMSS** and folded off-chain by a **leanVM**
recursive STARK watcher that aggregates and verifies the batch (the payment and fraud scenarios settle on
Hedera testnet today — see [Live on testnet](#live-on-testnet)). When gas per
signature rises, the guardian routes payments through an
**optimistic aggregation pool**: the aggregator bonds and posts one 32-byte root for a whole batch,
publishes the signatures to **HCS**, and anyone can slash a bad batch by submitting a single signature to
the on-chain verifier. If a merchant serves the wrong thing or overcharges, its own signed commitment is
the **fraud proof** that refunds the agent and slashes the merchant's bond.

Over all of it sits a **deterministic guardian**: a four-state machine whose transitions are pure
functions of graded evidence, model-checked in TLA+. When research lowers confidence in the current
scheme — on CIRG- or Lean-grade, corroborated, *practical* evidence — it migrates to a hash-based
alternative. The real Nov 30 2026 Module-LWE result is CIRG-grade but galactic, so a correct guardian
reads it and does **not** migrate. A language model narrates each decision for the dashboard; it never
chooses the move.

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
