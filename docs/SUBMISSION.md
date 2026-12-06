# Submission — 0xGeez

Draft text for the ETHGlobal submission form. All numbers match [BENCHMARKS.md](./BENCHMARKS.md) (gas on a
local EVM; wall-clock on a shared 8-core box, upper bounds).

## Short description

0xGeez makes **quantum-safe authorization affordable on-chain** for AI-agent payments on Hedera.
Post-quantum signatures are large and costly to verify on-chain, so agents can't realistically use them.
0xGeez authorizes each payment with a hash-based **WOTS+/XMSS** one-time signature the Hedera EVM verifies
in **~108k gas**, then **aggregates** many agents' signatures with a **leanVM** transparent STARK so the
per-signature cost collapses (**62× cheaper at a batch of 64**). A deterministic, TLA+-model-checked
**guardian** decides when to migrate signature schemes on provenance-graded evidence. Escrow, merchant
bonds and fraud proofs carry the payments but are standard building blocks, not the contribution.

## 3 headline numbers

1. **~108k gas** to verify a post-quantum WOTS+/XMSS signature on-chain and burn its one-time leaf
   (h=10, median over 1,000 random messages). [`gas-wots.json`](../bench/results/gas-wots.json)
2. **62× lower** per-signature authorization gas at a batch of 64 (up to ~997× at 1024), via leanVM
   aggregation. [`cost-curve.json`](../bench/results/cost-curve.json)
3. **~195 signatures/s** aggregated into one **163–197 KB** near-constant proof, verified in **16–19 ms**.
   [`leanvm.json`](../bench/results/leanvm.json)

## What's new

Five contributions, with prior art and honest limits in [NOVELTY.md](./NOVELTY.md): (1) on-chain
post-quantum authorization at ~108k gas; (2) leanVM aggregation of agent signatures (byte break-even ≈73,
gas break-even N=2 authorize / N=4 settle); (3) dual endorsement over one digest (WOTS+ on-chain +
leanXMSS aggregated, 112 ms/payment); (4) a crypto-agility guardian (4 states, TLC-checked — the real Nov
30 CIRG statement triggers **no** migration, a simulated downgrade migrates to leanSPHINCS as a logged
decision); (5) safe stateful keys (SIGKILL-tested leaf store, no reuse; 32-byte seed vs a 2.19 MB per-leaf
store, 68,608× at h=10). To our knowledge these are not available together elsewhere; we do not claim to
be first.

## How it's made

- **Contracts** (Solidity/Foundry): `WotsVerifier` (keccak WOTS+/XMSS + on-chain used-leaf bitmap),
  `Escrow` (request-bound, fraud proofs), `AggregationPool` (optimistic, bond + slash), `AgentRegistry`.
- **Agent** (TypeScript): signer and master-seed key compaction, crash-safe keystore, dual signer,
  leanVM watcher (aggregate + verify, proof SHA-256 to HCS, served at `GET /api/proof/:batchId`), the
  guardian, and a provenance-graded live evidence watcher.
- **leanVM aggregation** via `lean-pq-bindings` (DKKW 2025, Construction 4), pinned revisions, AVX2 build.
- **Spec** (TLA+): the guardian, model-checked by TLC (no deadlock, no thrash, ALERT escapable).
- **Dashboard**: a live view reading the Hedera mirror node.
- Built with **AI coding agents under the author's direction**: the author set the architecture and
  decisions; agents implemented contracts, agent code, benchmarks, dashboard and docs, committing in
  small steps. Every parameter and claim is grounded in code or a cited source; measured numbers are
  reproduced by scripts in `bench/`.

## What's live, and what isn't

- **Live on Hedera testnet:** the honest, substitution, overcharge and aggregator-fraud scenarios settle
  on-chain against Escrow `0.0.11736346` and AggregationPool `0.0.11736345` (`minBond` 0.1 HBAR, confirmed
  on-chain). Decoded transactions, transfers, events, gas and fees: [results/](./results/).
- **Off-chain by design:** the leanVM proof is verified by the watcher, not on-chain (Hedera has no STARK
  verifier); scheme migration to leanSPHINCS is a logged decision, not enforced on-chain.
- **Simulated:** the treasury (Bonzo) deposit — `depositETH` reverts at gas estimation, so no HBAR moves —
  and the migration-triggering downgrade fixture (labelled SIMULATED).

## Links

- Repo README: [../README.md](../README.md)
- What's new: [NOVELTY.md](./NOVELTY.md) · Benchmarks: [BENCHMARKS.md](./BENCHMARKS.md) · Crypto:
  [CRYPTO.md](./CRYPTO.md) · Design: [DESIGN.md](./DESIGN.md) · Security: [SECURITY.md](./SECURITY.md)
- On-chain results: [results/](./results/) · Video script: [VIDEO.md](./VIDEO.md)
- Live demo: _<live link — added at submission>_
- License: MIT
