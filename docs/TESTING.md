# 0xGeez — Testing

What each test suite proves, and the one command to run it. Measured performance is in
[BENCHMARKS.md](./BENCHMARKS.md); this page is about correctness.

All suites are run read-only by the benchmarking harness on a schedule; the latest pass/fail counts,
fuzz-run counts, invariant depth and TLC state count are in the **Test summary** table of
[BENCHMARKS.md](./BENCHMARKS.md).

## Contracts (Solidity / Foundry)

Run from `contracts/` (Foundry via Docker):
```sh
docker run --rm -u $(id -u):$(id -g) -e HOME=/tmp -v "$PWD":/w -w /w ghcr.io/foundry-rs/foundry:latest "forge test"
```

| Suite | What it proves (one line) |
|---|---|
| `WotsVerifier.t.sol` | A valid WOTS+/XMSS signature verifies and burns its leaf; forgeries, bit-flips, cross-leaf, reused leaves, wrong path length and out-of-range leaves are all rejected (fuzzed). |
| `CrossLang.t.sol` | Signatures produced by the TypeScript signer verify on-chain byte-for-byte against the Solidity verifier. |
| `Escrow.t.sol` | Lock → release (direct and via a finalized batch), expiry refund, and substitution (I3) / overcharge (I2) fraud proofs that refund the agent and slash the merchant bond. |
| `EscrowInvariant.t.sol` | Under random action sequences, escrow funds are conserved and no payment is ever double-released. |
| `AggregationPool.t.sol` | Bond → post root → challenge (a claim with an invalid committed signature slashes the aggregator) → finalize after the window; honest claims cannot be slashed. |
| `PoolInvariant.t.sol` | The pool stays solvent (bonded value is fully accounted) across random action sequences. |

## Agent (TypeScript / Vitest)

Run from `agent/`:
```sh
npm ci && npm test
```

| Suite | What it proves (one line) |
|---|---|
| crypto (wots/xmss/merkle) | The signer, key compaction (one 32-byte master seed) and RFC 6962 Merkle tree match the on-chain encoding. |
| `keystore.test.ts` | Leaf reservation is strictly increasing, rotates at the safety margin, and recovery never rewinds below the WAL high-water mark. |
| keystore crash injection | Across repeated SIGKILLs mid-signing, no leaf is ever handed out twice (per-scheme counters). |
| `guardian.test.ts` | The 4-state machine's transitions match the spec: routing, migration gating, key rotation, and ALERT escapes only on authorized reset. |
| `evidence.test.ts` | Migration fires only on CIRG/Lean-grade corroborated practical evidence; the real Nov 30 CIRG statement does not migrate, a simulated downgrade does. |
| `aggregator.test.ts` | Endorsements fold into a claims root whose inclusion proofs reconstruct on-chain; deterministic. |
| `da.test.ts` | The data-availability sink round-trips and falls back (HCS → contract events) on primary failure. |

## Guardian spec (TLA+ / TLC)

Run from `spec/` (Java 17):
```sh
java -cp tla2tools.jar tlc2.TLC -config Guardian.cfg Guardian.tla
```
Proves, by exhaustive model check: no deadlock, the cooldown prevents migration thrash, and ALERT is
always escapable (an earlier draft had an ALERT deadlock; the spec now requires an authorized reset).

## Cross-language vectors

Regenerate N signing vectors (TS) and verify them on-chain (used by `CrossLang.t.sol`):
```sh
cd agent && npx tsx test/gen-vectors.ts 2000   # writes contracts/test/fixtures/vectors.json
```
Proves the TypeScript and Solidity implementations agree on 2,000 random (leaf, message) signatures.

## Benchmarks' own tests

The gas harness under `bench/gas/` is bench-only and reuses the real contracts unmodified; the leanVM
harness persists each aggregate proof and re-verifies it (with two negative checks). See
[BENCHMARKS.md](./BENCHMARKS.md#reproduce).
