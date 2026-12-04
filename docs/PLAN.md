# 0xGeez build plan

Deadline: code complete Dec 5 morning (UTC); round-1 submission (live link, public repo, 2-4 min video, form) by end of Dec 5; live judging Dec 6 17:30 EST.

Track: Hedera, Smartest DeFi Agent. Categories: Security, Wallets/Payments, AI, ZK, DeFi.

## Pitch
AI agents sign millions of payments; post-quantum signatures are 2-8 KB and cost ~150k+ gas each to verify; the lattice scheme the industry planned to migrate to (ML-DSA) lost confidence on Nov 30 (Anthropic lattice papers, CIRG Statement 1). 0xGeez agents (1) sign with hash-based WOTS+/XMSS, (2) batch endorsements through a fraud-provable aggregation pool that uses HCS for data availability, (3) pay through request-bound escrow that refunds cheating merchants by fraud proof, and (4) run a deterministic guardian that decides routing, migration, key rotation and treasury moves, logging every decision to HCS.

## Done (commits 1-10, local, not pushed)
- contracts/src/WotsVerifier.sol: WOTS+ (n=32,w=16,len=67) keccak, RFC 6962 0x00/0x01 prefixes, leaf bitmap. 147k gas median.
- contracts/test: fuzz (forgery, bit flip, cross-leaf, reuse, path length, oob) 1000 runs; CrossLang test: TS signatures verify on-chain.
- contracts/src/IAggregationPool.sol, IEscrow.sol (interfaces).
- agent/src/crypto/wots.ts, xmss.ts (signer, keygen, master-seed compaction); agent/src/guardian/types.ts, policy.ts (stub); agent/src/evidence/grade.ts (stub); agent/src/keygen.ts.
- bench/leanagg: leanVM aggregation harness; bench/results: 16 sigs 163 KB/9.2 s, 64 sigs 175 KB/22.6 s, 256 sigs 191 KB/77.6 s on 8-core x86. Break-even ~70 sigs.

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
