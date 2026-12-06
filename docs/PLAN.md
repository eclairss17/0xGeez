# 0xGeez build plan

Deadline: code complete Dec 5 morning (UTC); round-1 submission (live link, public repo, 2-4 min video, form) by end of Dec 5; live judging Dec 6 17:30 EST.

Track: Hedera, Smartest DeFi Agent. Categories: Security, Wallets/Payments, AI, ZK, DeFi.

## Pitch
AI agents sign millions of payments; post-quantum signatures are 2-8 KB and cost ~150k+ gas each to verify; the lattice scheme the industry planned to migrate to (ML-DSA) lost confidence on Nov 30 (Anthropic lattice papers, CIRG Statement 1). 0xGeez agents (1) sign with hash-based WOTS+/XMSS, (2) batch endorsements through a fraud-provable aggregation pool that uses HCS for data availability, (3) pay through request-bound escrow that refunds cheating merchants by fraud proof, and (4) run a deterministic guardian that decides routing, migration, key rotation and treasury moves, logging every decision to HCS.

## Done (commits 1-10, local, not pushed)
- contracts/src/WotsVerifier.sol: WOTS+ (n=32,w=16,len=67) keccak, RFC 6962 0x00/0x01 prefixes, leaf bitmap. ~108k gas median (bench/results/gas-wots.json).
- contracts/test: fuzz (forgery, bit flip, cross-leaf, reuse, path length, oob) 1000 runs; CrossLang test: TS signatures verify on-chain.
- contracts/src/IAggregationPool.sol, IEscrow.sol (interfaces).
- agent/src/crypto/wots.ts, xmss.ts (signer, keygen, master-seed compaction); agent/src/guardian/types.ts, policy.ts (stub); agent/src/evidence/grade.ts (stub); agent/src/keygen.ts.
- bench/leanagg: leanVM aggregation harness; bench/results: ~195 signatures/s into a near-constant ~163–197 KB proof (N=16→512), decode+verify 16–19 ms, break-even ≈73 sigs (AVX2; bench/results/leanvm.json, docs/BENCHMARKS.md).

## Design decisions (fixed)
- leanVM proof (165-190 KB, Poseidon/KoalaBear) cannot be verified on Hedera. On-chain enforcement uses keccak WOTS+. Aggregator posts a 32-byte claims root per batch; full signatures go to HCS (data availability). Anyone can challenge a claim by submitting its signature + inclusion proof; invalid -> aggregator bond slashed. leanVM aggregate is the watcher-side validity check and the EIP-8288 migration path.
- Vault/escrow contract holds funds (Hedera v2 security model: contracts move only their own balance).
- Guardian transitions are pure functions; LLM narration only. ALERT exits only via authorized human reset (TLC found the deadlock).
- Migration requires CIRG-grade or Lean-checked lowering verdict AND one independent corroboration. Real Nov 30 CIRG statement => no migration (practical=false). Simulated downgrade => migration. Simulated inputs labeled.
- Batch only above measured break-even or on deadline.

## Remaining work (priority order)
P0 = required for round 1.
1. P0 Escrow.sol: lock (merchant ECDSA-signed price commitment), releaseDirect (WOTS endorsement over payment id), releaseViaBatch (finalized pool claim), proveSubstitution (I3), proveOvercharge (I2), merchant bond + slash, deadline refund. Foundry tests incl. invariant: funds conserved, no double release.
2. P0 AggregationPool.sol: bond, postBatch, challenge (claim + RFC 6962 inclusion + WOTS sig -> verifier), finalize after window, isClaimFinal. Tests.
3. P0 agent/keystore: crash-safe leaf reservation (write-ahead log, fsync, reserve-then-sign), rotation at 10% margin. Crash test.
4. P0 agent/guardian/policy.ts + tests (all rules, cooldown, reset); spec/Guardian.tla + cfg, TLC passes (no deadlock, cooldown respected).
5. P0 agent/evidence: grader + fixtures (real CIRG Statement 1 summary, simulated downgrade labeled SIMULATED).
6. P0 agent/aggregator: collect endorsements, Merkle root (RFC 6962), post to pool, publish sigs to HCS (fallback: contract events if gRPC-web paid tx fails).
7. P0 agent/swarm: N agents + honest/substituting/overcharging merchants; scenario script running the full loop on testnet; writes dashboard/data/*.json.
8. P0 deploy scripts (Hashio JSON-RPC, chain 296) + deployments/testnet.json.
9. P0 dashboard: static site (no secrets) reading mirror node + data JSON: gas per payment direct vs pool, guardian state + trace, HashScan links, TESTNET/SIMULATED badges.
10. P0 README (setup, architecture, decision logic, measured numbers, how it's made incl. AI attribution), docs/VIDEO.md script 3:30.
11. P1 bench/gas matrix (batch size vs gas/payment, measured).
12. P2 Bonzo deposit/withdraw treasury action; hypertree.

## Rules
- Commit small and often locally. Never push; the owner pushes.
- No secrets in git. .env is gitignored (testnet-only key).
- Testnet only. Label simulated data.

## Progress (2026-12-04, agent gpu-coder)

All P0 complete, local-only commits (never pushed). Account still unfunded, so everything is built/tested
locally and the deploy + runner scripts run unchanged once funded.

- P0.1 Escrow.sol: lock / releaseDirect (WOTS over the endorsement) / releaseViaBatch / proveSubstitution (I3) / proveOvercharge (I2) / refundExpired + merchant bond & slash. 11 unit + solvency invariant (1000 runs, 500k calls). Real cross-language WOTS release.
- P0.2 AggregationPool.sol: bond / postBatch / challenge (slashes on an invalid committed sig) / finalize / isClaimFinal. Claim leaf binds the signature so an honest aggregator can't be framed. 9 unit + solvency invariant. Shared RFC 6962 claim/Merkle module (agent/src/crypto/merkle.ts), byte-identical, fixture-checked.
- P0.3 keystore: crash-safe leaf reservation (WAL + fsync), rotation at the margin; later generalized to two counters (wots, lean). SIGKILL crash-injection tests for both.
- P0.4 guardian: deterministic 4-state policy + evidence grading; spec/Guardian.tla checked by TLC (no deadlock, no thrash, ALERT always escapable). 12 unit tests.
- P0.5 evidence: provenance-graded feed; real Nov 30 CIRG statement => no migration, SIMULATED corroborated downgrade => migration.
- P0.6 aggregator + data-availability sink (HCS -> events fallback; local writer).
- P0.7 swarm scenarios (honest / substitute / overcharge / cirg_downgrade / aggregator_fraud) over a SimulatedChain + a live ethers/HCS adapter.
- P0.8 deploy.ts (DRY-validated) + deployments/testnet.json (now includes AgentRegistry).
- P0.9 (ownership split): frontend owns dashboard/ UI; this agent owns dashboard/api/ (status, scenario, proof — no Hedera key), agent/src/runner.ts (outbound-only, spend cap, heartbeat, ambient), and dashboard/data/replay.json (SIMULATED fallback). docs/API.md is the contract.
- P0.10 README, docs/VIDEO.md (3:30), docs/RUNNER.md.
- DUAL endorsement: shared digest e (EndorseLib.sol + endorse.ts, cross-lang fixture); leanXMSS wrapper over @kevaundray/lean-pq (verified aggregate/verify works, ~167 KB proof); dual signer + dual-counter keystore; AgentRegistry (wotsRoot + leanPk); watcher (leanVM aggregate/verify, proof sha256 to HCS, guardian ALERT on failure); GET /api/proof/:batchId.

Green: 36 Foundry tests, 49 TypeScript tests, TLC model check, tsc clean.

Known deviations / follow-ups (see completion summary): leanPk lives in AgentRegistry + the DA record
rather than folded into the on-chain claims-root leaf (kept the audited pool/escrow stable); the watcher
is a tested module not yet wired into the runner's per-batch loop; the swarm's aggregator_fraud path
signs demo messages, not e, end-to-end. P1 gas matrix deferred (cut-first).

## Progress addendum (2026-12-04 PM)

- DeFi (Smartest DeFi Agent): `agent/src/defi/` TreasuryAdapter + Bonzo (Aave-v2 WETHGateway) adapter + mock; `treasuryPolicy` (supply idle / withdraw to pay / unwind on MIGRATING / per-action cap -> PQ-endorsed approval on HCS); `treasury_rebalance` scenario in the enum + API.md. Bonzo testnet addresses recorded in deployments `defi`.
- Dual endorsement wired into the batch path: `watcher/dualBatch.ts` `buildAndWatch` dual-signs e, folds WOTS into the on-chain claims batch and leanXMSS into one verified leanVM proof; tampered lean -> watcher fail -> guardian ALERT. Tested with real lean-pq.
- Frugal redeploy: `agent/src/redeploy.ts` (Pool+Escrow only, tinybar minBond, reuses Verifier+Registry), itemized estimate + >=1 HBAR gate + eth_estimateGas-tight gas. `npm run smoke:testnet` alias.
- Live evidence watcher: `agent/src/evidence/watch.ts` (anthropics/formal-math commits + CIRG statements, ETag cache, deterministic mapping, practical=false unless a CIRG statement says otherwise, never simulated). Fixture tests.
- No HBAR spent (held at 3.82). Measured redeploy estimate ~5.0 HBAR. Task 4 (ERC-8004/HCS-14) skipped per the <1h rule; AgentRegistry already provides on-chain agent identity (wotsRoot + leanPk).
