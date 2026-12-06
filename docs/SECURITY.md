# Security

The threat model for 0xGeez: who can attack it, the mechanism that stops each attack, and what is out of
scope. Mechanisms cite the code that implements them. Cryptographic reasoning is in
[CRYPTO.md](./CRYPTO.md); architecture is in [DESIGN.md](./DESIGN.md).

Everything runs on Hedera **testnet**. Inputs that model an event rather than observe one are labelled
**SIMULATED**. This document states known limitations plainly rather than hiding them.

## Contents

- [1. Assets and trust boundaries](#1-assets-and-trust-boundaries)
- [2. Threats and mitigations](#2-threats-and-mitigations)
- [3. Out of scope](#3-out-of-scope)
- [4. Known limitations](#4-known-limitations)

---

## 1. Assets and trust boundaries

**Assets:** HBAR locked in escrow; merchant bonds; aggregator bonds; the integrity of each agent's XMSS
key state (no leaf reused); the correctness of guardian decisions; the audit trail on HCS.

**Trusted:** the deployed contracts and the keccak hash; the Hedera network and its mirror node; the
operator who funds the agent and can reset the guardian from ALERT.

**Untrusted:** merchants, aggregators, challengers, evidence feeds, and anyone who can reach the public
demo. The design assumes these can be adversarial and defends accordingly.

---

## 2. Threats and mitigations

### Cheating merchant (substitution / overcharge)
A merchant takes payment and serves the wrong resource, or charges more than it quoted.
**Stopped by** request-bound escrow with fraud proofs (`contracts/src/Escrow.sol`). The merchant must
post a bond and sign a price commitment bound to the request before any funds lock. Substitution (I3,
`proveSubstitution`) and overcharge (I2, `proveOvercharge`) are refuted on-chain using the merchant's own
signed statements; the agent is refunded and the merchant's bond is slashed to the agent. Cheating costs
the merchant its bond.

### Lying aggregator (invalid claim in a batch)
An aggregator posts a batch root containing a claim whose signature is invalid.
**Stopped by** the optimistic pool's fraud challenge (`contracts/src/AggregationPool.sol::challenge`).
Anyone submits the claim, its RFC 6962 inclusion proof, and the committed signature; the contract
confirms inclusion, confirms the signature matches the committed `sigHash`, and runs the non-consuming
`verify`. An invalid committed signature slashes the aggregator's bond to the challenger. Binding
`sigHash` into the claim leaf prevents a challenger from framing an honest aggregator with a substituted
signature.

### Data withholding
An aggregator posts a root but withholds the signatures, so no one can construct a challenge.
**Stopped by** making availability the aggregator's obligation. Signatures are published to HCS as the
data-availability layer, with contract-events fallback (`agent/src/hedera/dataAvailability.ts`). If the
data is not available during the window, the bond is at risk — withholding is itself the fault, not a way
to escape one.

### Watcher withholding or forging an aggregate proof
Under dual endorsement ([DESIGN.md §4](./DESIGN.md#4-the-two-tier-design)) a leanVM watcher aggregates the
leanXMSS half of each payment and serves the proof. A watcher could withhold the proof, or post a SHA-256
to HCS that does not match the bytes it serves.
**Stopped by / bounded as follows.** The proof's SHA-256 is pinned on HCS, so the bytes served at
`GET /api/proof/:batchId` are verifiable against an immutable commitment — a mismatched or altered proof
is detectable by anyone, not just the operator. A *forged* leanVM proof is rejected on decode: the leanVM
aggregate is verified against the claims when decoded ([CRYPTO.md §9](./CRYPTO.md)), so a proof that does
not attest the claimed endorsements does not verify. In the implementation, the watcher verifies its own
proof before publishing and returns `ok:false` on any failure (`agent/src/watcher/watcher.ts`), which the
runner feeds to the guardian as `aggregateVerifyFailed` → ALERT (rule R3) with a fall back to
per-signature on-chain verification. Crucially, **settlement never depends on the watcher**: money moves
on the tier-1 keccak WOTS+ path, which the Hedera contract verifies itself. A withholding or lying
watcher degrades the tier-2 validity signal and is evidence against that watcher; it cannot cause an
incorrect payment. (Settlement runs on the tier-1 path, live on Hedera testnet; see `docs/results/`.)

### Key mismatch between the two tiers
Dual endorsement signs one payment digest with two different keys (keccak WOTS+ and leanXMSS). An attacker
might try to make the tiers disagree — e.g. aggregate a leanXMSS endorsement over a different digest than
the one tier 1 settled.
**Stopped by** binding both signatures to the *same* payment digest `e` and making tier 1 authoritative.
`e` binds the payment id, request digest, amount and nonce byte-identically in `contracts/src/EndorseLib.sol`
and `agent/src/crypto/endorse.ts`, and `AgentRegistry` records each agent's `(wotsRoot, leanPk)` so a
watcher checks each aggregated claim's leanXMSS key and message against the registered key and the tier-1
payment that actually settled. A leanXMSS endorsement over any other digest is simply not a claim about
that payment, so it cannot stand in for it. The two schemes use independent keys by design; neither can
forge the other, and the shared digest is what ties a matched pair together.

### Leaf reuse (one-time key reused)
Reusing a WOTS+ leaf leaks secret chain values and enables forgery.
**Stopped by** the on-chain used-leaf bitmap (`WotsVerifier.verifyAndConsume` reverts `LeafReused`) as
the authoritative backstop, and by the crash-safe reserve-then-sign WAL keystore on the client
(`agent/src/keystore/leafStore.ts`, crash test in `agent/test/crash/`). Even a client bug cannot settle a
reused leaf, because the contract rejects it.

### Key compromise
An agent's signing key is weakened or broken.
**Partially addressed.** The guardian migrates the signing scheme to a hash-based alternative on
CIRG/Lean-grade, corroborated, practical evidence (`agent/src/guardian/policy.ts`,
`agent/src/evidence/grade.ts`), and rotates keys at the 10% leaf margin. Scheme migration mitigates a
*class-level* weakening of the current scheme. It does not recover a *single* already-stolen master seed;
theft of the gitignored master seed is a key-management concern, out of scope below.

### Evidence spoofing (fake "migrate now" signal)
An attacker injects a feed item to force an unnecessary or malicious migration.
**Stopped by** provenance-graded evidence with a two-source bar (`migrationWarranted`): migration needs a
`lean-checked` or `cirg`-grade verdict that practically lowers confidence in the *current* scheme, plus
an independent corroborating source. A single preprint or social post cannot migrate. Unknown or
malformed items are dropped, not trusted (`feed.ts::grade`). The cooldown (`cooldownMs`) and TLC-checked
`NoThrash` property prevent repeated forced migrations.

### Replay
A captured endorsement or merchant signature is replayed against a different payment.
**Stopped by** domain-separated, context-bound digests. The payment id binds agent, merchant,
`requestDigest`, `maxPrice`, `deadline` and a nonce; the WOTS+ endorsement is over that id and its leaf
is burned on use; merchant commitments are tagged (`PRICE_TAG`/`SERVED_TAG`/`CHARGE_TAG`) and bound to
`block.chainid` and the escrow address, so a signature for one request or chain does not verify for
another. ECDSA recovery rejects malleable (high-`s`) signatures per EIP-2 (`Escrow._recover`).

### Front-running of challenges
An observer sees a pending fraud challenge and races it.
**Low impact by construction.** A challenge is correct or it is not; the reward is the aggregator's bond,
and whoever lands a valid challenge first is paid. There is no state in which front-running turns a valid
challenge into a loss for the honest party — it only changes which honest challenger collects. Settlement
transitions guard against reentrancy (`Escrow.nonReentrant`) and double-processing (state checks on every
path, e.g. `BadState`, `BatchClosed`).

### Griefing the public demo
Someone spams the public "attack console" to drain the demo wallet or wedge the page.
**Stopped by** a fixed, enumerated scenario set (the API rejects anything not in the allowed names),
per-IP rate limiting, and a runner spend cap; the worst case is an empty testnet faucet wallet
(`docs/API.md §2`, `dashboard/api/scenario.ts`). The page holds **no** Hedera key — all signing happens
in the operator's outbound-only runner — and falls back to a labelled **REPLAY** of a real recorded run
if the runner is offline, so the link never exposes a key and never shows a broken page.

---

## 3. Out of scope

- **Master-seed theft / host compromise.** If an attacker reads an agent's gitignored master seed, they
  can sign as that agent until its key is rotated out. Hardware custody and secret management are out of
  scope for this build.
- **Smart-contract formal verification.** The contracts are fuzz- and invariant-tested, not formally
  verified. Only the guardian state machine is model-checked (TLA+/TLC).
- **Hedera network and consensus.** We trust Hedera's aBFT consensus, its mirror node, and HashScan.
- **Mainnet economics and real funds.** Everything is testnet; bond sizes and spend caps are demo
  parameters, not an economic security analysis.
- **Denial of service against Hedera itself**, and congestion/fee-market attacks on the network.
- **The leanVM proof system's internals.** We rely on `lean-pq-bindings` at the pinned revision and do
  not independently audit leanVM's soundness ([CRYPTO.md §10](./CRYPTO.md#10-what-is-deliberately-not-claimed)).
- **Side channels** (timing, power) on the signer.

---

## 4. Known limitations

- **Dual endorsement settles on testnet.** The full path is implemented and tested end to end against
  real `lean-pq` — the shared digest `e` (`EndorseLib.sol` / `endorse.ts`, byte-identical, cross-language
  fixture), `DualSigner` (both leaf counters reserved before either signature), `dualBatch.ts::buildAndWatch`
  (WOTS+ → claims batch, leanXMSS → leanVM aggregate+verify → proof SHA-256 for HCS, bytes at
  `GET /api/proof/:batchId`), `AgentRegistry`, and a tampered leanXMSS signature driving the guardian to
  ALERT (`agent/test/dualBatch.test.ts`, `watcher.test.ts`). The honest, substitution, overcharge and
  aggregator-fraud scenarios settle on-chain against the live Escrow (`0.0.11736346`) and AggregationPool
  (`0.0.11736345`) contracts (`minBond` 0.1 HBAR, confirmed on-chain; decoded run in `docs/results/`). The
  posted batch's `proofDigest` is a data-availability commitment, not a posted leanVM proof: Hedera has no
  STARK verifier, so the leanVM proof stays an off-chain watcher artifact. Settlement rests on the tier-1
  keccak WOTS+ path ([DESIGN.md §4](./DESIGN.md#4-the-two-tier-design)).
- **Gas in BENCHMARKS.md is measured on a local EVM**, not Hedera's fee schedule; treat it as
  EVM-indicative. The testnet run in `docs/results/` reports the actual on-chain `gas_used` and HBAR fees
  for each settled transaction.
- **On-chain data availability via HCS is not yet exercised.** The HCS topic IDs are not provisioned
  (`deployments/testnet.json` `hcs` is null), so DA publishing to HCS has not run on-chain; the settled
  fraud scenarios do not depend on it, and the contract-events fallback exists for when it is enabled.
- **Scheme migration is class-level**, not per-key recovery (see Key compromise above).
- **Security-bit claims are bounded.** We state the Grover-based reasoning for the hash-based scheme
  ([CRYPTO.md §8](./CRYPTO.md#8-security-level-stated-carefully)) and no more; we do not quote leanVM
  soundness bits.
- **Demo parameters are not production values.** Challenge windows, bond minimums and the leaf height
  (`h = 10`, ~1,024 one-time signatures per key epoch) are sized for a testnet demo.
- **Guardian-gated treasury action: tested offline; live settlement shares the on-chain gate.** The
  `treasury_rebalance` scenario supplies idle escrow funds on NORMAL and unwinds on MIGRATING, deciding via
  the pure `decideTreasury` policy (`agent/src/defi/treasuryPolicy.ts`) and executing through a Bonzo
  (WETHGateway) adapter on LIVE / a mock under SIMULATED; an above-cap withdrawal needs a WOTS-endorsed
  approval recorded on HCS. It is a bounded, enumerated scenario (capped, rate-limited), not a free-form
  spend, and the guardian's model-checked `step()` is unchanged (it does not emit a treasury action). The
  deposit is currently **simulated**: Bonzo's `depositETH` reverts at gas estimation, so the mock adapter
  runs and no HBAR is sent (`docs/results/treasury.md`).
- **Live evidence watcher is real.** `agent/src/evidence/watch.ts` polls the actual feeds
  (`anthropics/formal-math`, `cirg.org`) into the grader, ETag-cached. It treats fetched content as
  untrusted: provenance is assigned by deterministic rules, `practical` defaults to false and is set true
  only when a CIRG statement's own text asserts a practical (non-galactic) result, and it never emits
  `simulated:true` nor reads the SIMULATED fixtures — so a live feed alone cannot clear the migration bar.
  The simulated downgrade stays confined to the `cirg_downgrade` scenario and labelled
  ([DESIGN.md §8](./DESIGN.md#8-evidence-grading)).
