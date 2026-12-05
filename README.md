# 0xGeez

**Gas-Efficient Endorsements for ZK-aggregated agents.** Quantum-safe payments for AI agents on Hedera.

> Everything runs on Hedera **testnet**. Values and events that are modelled or scripted are labelled
> **SIMULATED**; the dashboard shows **TESTNET / SIMULATED / REPLAY** badges. Nothing here claims mainnet.

AI agents are about to sign millions of payments, and the signatures that protect them have an expiry
date. Post-quantum signatures are kilobytes each, so verifying one on-chain is a gas cliff; and on
2026-11-30 the Anthropic lattice papers lowered long-term confidence in ML-DSA, the scheme most chains
planned to migrate to. 0xGeez agents answer two questions on their own, provably on-chain:

1. **Which scheme can I trust this week?** A deterministic guardian migrates schemes only on
   CIRG/Lean-grade, corroborated, *practical* evidence — so the real Nov 30 CIRG statement (galactic, not
   practical) correctly triggers **no** migration, while a simulated downgrade does.
2. **How do I pay without a gas cliff?** Agents endorse payments with hash-based signatures, batch them
   through a fraud-provable aggregation pool, and pay through request-bound escrow that refunds cheating
   merchants on-chain.

## Architecture
- `contracts/` (Solidity, Foundry)
  - `WotsVerifier` — WOTS+/XMSS (n=32, w=16, len=67, keccak, RFC 6962) with an on-chain used-leaf bitmap.
  - `Escrow` — request-bound escrow; release on a PQ endorsement (direct or via a finalized batch);
    refund + merchant-bond slash on a substitution (I3) or overcharge (I2) fraud proof.
  - `AggregationPool` — optimistic: an aggregator bonds and posts a claims root; any claim shown invalid
    in the challenge window slashes the bond to the challenger. Each claim binds its signature so an
    honest aggregator cannot be framed.
  - `AgentRegistry` — each agent's WOTS root + leanXMSS public key.
  - `EndorseLib` — the shared endorsement digest `e`.
- `agent/` (TypeScript, Node 20)
  - `crypto/` — WOTS+/XMSS signer, the shared `e` digest, the RFC 6962 claim/Merkle tree, and a leanXMSS
    wrapper over [`@kevaundray/lean-pq`](https://github.com/ethereum/lean-pq-bindings) for the second
    (dual) endorsement and leanVM aggregation.
  - `keystore/` — crash-safe leaf reservation (write-ahead log + fsync) for both schemes' counters.
  - `guardian/` — the deterministic 4-state machine (NORMAL / AGGREGATING / MIGRATING / ALERT).
  - `evidence/` — provenance-graded research feed; migration needs top-tier corroborated evidence.
  - `aggregator/`, `watcher/`, `swarm/`, `runner.ts` — batching, leanVM verification, scenarios, and the
    long-running outbound-only runner.
- `spec/` — TLA+ model of the guardian, checked by TLC (no deadlock; no thrash; ALERT always escapable).
- `dashboard/` — static site (frontend) + `dashboard/api/` serverless functions (no Hedera key).
- `bench/` — leanVM aggregation measurements.

## Measured on this 8-core x86 dev machine
- **On-chain WOTS+ verification: 147k gas median** (`WotsVerifier`, Foundry gas report; 1000-run fuzz).
- **leanVM aggregation** (`bench/results/leanvm-baseline-2026-12-04.json`): 16 sigs → 163 KB / 9.2 s;
  64 → 175 KB / 22.6 s; 256 → 191 KB / 77.6 s. Break-even vs raw signatures ≈ 70.
- **leanXMSS**: 2404-byte signature, 32-byte public key; a 2-signature aggregate proof is ~167 KB in ~0.15 s.
- Per-payment **pool** gas is **MODELLED** until the gas matrix is run, and is labelled as such.

Tests: 36 Foundry tests (incl. escrow + pool solvency invariants, 1000 runs each; a cross-language WOTS
release; an endorsement-digest cross-language match) and 49 TypeScript tests (incl. SIGKILL crash
injection for both leaf counters and a real leanVM aggregate/verify round-trip), plus the TLC model check.

## Run it
Contracts (Foundry via Docker, from `contracts/`):
```sh
docker run --rm -u $(id -u):$(id -g) -e HOME=/tmp -v "$PWD":/w -w /w ghcr.io/foundry-rs/foundry:latest "forge test"
```
Agent (from `agent/`): `npm ci && npm test && npm run typecheck`.
Guardian spec (from `spec/`, Java 17): see `spec/README.md`.
Deploy + live demo: see `docs/RUNNER.md`. API/data contract: see `docs/API.md`.

## How it's made
Built during the event with AI coding assistance (agent: [gpu-coder]). Design, research framing and all
scope/architecture decisions were directed by the team; see `docs/PLAN.md` for the decision log. The
post-quantum primitive uses Ethereum's `lean-pq-bindings` as a documented public dependency.
