# 0xGeez — Benchmarks

Every number below comes from a script in [`bench/`](../bench) with a single command to reproduce
(see [Reproduce](#reproduce)); raw JSON + CSV live in [`bench/results/`](../bench/results). Gas is
measured on a local EVM (Foundry 1.10.1 / solc 0.8.28); it is **not** Hedera testnet gas.[^evm]
Wall-clock timings were taken on a shared 8-core box and are **upper bounds under contention**.[^load]

Machine: AMD EPYC 7R13, 8 vCPU, 15 GiB. Tool/commit provenance: [`bench/results/env.json`](../bench/results/env.json).

## Headline numbers

| # | Claim | Raw data |
|---|-------|----------|
| 1 | A post-quantum signature is verified **on-chain in ~108k gas** (median over 1,000 random messages; keccak WOTS+, h=10). | [`gas-wots.json`](../bench/results/gas-wots.json) |
| 2 | Pooling drops per-signature **authorization gas up to ~997×** (170k → ~170 at N=1024; **62× at N=64**). | [`cost-curve.json`](../bench/results/cost-curve.json) |
| 3 | leanVM aggregates **~195 signatures/s** into one **near-constant ~163–197 KB proof** (N=16→512); decode+verify **16–19 ms**; break-even **≈73 sigs**. | [`leanvm.json`](../bench/results/leanvm.json) |
| 4 | Fraud-provable escrow: **direct release 112k / batch release 65k gas**; a cheating merchant is refunded **and slashed in ~73k**. | [`gas-escrow-pool.json`](../bench/results/gas-escrow-pool.json) |
| 5 | One **32-byte master seed** replaces a naive per-leaf key store — **68,608× smaller at height 10** (up to 70M× at height 20). | [`signer.json`](../bench/results/signer.json) |
| 6 | Our on-chain primitive rests **only on keccak pre-image resistance (Grover)** — the one assumption the Nov 30 Module-LWE result does not touch. | [`comparison.json`](../bench/results/comparison.json) |

## 1. On-chain WOTS+ verification gas

1,000 random messages per XMSS height. `verify` is the view path (crypto only); `verifyAndConsume`
adds the used-leaf bitmap write + event. Execution gas is what a calling contract (e.g. `Escrow`)
pays; the tx intrinsic and top-level calldata are reported separately. ([`gas-wots.csv`](../bench/results/gas-wots.csv), samples: [`gas-wots-samples.csv`](../bench/results/gas-wots-samples.csv))

| height | verify median | verifyAndConsume median | p95 | range (min–max) | calldata bytes | calldata std gas | EIP-7623 floor gas | full EOA tx |
|---|---|---|---|---|---|---|---|---|
| 4 | 87,196 | 107,744 | 114,788 | 93,827–121,660 | 2,404 | 37,276 | 93,190 | 166,020 |
| 10 | 87,786 | **108,247** | 116,075 | 95,201–123,033 | 2,596 | 40,264 | 100,660 | 169,511 |
| 16 | 90,096 | 110,491 | 117,450 | 96,575–124,408 | 2,788 | 43,360 | 108,400 | 174,851 |
| 20 | 91,063 | 111,407 | 118,366 | 95,752–125,324 | 2,916 | 45,420 | 113,550 | 177,827 |

The full EOA transaction bills the **standard** calldata path (intrinsic 21k + std calldata + exec),
not the EIP-7623 floor, because execution is large enough that the floor does not bind.[^gasreport]

## 2. Per-payment cost curve: direct vs pooled

Derived from Measures 1 & 3. Two metrics ([`cost-curve.csv`](../bench/results/cost-curve.csv)):
**(A) per-signature authorization** — direct verify tx vs the pooled amortized cost of getting a claim
onto a finalized root (the signature itself goes to HCS, verified on-chain only on challenge); and
**(B) full per-payment settlement** — a direct `releaseDirect` tx vs a pooled `releaseViaBatch` tx plus
the amortized batch posting.

| N | authorize /sig (pool) | authorize reduction | settle /payment (pool) | settle saving | on-chain bytes/payment | bytes compression |
|---|---|---|---|---|---|---|
| 1 | 174,036 | 1× | 261,938 | −51% | 32 | 77× |
| 16 | 10,877 | 15.6× | 100,827 | 42% | 130 | 19× |
| 64 | 2,719 | **62×** | 93,693 | 46% | 193 | 13× |
| 256 | 680 | 249× | 92,678 | 47% | 256 | 10× |
| 1024 | 170 | **997×** | 93,192 | 46% | 320 | 8× |

Authorization break-even **N=2**; full-settlement break-even **N=4**. Direct costs 173,422 gas/payment.
([Chart](../bench/results/charts/gas-per-signature.svg), [compression chart](../bench/results/charts/compression.svg))

## 3. Escrow + pool function gas

Controlled inputs; a real height-6 tree backs direct releases (so `releaseDirect` carries the WOTS+
digit distribution). ([`gas-escrow-pool.csv`](../bench/results/gas-escrow-pool.csv))

| function | contract | median gas | n |
|---|---|---|---|
| lock | Escrow | 180,006 | 40 |
| releaseDirect | Escrow | 112,037 | 40 |
| releaseViaBatch | Escrow | 65,174 | 5 |
| proveSubstitution (I3) | Escrow | 73,249 | 5 |
| proveOvercharge (I2) | Escrow | 73,101 | 5 |
| refundExpired | Escrow | 50,763 | 5 |
| bondMerchant | Escrow | 78,980 | 1 |
| postBatch | AggregationPool | 100,056 | 5 |
| challenge | AggregationPool | 172,119 | 5 |
| finalize | AggregationPool | 30,572 | 5 |
| bond | AggregationPool | 77,440 | 1 |

## 4. Signer throughput, latency, key compaction

WOTS+/XMSS signer (`agent/src/crypto`), byte-identical to the on-chain verifier. ([`signer.json`](../bench/results/signer.json))

- Sign **53.5 ops/s** (18.68 ms), verify **54.5 ops/s**.[^load]
- Keygen vs height (builds 2^h real leaves): h4 0.63 s, h8 9.4 s, h10 37.5 s. Heights 12/16/20 are
  size-only (pure-JS keygen is infeasible in benchmark time; keygen is ~linear in leaf count).
- **Key storage compaction** (exact, construction-derived): one 32-byte master seed vs a naive per-leaf
  secret store — **68,608× at h=10** (2.19 MB → 32 B), 70,254,592× at h=20. The cached Merkle tree is
  65,504 B at h=10 (a 33× middle ground).

## 5. leanVM aggregation (verifiable)

leanXMSS via `lean_pq` (rev 0514694): 2,404-byte signature, 32-byte public key. Built with the
AVX2+PCLMULQDQ binary-field kernels the bindings require.[^avx2] ([`leanvm.csv`](../bench/results/leanvm.csv),
[chart](../bench/results/charts/leanvm-proofsize.svg))

| N | raw sig bytes | proof bytes | compression | aggregate median | agg throughput | decode+verify | verified |
|---|---|---|---|---|---|---|---|
| 16 | 38,464 | 162,960 | 0.24× | 202 ms | 79 sig/s | 16.3 ms | 16/16 |
| 64 | 153,856 | 174,060 | 0.88× | 411 ms | 156 sig/s | 18.4 ms | 64/64 |
| 128 | 307,712 | 175,992 | 1.75× | 728 ms | 176 sig/s | 18.0 ms | 128/128 |
| 256 | 615,424 | 189,744 | 3.24× | 1,326 ms | 193 sig/s | 18.9 ms | 256/256 |
| 512 | 1,230,848 | 196,916 | **6.25×** | 2,627 ms | **195 sig/s** | 18.7 ms | 512/512 |

- **Break-even ≈73 signatures** (proof first beats raw signatures between N=64 and N=128).
- **Verifiable evidence:** the N=16 and N=64 proofs are committed ([`bench/results/proofs/`](../bench/results/proofs)) with their claims and sha256 ([`leanvm.json`](../bench/results/leanvm.json) → `runs[].proof_sha256`). The `verify` subcommand re-decodes each proof and runs two negative checks — flipping one proof byte and changing one claim's message both **fail as expected** ([`leanvm-verify.json`](../bench/results/leanvm-verify.json)).
- Signing: **93.6 ms/sig (10.7/s)**; verify 0.071 ms/sig (14,000/s); keygen 10.7 s/key.[^avx2]

## 6. Winternitz parameter sweep (w ∈ {4,16,256})

Signature size vs on-chain verification hashes ([`gas-wsweep.csv`](../bench/results/gas-wsweep.csv),
[chart](../bench/results/charts/wsweep.svg)). `avg chain-walk hashes` is the implementation-independent
driver of gas.[^wsweep]

| w | len | signature bytes | avg chain-walk hashes | signature calldata (std gas) |
|---|---|---|---|---|
| 4 | 133 | 4,256 | ~200 | 68,096 |
| **16** (shipped) | 67 | 2,144 | ~502 | 34,304 |
| 256 | 34 | 1,088 | ~4,335 | 17,408 |

**Recommendation: w=16.** w=4 cuts hashes ~2.5× but doubles the signature (and its calldata); w=256
shrinks the signature 2× but needs ~8.6× more hashes, so verification gas explodes. w=16 keeps both
execution and calldata moderate.

## 7. Guardian + keystore

([`guardian-keystore.json`](../bench/results/guardian-keystore.json)) The guardian `step()` is a pure
function: **11.4M decisions/s** (87 ns/decision). The keystore reserve is fsync-bound:[^load]

- Single-counter reserve: **8.44 ms median** (3 fsyncs; 118 reserves/s).
- Two-counter reserve (dual endorsement, one leaf store per scheme): 17.0 ms median (6 fsyncs; 58/s).
- Crash recovery (reopen + WAL scan, 2,000 entries): **1.28 ms median** (2.53 ms max).

## 8. Dual-endorsement signing

Each payment is signed over the same 32-byte digest with keccak WOTS+ (on-chain) **and** leanXMSS
(aggregated off-chain) ([`dual-sign.json`](../bench/results/dual-sign.json)): **112 ms/payment
(8.9/s)**, bottlenecked by leanXMSS (5× slower than WOTS+ alone).[^load]

## 10. Reed-Solomon rate sweep (leanVM proof size vs prove time)

The leanVM proof's Reed-Solomon blowup exponent `LOG_INV_RATE` trades proof size against proving
time (verification is ~constant). Upstream hard-codes rate 2; this sweep uses a bench-only patched
copy of the bindings.[^rspatch] ([`rs-sweep.csv`](../bench/results/rs-sweep.csv))

| rate | N=256 proof | N=256 prove | N=256 verify | N=64 proof | N=64 prove |
|---|---|---|---|---|---|
| 1 | 264,512 | 1,202 ms | 21.4 ms | 247,524 | 498 ms |
| 2 (shipped) | 189,744 | 1,474 ms | 18.7 ms | 174,060 | 446 ms |
| 3 | 162,732 | 2,150 ms | 17.8 ms | 146,348 | 606 ms |
| 4 | 148,000 | 2,968 ms | 17.5 ms | 132,352 | 932 ms |

Rate 4 gives a **44% smaller proof than rate 1** but **~2.5× slower proving**; verification is flat.
Rate 2 (shipped) is a reasonable middle; rate 3–4 is worth it when the ~190 KB proof must shrink and
prove time is not the bottleneck.

## 9. Comparison to other schemes

MEASURED = reproduced here; CITED = primary source (sizes from the standard).[^cited] Quantum column
names the hardness a quantum attacker must break; the Nov 30 2026 Anthropic Module-LWE result (CIRG
Statement 1: galactic, **not** practical) lowers confidence in structured-lattice schemes only.
([`comparison.json`](../bench/results/comparison.json))

| scheme | family | sig B | pk B | on-chain verify | quantum assumption | status |
|---|---|---|---|---|---|---|
| **0xGeez keccak WOTS+/XMSS** | hash | 2,471 | 64 | **108k exec / 170k tx** | keccak pre-image (Grover) | MEASURED |
| 0xGeez leanXMSS (aggregated) | hash | 2,404 | 32 | off-chain; ~190 KB proof, 18–22 ms | keccak pre-image (Grover) | MEASURED |
| ECDSA secp256k1 (ecrecover) | EC | 65 | 33 | **3,275** | ECDLP — Shor-broken | MEASURED |
| Ed25519 (Hedera HIP-632) | EC | 64 | 32 | system contract | ECDLP — Shor-broken | CITED |
| ML-DSA-44 (FIPS 204) | lattice | 2,420 | 1,312 | — | Module-LWE — confidence lowered Nov 30 | CITED |
| ML-DSA-65 (FIPS 204) | lattice | 3,309 | 1,952 | — | Module-LWE — confidence lowered Nov 30 | CITED |
| Falcon-512 (FN-DSA) | lattice | 666 | 897 | — | NTRU | CITED |
| SLH-DSA-128f / SPHINCS+ (FIPS 205) | hash | 17,088 | 32 | — | hash pre-image (Grover) | CITED |

Takeaway: lattice schemes have smaller keys/signatures but carry the assumption whose long-term
confidence just dropped, and have no verified cheap EVM verifier. Our hash-based primitive verifies in
~108k gas today and depends only on keccak.

## Test summary

Periodic read-only full-suite run (commit 7803539). ([`test-summary.json`](../bench/results/test-summary.json), method: [TESTING.md](./TESTING.md))

| suite | result | detail |
|---|---|---|
| contracts (Foundry) | **36/36 pass** | fuzz 1,000 runs; Escrow + Pool solvency invariants |
| agent (Vitest) | **52/52 pass** (12 files) | incl. SIGKILL crash injection (both counters) + real leanVM aggregate/verify round-trip |
| guardian spec (TLC) | **no error** | 10 distinct states; no deadlock; no thrash; ALERT escapable |
| cross-language vectors | **2,000/2,000 verify on-chain** | TS signer vs Solidity verifier |
| keystore crash injection | **no leaf reused** | across repeated SIGKILLs |

## Reproduce

Everything, from a clean checkout at the repo root:

```sh
bash bench/run-all.sh
```

Individual measures (gas is deterministic; wall-clock measures want `load < 2`):

```sh
bash bench/measure/forge.sh bench/gas "forge test --match-contract WotsGasTest"   && node bench/measure/gas-merge.mjs        # Measure 1
node bench/measure/cost-curve.mjs                                                                                            # Measure 2
bash bench/measure/forge.sh bench/gas "forge test --match-contract EscrowPoolGasTest" && node bench/measure/gas-escrow-merge.mjs  # Measure 3
bash bench/measure/signer.sh                                                                                                 # Measure 4
SAMPLES=3 KEYS=4 bash bench/measure/leanvm.sh 16 32 64 128 256 512                                                           # Measure 5
bash bench/measure/forge.sh bench/gas "forge test --match-contract WotsWSweepTest" && node bench/measure/wsweep-merge.mjs    # Measure 6
bash bench/measure/agent-timing.sh                                                                                           # Measure 7
node bench/measure/charts.mjs                                                                                                # charts
```

---

[^evm]: **Local EVM, not Hedera.** All gas is Foundry/revm opcode gas, not Hedera's fee schedule (Hedera removed its minimum-gas floor in HIP-1249, and prices in USD). Treat gas as EVM-indicative and relative; a Hedera testnet cross-check is deferred until `deployments/testnet.json` exists and the operator account is funded.
[^load]: **Contention.** The box is shared with two other build agents; load during these runs was ~3–5. CPU-bound wall-clock figures (signer, guardian, dual-sign) are therefore **lower bounds on throughput / upper bounds on latency**; a low-load re-run is pending. Gas and byte sizes are load-independent.
[^gasreport]: The project's `forge --gas-report` reports a `verifyAndConsume` **median of 144,260** (min 59,236, max 215,206) — the source of the README's "147k". That statistic is weighted by Foundry's boundary-value fuzzing (an all-zero message forces ~960 chain hashes → ~215k; an all-0xff message ~45 → ~59k). The ~108k here is the median over **uniformly random** messages (realistic payment ids, ~500 hashes); the full digit-distribution range is ~59k–215k.
[^avx2]: leanVM's binary-field speed needs the bindings' `.cargo/config.toml` (`target-feature=+avx2,+pclmulqdq`, the carry-less-multiply kernels). An earlier `bench/leanagg` build lacked it and was **~54× slower** at an identical proof — the source of the old ~3 sig/s and the README's 9.2 / 22.6 / 77.6 s baseline. The config is now committed; the figures here are that AVX2 build at load ≈2. Proof sizes, break-even and decode/verify are build- and load-independent (always correct).
[^wsweep]: The w-sweep's measured gas comes from a **reference (non-assembly) Solidity** verifier, so its absolute value is ~3–4× the shipped assembly verifier (Measure 1); use it only for the *relative* trade-off. `avg chain-walk hashes` and signature bytes are exact.
[^cited]: `CITED` figures are standardized/stable (FIPS 204/205, RFC 8032) or reported (EIP-8288, leanVM published throughput); their exact primary-source URLs are pending verification (tracked internally). No comparison figure is invented; unknowns are shown as `—`.
[^rspatch]: Upstream `lean_pq` hard-codes `LOG_INV_RATE = 2`; the sweep uses a bench-only patched copy kept outside git under `/local/home/ekleen/0xgeez-internal/lean-pq-patched` (adds `aggregate_with_rate`). Verification is rate-agnostic (the proof carries its own rate). Patch recipe is in the internal report.
