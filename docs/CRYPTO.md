# Cryptography

The exact scheme 0xGeez signs with, verifies on-chain, and aggregates off-chain, with the parameters
and the reason behind each choice. Every construction here is implemented in the repository; code paths
are cited inline. Performance figures (gas, timing, compression) are measured and reported separately in
[BENCHMARKS.md](./BENCHMARKS.md) so this document stays stable while measurements are refined.

## Contents

- [1. What signs, and why hash-based](#1-what-signs-and-why-hash-based)
- [2. WOTS+ one-time signatures](#2-wots-one-time-signatures)
- [3. Tweakable keccak chains and multi-target resistance](#3-tweakable-keccak-chains-and-multi-target-resistance)
- [4. XMSS Merkle tree and RFC 6962 domain separation](#4-xmss-merkle-tree-and-rfc-6962-domain-separation)
- [5. Key compaction from a 32-byte master seed](#5-key-compaction-from-a-32-byte-master-seed)
- [6. Statefulness and the on-chain leaf bitmap](#6-statefulness-and-the-on-chain-leaf-bitmap)
- [7. Sizes](#7-sizes)
- [8. Security level, stated carefully](#8-security-level-stated-carefully)
- [9. leanXMSS / leanSPHINCS and leanVM aggregation](#9-leanxmss--leansphincs-and-leanvm-aggregation)
- [10. What is deliberately not claimed](#10-what-is-deliberately-not-claimed)

---

## 1. What signs, and why hash-based

Every agent payment is authorized by a signature the on-chain contract can check. 0xGeez signs with a
**hash-based** scheme — WOTS+ one-time signatures under an XMSS Merkle tree — rather than a lattice
(ML-DSA) or elliptic-curve (ECDSA/Ed25519) scheme. The reasons are specific:

- **Conservative post-quantum assumption.** Hash-based signatures rest only on the preimage and
  collision resistance of the hash function. They do not depend on the hardness of a structured
  problem such as Module-LWE, whose long-term confidence was the subject of the Nov 30 2026 results
  discussed in [WHY.md](./WHY.md). When the assumption under the scheme the rest of the industry is
  migrating to is in question, the hash-based fallback is the one that does not share that assumption.
- **Cheap on-chain verification with keccak.** The EVM has `keccak256` as a native opcode. Choosing
  keccak as the chain function (instead of SHA-256 or a STARK-friendly hash) keeps a full on-chain
  verification practical. The measured cost is in [BENCHMARKS.md](./BENCHMARKS.md).
- **No proof system on the authorization path.** Verifying a single signature on-chain needs no SNARK,
  no STARK verifier, and no trusted setup — just hashing. That is what lets the fraud-challenge path in
  [DESIGN.md](./DESIGN.md) resolve on Hedera today.

The cost of this choice is that the scheme is **stateful**: each one-time key signs exactly once.
Sections 6 and [DESIGN.md](./DESIGN.md) describe how that state is enforced, on-chain and on the client.

---

## 2. WOTS+ one-time signatures

**Parameters:** `n = 32` bytes (256-bit keccak output), Winternitz `w = 16`, `len = 67` chains, split
`len1 = 64` message digits and `len2 = 3` checksum digits.

Implementation: `agent/src/crypto/wots.ts` (signer) and `contracts/src/WotsVerifier.sol`
(`library Wots`, verifier). The two are byte-identical by construction and checked by the cross-language
test in `contracts/test/CrossLang.t.sol`.

**Message digits (`len1 = 64`).** A 32-byte message is read as 64 base-16 digits (`w = 16`), high nibble
first (`agent/src/crypto/wots.ts::digits`). With `w = 16` each chain covers one nibble, so a 256-bit
message needs exactly 64 message chains. `w = 16` is the balance point the parameter sweep in
[BENCHMARKS.md](./BENCHMARKS.md) examines: a larger `w` means fewer, longer chains (smaller signature,
more hashing to verify); a smaller `w` means more, shorter chains (larger signature, less hashing).

**Checksum digits (`len2 = 3`).** The checksum is `C = Σ (w − 1 − d_i)` over the 64 message digits, i.e.
`Σ (15 − d_i)`. Its maximum is `64 × 15 = 960`, which fits in three base-16 digits (`16^3 = 4096 > 960`),
so `len2 = 3`. The checksum is encoded high-nibble-first as `(C >> 8) & 15`, `(C >> 4) & 15`, `C & 15`
and appended as chains 64, 65, 66. In `contracts/src/WotsVerifier.sol` the same accumulation appears as
`csum := add(csum, sub(15, d))`, and the three checksum nibbles are emitted at `i = 64, 65, 66`.

**Why the checksum.** Forging a signature on a different message requires lowering at least one message
digit (walking a chain *backwards* is infeasible, as it would invert the hash). Lowering a message digit
raises the checksum, which forces lowering a checksum digit — also a backward walk. The checksum makes
every forgeable direction require inverting the hash, which is the WOTS+ security argument.

**Signing** (`wots.ts::sign`): for each chain `i`, walk the keccak chain `d_i` steps forward from the
secret start. **Verifying** (`wots.ts::leafFromSig`, and `Wots.computeRoot` on-chain): continue each
chain the remaining `15 − d_i` steps to the chain end, then hash the 67 chain ends into the leaf (§4).
A valid signature reproduces the committed leaf; a forgery does not.

---

## 3. Tweakable keccak chains and multi-target resistance

**Chain step (71 bytes):**

```
x_{j+1} = keccak256( seed(32) || leaf:u32 || chain:u16 || step:u8 || x_j(32) )
```

Layout in both `agent/src/crypto/wots.ts::chain` and `contracts/src/WotsVerifier.sol::Wots.computeRoot`:
`seed` (32) ‖ `leaf` as big-endian u32 (4) ‖ `chain` index as u16 (2) ‖ `step` index as u8 (1) ‖ current
chain value `x` (32) = **71 bytes**.

Every hash call in the chain is **tweaked** by the key's `seed` and by the position `(leaf, chain, step)`.
No two positions anywhere in the key — across different leaves, different chains, or different steps —
ever evaluate the same keccak input layout for the same value. This is the SPHINCS+ tweakable-hash idea
applied with keccak.

**Why tweaks defeat multi-target attacks.** Without position tweaks, the same hash function would be
reused at every chain step in every leaf of every key. A quantum or classical attacker searching for a
preimage could then attack *all* of those targets at once, and a single hit anywhere would help forge:
the effective work drops by roughly the number of targets. Binding `seed`, `leaf`, `chain` and `step`
into every input makes each step a distinct function. A preimage search must fix one target in advance
and gains nothing from the others, removing the multi-target (and multi-user, via `seed`) speedup. The
security argument in §8 assumes this separation.

---

## 4. XMSS Merkle tree and RFC 6962 domain separation

One WOTS+ key signs once. To authorize many payments from one public key, `2^h` WOTS+ leaves are placed
under a single Merkle root (`agent/src/crypto/xmss.ts::keygen`, height `h = 10` in the current build).

**Leaf hash (RFC 6962 leaf prefix `0x00`):**

```
leafHash = keccak256( 0x00 || seed || leaf:u32 || pk[0..67] )
```

**Inner node hash (RFC 6962 node prefix `0x01`):**

```
node = keccak256( 0x01 || left || right )
```

Both appear identically in `agent/src/crypto/wots.ts` (`leafHash`, `node`), `agent/src/crypto/xmss.ts`,
and `contracts/src/WotsVerifier.sol` (the `0x00` leaf buffer in `computeRoot`, and the `0x01` node fold
at the end of `computeRoot`). A signature carries its leaf index, the 67 chain values, and the height-`h`
authentication path; the verifier recomputes the leaf from the signature and folds it up the path to the
root (`xmss.ts::verify`, `Wots.computeRoot`).

**Why the `0x00` / `0x01` domain separation.** Without distinct prefixes, a leaf hash and an inner-node
hash are drawn from the same keccak image. An attacker could then present an internal node as if it were
a leaf (or vice versa) and build a second valid path to the root — a leaf/node confusion that is a
second-preimage attack on the tree. Prefixing leaves with `0x00` and internal nodes with `0x01` puts the
two into disjoint input spaces, so no hash is valid in both roles. This is exactly the construction RFC
6962 (Certificate Transparency) uses, for the same reason.

---

## 5. Key compaction from a 32-byte master seed

A naive XMSS key stores a secret for every chain of every leaf: `2^h × 67 × 32` bytes (tens of MB at
`h = 10`). 0xGeez stores **one 32-byte master seed** instead and derives every secret chain start with a
PRF (`agent/src/crypto/wots.ts::skChain`):

```
skChain(master, leaf, chain) = keccak256( "0xgeez/sk" || master || leaf:u32 || chain:u16 )
```

The public leaf is then the forward walk of each chain from its derived secret start
(`wots.ts::leafHash`). Consequences:

- **Secret key = 32 bytes** (the master), plus a small leaf counter and write-ahead log (§6). The master
  never leaves a gitignored keys directory; only the public `(seed, root, height)` is published
  (`agent/src/agentKey.ts`).
- The derivation string `"0xgeez/sk"` domain-separates secret-start derivation from every other keccak
  use in the scheme, so a chain value can never collide with a secret start.
- Keygen recomputes the tree from the two seeds on load (`agent/src/agentKey.ts::loadOrCreateAgentKey`),
  trading a one-time compute for near-zero storage.

Note the two independent 32-byte inputs: `seed` is public and tweaks the chain *function* (§3); `master`
is secret and seeds the chain *starts* (this section). They are distinct values with distinct roles.

---

## 6. Statefulness and the on-chain leaf bitmap

Each WOTS+ leaf must sign exactly once; reuse leaks secret chain values and allows forgery. 0xGeez
enforces single-use in two places.

**On-chain (authoritative for settlement).** `contracts/src/WotsVerifier.sol` keeps a bitmap of used
leaves, `mapping(uint256 => uint256) _used`, one bit per leaf packed 256 to a word
(`isUsed(leaf)` tests bit `leaf & 255` of word `leaf >> 8`). `verifyAndConsume` reverts with
`LeafReused(leaf)` if the bit is set, verifies the signature, then sets the bit. Reuse is impossible by
construction at the point of settlement — not by client discipline. The non-consuming `verify` (used by
the aggregation-pool fraud challenge, [DESIGN.md](./DESIGN.md)) does not touch the bitmap.

**On the client (crash-safe reservation).** `agent/src/keystore/leafStore.ts` reserves a leaf durably
*before* the caller signs with it: it appends the leaf to a write-ahead log and `fsync`s before
`reserve()` returns. Recovery takes `nextLeaf = max(persistedState, lastWalLeaf + 1)`, so a crash
between the WAL append and the state write can only ever *skip* a leaf, never hand the same one out
twice. The crash test in `agent/test/crash/` kills the process mid-write and checks no leaf repeats.

**Rotation.** When remaining leaves fall to the configured margin (`leafMarginPct = 10`,
`leafStore.ts::needsRotation` and `agent/src/guardian/policy.ts`), the guardian schedules a key rotation
before the tree is exhausted, keeping a 10% safety reserve.

---

## 7. Sizes

All values are exact and derived from the encodings above (not measured).

| Item | Encoding | Size |
|---|---|---|
| WOTS+ signature body | 67 chains × 32 B | 2,144 B |
| XMSS authentication path (`h = 10`) | 10 × 32 B | 320 B |
| **Serialized signature v1 (`h = 10`)** | `ver:u8 ‖ scheme:u8 ‖ h:u8 ‖ leaf:u32 ‖ 67×32 ‖ 10×32` | **2,471 B** |
| **Public key** | `seed(32) ‖ root(32)` | **64 B** |
| **Secret key (compacted)** | one master seed | 32 B (+ leaf counter + WAL) |
| Leaf preimage | `0x00 ‖ seed ‖ leaf:u32 ‖ 67×32` | 2,181 B |
| leanXMSS signature (lean-pq-bindings) | `xmss::SIGNATURE_LEN` | **2,404 B** |

The 64-byte public key is the headline compaction: a fixed 64 bytes commits to `2^h` one-time keys. The
on-chain verifier stores only `seed`, `root`, `height` plus the used-leaf bitmap.

---

## 8. Security level, stated carefully

The following is the conventional reasoning for hash-based signatures with a 256-bit hash. It is a
design rationale, not a proof, and it assumes keccak256 behaves as a strong tweakable hash with the
position separation of §3.

- **Hash output size.** `n = 32` bytes = 256-bit keccak256 output.
- **Classical.** Preimage and second-preimage resistance scale with the full 256-bit output; collision
  resistance scales with ~128 bits (birthday bound). The WOTS+/XMSS forgery argument (§2, §4) reduces to
  preimage/second-preimage resistance, not collision resistance, on the signing path.
- **Quantum.** Grover search against a 256-bit preimage target gives roughly `2^128` quantum work. So the
  scheme targets on the order of **128-bit security against a quantum adversary**, from Grover applied to
  a 256-bit keccak output. This is the margin that motivates `n = 32` rather than `n = 16`.
- **What the tweaks buy (§3).** The per-position tweaks prevent a multi-target Grover search from
  amortizing across the many hash targets in a key or across many keys, so the `2^128` figure is per
  target rather than divided by the number of targets.

We do not claim a specific "bits of security" number beyond this reasoning, and we do not claim the
scheme is secure against attacks outside the preimage/second-preimage model (for example, a future
structural weakness in keccak).

---

## 9. leanXMSS / leanSPHINCS and leanVM aggregation

The aggregation layer uses Ethereum's lean post-quantum stack through `lean-pq-bindings`
(`bench/leanagg/`, harness `bench/leanagg/src/main.rs`). This is the scheme the Ethereum PQ roadmap
itself targets, which is why it is both our aggregation primitive and our migration path
([DESIGN.md](./DESIGN.md)).

**Pinned revisions (reproducibility):**

- `lean-pq-bindings` rev `051469466187ff870747830484635b552c5e289b` (`bench/leanagg/Cargo.toml`, with the
  `aggregation` feature).
- leanVM rev `283686575c4e81790591d2c6e3ed21c69c0e3bbe` (pinned transitively by the bindings above).

**leanXMSS / leanSPHINCS signatures.** leanXMSS is a hash-based one-time-tree signature in the same
family as our keccak WOTS+/XMSS; its serialized signature is **2,404 bytes** (`xmss::SIGNATURE_LEN`,
recorded as `xmss_sig_len_bytes` in `bench/results/leanvm.json`). leanSPHINCS is the stateless hash-based
alternative in the same bindings. Unlike our on-chain scheme they hash over the KoalaBear field with
Poseidon, which is efficient inside a STARK but expensive in the EVM — the reason they are not the
on-chain enforcement scheme ([DESIGN.md](./DESIGN.md)).

**leanVM recursive aggregation.** `aggregate()` folds many leanXMSS/leanSPHINCS signatures into one
proof, and `Aggregate::from_bytes` decodes *and* verifies it against the claims
(`bench/leanagg/src/main.rs`). Properties, each verified against the bindings:

- **Transparent STARK, no trusted setup.** The aggregate is a STARK. There is no setup ceremony, no
  secret parameters, and no structured reference string. `setup()` in the bindings is purely local work:
  it starts leanVM's prover thread pool and builds the aggregation guest program (the in-proof verifier
  for leanXMSS/leanSPHINCS). It creates no keys and no toxic waste, and runs once per process.
- **`experimental_prover`.** The bindings build with leanVM's `experimental_prover`; per the bindings it
  produces the same proofs as the stable prover.
- **`LOG_INV_RATE = 2`.** The Reed–Solomon blowup exponent is 2, i.e. **code rate 1/4**. The bindings
  accept the range 1–4; a higher value yields a smaller proof and slower proving, trading size against
  speed. We pin 2.
- **Up to 16 children per recursion.** A proof can recursively aggregate up to 16 child aggregates, so
  large batches are built as a recursion tree rather than one flat proof.
- **Construction and security.** The aggregation construction is from Drake, Khovratovich, Kudinov and
  Wagner, *"Hash-Based Multi-Signatures for Post-Quantum Ethereum"*, IACR Communications in Cryptology
  **2(1), 2025**, Construction 4; the bindings cite Theorem 2, under which the aggregate is as
  unforgeable as the underlying one-time signatures.

**Dual endorsement (how leanVM covers the same payments).** Each payment is signed over the same payment
digest `e` twice: once with keccak WOTS+ (tier 1, verified on Hedera) and once with leanXMSS (tier 2).
`e` binds the endorse tag, chain id, escrow, payment id, request digest, amount and nonce, byte-identical
in `agent/src/crypto/endorse.ts` and `contracts/src/EndorseLib.sol`, so the leanVM aggregate attests the
actual payments. `agent/src/crypto/dualSigner.ts` reserves both leaf counters durably, then signs `e`
under both schemes; `agent/src/watcher/dualBatch.ts` folds the WOTS+ half into the on-chain claims batch
and runs the leanXMSS half through `agent/src/watcher/watcher.ts::watchBatch`, which aggregates it into
one recursive STARK (`agent/src/crypto/lean.ts`), verifies it, and emits the proof's SHA-256 for HCS; the
proof bytes are served at `GET /api/proof/:batchId`. _Status: this sign→aggregate→verify path is
implemented and tested end to end against real `lean-pq` (`agent/test/dualBatch.test.ts`,
`agent/test/watcher.test.ts`), and a tampered leanXMSS signature drives the guardian to ALERT. The
payment and fraud scenarios settle on Hedera testnet against the live Escrow (`0.0.11736346`) and
AggregationPool (`0.0.11736345`) contracts (decoded run in [DESIGN.md §4](./DESIGN.md#4-the-two-tier-design)
and `docs/results/`); the posted batch's `proofDigest` is a data-availability commitment, because the
leanVM proof is produced and verified off-chain by the watcher (Hedera has no STARK verifier). See
[DESIGN.md §4](./DESIGN.md#4-the-two-tier-design)._

Measured proof sizes, aggregation time, decode-and-verify time, and the batch-size break-even point are
in [BENCHMARKS.md](./BENCHMARKS.md). They are not restated here so that this document does not drift as
the measurements are extended.

---

## 10. What is deliberately not claimed

- **leanVM's commitment scheme and soundness bits are not stated.** We do not name leanVM's polynomial
  commitment scheme or quote a soundness/security-bit figure, because we have not verified them from the
  leanVM source at the pinned revision. Doing so (cloning leanVM at rev `2836865` and citing file paths)
  is listed as an open item in the internal design notes; until then these numbers are intentionally
  absent rather than guessed.
- The pitch phrasing "ZK-aggregated" refers to the transparent recursive STARK aggregation above, applied
  to the leanXMSS half of each payment's dual endorsement, which is implemented and tested. If the native
  `lean-pq` binding is unavailable (for example on Windows, which `agent/src/crypto/lean.ts` rejects), the
  on-chain claims batch still stands as a plain keccak Merkle batch (see [DESIGN.md](./DESIGN.md)); the
  "ZK" wording applies only to the leanVM path.
