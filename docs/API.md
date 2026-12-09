# 0xGeez API & data contract

This is the contract between the **dashboard** (`dashboard/`, owned by the frontend) and the backend
(`dashboard/api/` serverless functions + `agent/src/runner.ts`, owned by the agent team). Shapes here
are stable; if one must change, it changes here first.

Conventions: all hashes/addresses are `0x`-prefixed lowercase hex. Times are epoch **milliseconds**
(`number`) unless the field name ends in `Iso`. Token amounts are **tinybar** as decimal **strings**
(HBAR = tinybar / 1e8). Everything is Hedera **testnet**. Modelled values are flagged `simulated: true`.

---

## 1. `GET /api/status`

No body. Returns the runner's liveness and the queue. Safe to poll every 3–5 s.

```jsonc
{
  "network": "hedera-testnet",
  "serverTimeMs": 1765000000000,
  "runner": {
    "online": true,              // false once the heartbeat is older than 3 min
    "lastHeartbeatMs": 1764999970000,  // null if never seen
    "ageMs": 30000,              // serverTimeMs - lastHeartbeatMs, or null
    "spentTinybar": "41230000",  // cumulative spend this runner session
    "capTinybar": "500000000"    // spend cap; runner stops paying when reached
  },
  "queue": { "depth": 2, "processingId": "job_8f...a1" }, // processingId null when idle
  "mode": "live",                // "live" when runner.online, else "replay"
  "replay": false,               // convenience: mode === "replay"
  "kvConfigured": true           // false when Upstash env vars are absent (see below)
}
```

Behaviour:
- `runner.online` is `ageMs <= 180000` (3 min). When false, the page switches to REPLAY (§4), so a dead
  runner greys LIVE out within ~3 minutes instead of 15.
- **REPLAY is the default; LIVE is opt-in and only active while `runner.online`.** REPLAY never touches the
  queue — only a LIVE scenario click reaches `POST /api/scenario` (§2). The dashboard disables the scenario
  buttons whenever the runner is offline.
- When `kvConfigured` is `false` the API runs an in-memory no-op: `queue.depth` is `0`,
  `runner.online` is `false`, `mode` is `"replay"`. The dashboard should show REPLAY.
- Always `200`. Transport/cold-start failures are the only non-200s; treat any non-200 as REPLAY.

---

## 2. `POST /api/scenario`

Enqueues one scenario for the runner. Body:

```jsonc
{ "scenario": "honest" }
```

`scenario` MUST be one of exactly (anything else → `400`):

| value | what the runner does | expected on-chain outcome |
|---|---|---|
| `honest` | agent pays, merchant delivers, agent releases | escrow **Released** |
| `substitute` | merchant serves the wrong resource | fraud proof → **Refunded** (I3), bond slashed |
| `overcharge` | merchant charges above its commitment | fraud proof → **Refunded** (I2), bond slashed |
| `cirg_downgrade` | feed a **SIMULATED** corroborated downgrade of the current scheme | guardian → `MIGRATING`, rotate keys |
| `aggregator_fraud` | aggregator posts a batch with one invalid claim | challenge → aggregator **slashed** |
| `treasury_rebalance` | supply idle HBAR to Bonzo, then unwind on a simulated downgrade | treasury **deposit** then **withdraw** (above-cap withdraw needs a PQ-endorsed approval on HCS) |

Responses:

```jsonc
// 202 Accepted
{ "accepted": true, "id": "job_8f3a...", "scenario": "honest", "queueDepth": 3 }

// 400 invalid enum
{ "accepted": false, "error": "invalid_scenario", "allowed": ["honest","substitute","overcharge","cirg_downgrade","aggregator_fraud","treasury_rebalance"] }

// 429 per-IP rate limit (default: 1 / 10 s, burst 6 / min)
{ "accepted": false, "error": "rate_limited", "retryAfterMs": 7000 }

// 503 runner offline / KV not configured (job not enqueued)
{ "accepted": false, "error": "runner_offline" }
```

The API holds **no Hedera key** and never signs or sends a transaction. It only validates the enum,
rate-limits per IP, and pushes a job onto the queue. All chain work happens in the runner (§3).

---

## 3. Runner (`agent/src/runner.ts`)

Outbound-only (no listening socket). It: polls the queue every ~3 s, runs the scenario against Hedera
testnet, appends a heartbeat to the HCS heartbeat topic every 60 s (and updates `status`), enforces the
spend cap, and runs an ambient swarm round every ~10 min. It writes the live run to
`dashboard/data/live.json` (same schema as `replay.json`, §4) and per-batch DA files `batch-*.json` (§5).
Run with `npm run runner` (see `docs/RUNNER.md`).

---

## 4. `dashboard/data/replay.json` (and `live.json`)

A recorded run the page plays when the runner is offline. `live.json` is the same shape, written by the
runner for the current run. Both are static files served from `dashboard/data/`.

```jsonc
{
  "label": "REPLAY",                 // "REPLAY" for replay.json, "LIVE" for live.json
  "recordedAtIso": "2026-12-05T08:00:00Z",
  "network": "hedera-testnet",
  "deployments": { /* copy of deployments/testnet.json .contracts + .hcs, §6 */ },
  "gas": {
    "direct": { "perPaymentGas": 190000, "samples": 20 },
    "pool":   { "perPaymentGas": 4200, "batchSize": 64, "samples": 20 }
  },
  "events": [ /* RunEvent[], in time order */ ]
}
```

`RunEvent` (the per-step trace the dashboard renders; emitted live and recorded in replay):

```jsonc
{
  "t": 1230,                        // ms since run start
  "kind": "release-direct",         // see kinds below
  "scenario": "honest",
  "simulated": false,               // true for cirg_downgrade inputs and any modelled number
  "guardianState": "NORMAL",        // NORMAL | AGGREGATING | MIGRATING | ALERT
  "rule": null,                     // guardian rule id (e.g. "R2:migrate") when kind === "guardian", else null
  "txId": "0.0.1234@1765.000",      // Hedera tx id OR 0x EVM tx hash; null if off-chain/modelled
  "hashscan": "https://hashscan.io/testnet/transaction/0.0.1234@1765.000", // null if txId null
  "summary": "agent released payment to merchant",
  "detail": {}                      // kind-specific, optional
}
```

`kind` ∈ `sign | lock | release-direct | release-batch | batch-post | challenge | slash | refund | treasury |
guardian | migrate | rotate | heartbeat`.

The page: if `GET /api/status` has `replay: true` (or any non-200), load `replay.json`, render its
`events` as the trace, show the **REPLAY** badge, and disable the scenario buttons. Otherwise load
`live.json`, render live, and enable buttons.

---

## 5. `dashboard/data/batch-<root12>.json` (data availability + verify panel)

One file per posted batch (`<root12>` = first 12 hex chars of the claims root). Backs the
"verify in your browser" panel. Shape is the aggregator's `Batch`:

```jsonc
{
  "claimsRoot": "0x4fb47fe97011...",
  "count": 5,
  "treeSize": 8,
  "proofDigest": "0x...",           // DA commitment over the signatures
  "postedAt": 1765000000000,
  "claims": [
    {
      "index": 0,
      "agent": "agent-0",
      "leaf": 1,
      "message": "0x...",           // 32-byte payment id / endorsed message
      "sigHash": "0x...",           // keccak256(sig[0..67] || path)
      "leafHash": "0x...",          // keccak256(0x00 || leaf(32) || message(32) || sigHash(32))
      "claimBytes": "0x...",        // abi.encode(uint256 leaf, bytes32 message, bytes32 sigHash)
      "signatureBytes": "0x...",    // abi.encode(bytes32[67] sig, bytes32[] path)
      "inclusion": ["0x...", "0x...", "0x..."] // RFC 6962 siblings, leaf -> root
    }
  ]
}
```

**Verify panel** — bundle `agent/src/crypto` (`wots.ts`, `xmss.ts`, `merkle.ts`) into the page and
recompute, with no backend:
1. **Signature** valid under the agent key root: decode `signatureBytes` → `(sig, path)`, then
   `xmss.verify(seed, root, message, { leaf, sig, path })` must be `true`. `seed`/`root` come from
   `deployments/testnet.json .agentKey`.
2. **Inclusion** in the posted batch: recompute `node`-folding `leafHash` with `inclusion` by the index
   bits and check it equals `claimsRoot` (same algorithm as `AggregationPool._verifyInclusion`).

Node folding (matches the contract): `node(l,r) = keccak256(0x01 || l || r)`; at height `h`, if
`(index >> h) & 1 === 0` the sibling is on the right, else on the left.

---

## 6. `deployments/testnet.json`

Addresses are `null` until the operator funds the account and runs the deploy script; the dashboard must
tolerate `null` (show "not deployed yet").

```jsonc
{
  "network": "hedera-testnet",
  "chainId": 296,
  "jsonRpc": "https://testnet.hashio.io/api",
  "mirrorNode": "https://testnet.mirrornode.hedera.com",
  "explorer": "https://hashscan.io/testnet",
  "deployedAtIso": null,
  "deployer": null,                 // 0x EVM address
  "contracts": {
    "WotsVerifier":    { "address": null, "txHash": null },
    "AggregationPool": { "address": null, "txHash": null },
    "Escrow":          { "address": null, "txHash": null }
  },
  "agentKey": { "scheme": "wots-xmss-keccak", "height": 10, "seed": null, "root": null },
  "hcs": { "heartbeatTopicId": null, "auditTopicId": null, "daTopicId": null } // "0.0.x" when created
}
```

---

## 7. Mirror node (read directly from the browser, no backend)

- Contract event logs: `GET {mirrorNode}/api/v1/contracts/{address}/results/logs?order=desc&limit=25`
- One transaction: `GET {mirrorNode}/api/v1/contracts/results/{transactionIdOrHash}`
- HCS topic messages (heartbeat / audit / DA): `GET {mirrorNode}/api/v1/topics/{topicId}/messages?order=desc&limit=25`
  — message payloads are base64 in `.messages[].message`.
- Account: `GET {mirrorNode}/api/v1/accounts/{evmAddress}`

HashScan links: `{explorer}/transaction/{txId}`, `{explorer}/contract/{address}`, `{explorer}/topic/{topicId}`.

---

## 8. Badges

- **TESTNET** — always on.
- **SIMULATED** — on any event with `simulated: true` (the `cirg_downgrade` input and any modelled gas number).
- **REPLAY** — when `GET /api/status` reports `replay: true` or is unreachable.

---

## 9. Dual endorsement (DA record)

Every payment is endorsed twice over one shared 32-byte digest `e`, so the leanVM proof covers the
actual payments. `e = keccak256(abi.encode(ENDORSE_TAG, chainId, escrow, paymentId, requestDigest, amount, nonce))`
with `ENDORSE_TAG = keccak256("0xgeez/endorse/v1")` — identical in `contracts/src/EndorseLib.sol` and
`agent/src/crypto/endorse.ts`. Each agent registers its two keys in `AgentRegistry` (`wotsRoot`, `leanPk`).

The DA endorsement record published per payment (HCS or the batch-file `claims[]`) carries both
signatures:

```jsonc
{
  "e": "0x...",                 // the endorsement digest
  "agent": "0x...",             // agent EVM address
  "wots": { "leaf": 1, "sig": ["0x...", /* 67 */], "path": ["0x..."] }, // keccak WOTS+, enforced on-chain
  "lean": { "leaf": 1, "publicKey": "0x... (32B)", "sig": "0x... (2404B)" } // leanXMSS, folded by the watcher
}
```

## 10. `GET /api/proof/:batchId`

Returns the leanVM aggregate proof the watcher produced for a batch (stored in KV with a 7-day TTL; only
its sha256 goes to HCS, since HCS messages cap at 1024 B).

```jsonc
// 200
{ "batchId": "42", "proofBase64": "...", "proofSha256": "0x...", "n": 96, "proveMs": 180 }
// 404 { "error": "not_found", "batchId": "42" }   — no proof yet (batch below break-even, or offline)
// 503 { "error": "kv_unconfigured" }
```

Verify in the browser: `Buffer.from(proofBase64,'base64')`, check `sha256` matches, and (optionally)
re-run `Aggregate.fromBytes` from `@kevaundray/lean-pq` against the batch's `(leanPk, e)` claims.

## 11. `dashboard/data/snapshot.json` (roster view)

The flat `events[]` in §4 drives a timeline; the dashboard's roster UI (agents→merchants, per-payment
state, guardian state-machine + trace, evidence feed) reads a **roster snapshot** instead. The runner
and `genReplay` write `dashboard/data/snapshot.json` matching the `Snapshot` type in
`dashboard/src/lib/datasource/types.ts` **1:1** — the agent side owns producing it, so the roster and
evidence are real, not derived.

```jsonc
{
  "status": { "mode": "REPLAY", "online": false, "lastHeartbeatMs": null, "queueDepth": 0, "network": "testnet", "degradedReason": "runner offline — showing a recorded run" },
  "agents": [{ "id": "agent-0", "label": "Agent 0", "scheme": "wots-xmss-keccak", "leavesUsed": 2, "leavesTotal": 64 }],
  "merchants": [{ "id": "m-cheat", "label": "Cheating merchant", "honest": false, "bondTinybar": 10000000 }],
  "payments": [{ "id": "0x…", "agentId": "agent-1", "merchantId": "m-honest", "amountTinybar": 100000, "state": "released", "route": "pool", "leaf": 1, "createdMs": 0, "batchId": "1", "verify": { "seed": "0x…", "root": "0x…", "message": "0x…", "leaf": 1, "sig": ["0x…"], "path": ["0x…"], "pool": { "claimsRoot": "0x…", "index": 0, "proof": ["0x…"] } } }],
  "guardian": { "state": "MIGRATING", "scheme": "wots-xmss-keccak", "rollingGasPerSig": 450000, "pendingSigs": 20, "leavesUsed": 5, "leavesTotal": 64, "trace": [{ "id": "g3", "ts": 0, "from": "AGGREGATING", "to": "MIGRATING", "rule": "R2:migrate", "inputs": {}, "narration": "…", "simulated": true }] },
  "evidence": [{ "id": "…", "source": "cirg", "provenance": "cirg", "scheme": "module-lattice", "direction": "lowers", "practical": false, "summary": "…", "simulated": false }],
  "deployment": { "hcsTopicId": null, "contracts": { "Escrow": "0x…" }, "mirrorBase": "https://testnet.mirrornode.hedera.com" }
}
```

`payments[].verify` bundles are real: the WOTS+ signature verifies with `xmss.verify`, and a pooled
payment's `pool.proof` reconstructs `claimsRoot` by RFC 6962 folding of `claimLeaf(leaf, message, sigHash)`.
The committed file is a **REPLAY** roster; the runner overwrites it with a LIVE one (status `online:true`)
while it runs.

---

## 12. LIVE job tracking — KV `0xgeez:job:<id>` and `GET /api/job/:id`

When a LIVE scenario is clicked, `POST /api/scenario` (§2) enqueues a job with an `id` (`job_<uuid>`).
As the runner executes that job it writes a **job record** to Upstash under `0xgeez:job:<id>` (TTL ~1 day),
updating it **after every step** so the dashboard can poll the job to a live progress view. The record is
derived entirely from the real Hedera receipt + mirror node — nothing is hard-coded.

`GET /api/job/:id` returns the record (read-only; see §14). Poll it every 1–2 s while a LIVE job runs.

```jsonc
// 200 — JobRecord
{
  "id": "job_8f3a-...",
  "scenario": "honest",                 // the §2 enum
  "status": "running",                  // queued | running | done | failed
  "startedMs": 1765000000000,
  "updatedMs": 1765000004200,
  "error": null,                        // set (decoded) when status === "failed"
  "steps": [
    {
      "label": "agent escrowed the payment (lock)",
      "kind": "lock",                   // RunEvent kind — the frontend maps progress on this
      "fn": "lock",                     // contract function, or "" for off-chain steps (sign/guardian)
      "status": "confirmed",            // pending | confirmed | failed  — confirmed ONLY after receipt SUCCESS
      "txId": "0x…",                    // 0x EVM tx hash (same field name as live.json/replay.json); null off-chain
      "hashscan": "https://hashscan.io/testnet/transaction/0x…", // null if txId null
      "from": "0x…",                    // actual HBAR-movement sender from the mirror actions (escrow on a release/refund), else the tx-level sender
      "to": "0x…",                      // actual HBAR-movement recipient (merchant on a release, agent on a prove*), else the contract
      "amountTinybar": "100000000",     // the real HBAR moved, from the mirror /contracts/results/{hash}/actions transfers (not hard-coded)
      "amountHbar": "0.001",            // amountTinybar / 1e8, convenience
      "feeTinybar": "4231000",          // gas fee from the receipt: gasUsed * effectiveGasPrice (weibar→tinybar)
      "events": [                       // decoded from receipt.logs via the contract ABIs
        { "name": "Locked", "args": { "id": "0x…", "merchant": "0x…" } }
      ],
      "reason": null,                   // decoded revert reason when this step's status === "failed"
      "simulated": false,               // mirrors the RunEvent's simulated flag
      "cryptoNote": "WOTS+ one-time endorsement is verified on-chain before release"
    }
  ]
}

// 404 — unknown / expired job id
{ "error": "not_found", "id": "job_8f3a-..." }

// 503 — KV not configured
{ "error": "kv_unconfigured" }
```

Step semantics:
- `status` is `pending` until the step's transaction receipt reports **SUCCESS**; only then does it become
  `confirmed`. A reverted/failed transaction sets `failed` and fills `reason` with the decoded custom-error
  reason (e.g. `InsufficientBond`, `SigMismatch`) from the mirror `error_message` / the contract ABIs.
  (The frontend may also treat `queued`/`active` as in-progress; the runner emits only
  `pending`/`confirmed`/`failed`.)
- Off-chain steps (signing, guardian decisions) have `txId: null`, `fn: ""`, `simulated` as recorded, and go
  straight to `confirmed` with `amount*`/`fee`/`from`/`to` null. A step marked `simulated: true` (e.g. the
  treasury supply/unwind, which Bonzo testnet reverts) is **never** `confirmed` — it stays non-confirmed and
  its summary says it was modeled, not executed.
- `from` / `to` / `amountTinybar` come from the actual HBAR movement in the mirror
  `/contracts/results/{hash}/actions` (escrow→merchant on a release, escrow→agent on a prove*), falling back
  to the tx-level sender→contract + the mirror top-level amount when there are no internal transfers. `events`
  are decoded from `receipt.logs`. Nothing is hard-coded; any field the mirror does not provide is `null`.

---

## 13. LIVE roster snapshot — KV `0xgeez:snapshot` and `GET /api/snapshot`

After **each job** the runner also pushes the full roster snapshot (payments, swarm, guardian trace,
evidence — the §11 `Snapshot` shape) to Upstash under `0xgeez:snapshot`. This is the live counterpart of
the committed `data/snapshot.json`: when the runner is online the dashboard reads the live snapshot from
`GET /api/snapshot`; when offline it falls back to the bundled `data/snapshot.json` (REPLAY).

```jsonc
// 200 — the §11 Snapshot object, with status.mode "LIVE" and status.online true
{ "status": { "mode": "LIVE", "online": true, ... }, "agents": [...], "merchants": [...],
  "payments": [...], "guardian": {...}, "evidence": [...], "deployment": {...} }

// 404 — no live snapshot yet (runner has not pushed one) → dashboard uses data/snapshot.json (REPLAY)
{ "error": "not_found" }

// 503 — KV not configured
{ "error": "kv_unconfigured" }
```

---

## 14. Read-only token on the read path

The read endpoints (`GET /api/status`, `/api/job/:id`, `/api/snapshot`, `/api/proof/:batchId`) use the
Upstash **read-only** REST token (`UPSTASH_REDIS_REST_READONLY_TOKEN`) so a compromised dashboard/API can
never write to KV. Only `POST /api/scenario` uses the read-write token (`UPSTASH_REDIS_REST_TOKEN`) to push
a job onto the queue. If `UPSTASH_REDIS_REST_READONLY_TOKEN` is unset, the read path falls back to the
read-write token so the dashboard still works out of the box. No Hedera key is ever held by the API.

---

## 15. `GET /api/verify-proof?n=16|64`

Runs the committed leanVM Rust verifier against the committed aggregate proof for `n` and returns the
result, so the dashboard can verify a leanVM proof **live** — the same check as the terminal
`leanagg-bench verify <proof.bin> <claims.json>`. PUBLIC and read-only (same anonymous audience as
`/api/proof`); holds no Hedera key and runs no transaction.

`n` MUST be exactly `16` or `64` (allowlist). It is the only accepted parameter; the proof/claims paths
are fixed server-side. The binary runs via `execFile` with no shell and fixed args, an 8 s timeout and an
output-size cap; results are cached in memory for 60 s per `n`; abuse is bounded by Upstash rate limits
(20 req/min global, 5 req/min per IP).

```jsonc
// 200 — the verifier ran
{
  "available": true,
  "n_claims": 64,
  "proof_bytes": 174060,
  "median_verify_ms": 19.68,
  "flip_proof_byte": "failed-as-expected",      // negative test: a flipped proof byte was rejected ("ACCEPTED-BUG" if not)
  "change_claim_message": "failed-as-expected", // negative test: a changed claim message was rejected
  "ok": true,                                   // both negatives rejected and the proof verified
  "cpu": { "avx2": true, "pclmulqdq": true },   // from /proc/cpuinfo
  "source": "vercel-serverless"
}

// 200 — the verifier could NOT run; the UI falls back to the recorded output. Never leaks a stack/path.
{ "available": false, "reason": "cpu_unsupported", "cpu": { "avx2": false, "pclmulqdq": false }, "source": "vercel-serverless" }

// 400 — n not in the allowlist
{ "error": "invalid_n", "allowed": [16, 64] }

// 429 — rate limited
{ "error": "rate_limited", "retryAfterMs": 41230 }
```

`reason` ∈ `cpu_unsupported` (an unexpected SIGILL) | `timeout` | `binary_unavailable` | `assets_unavailable` |
`output_too_large` | `unexpected_output` | `verifier_error`. The bundled binary is the **portable** dist
build (baseline x86-64, max GLIBC_2.25 — **no AVX2/PCLMULQDQ required**), so the `cpu` flags are
informational only and availability never gates on them.

The binary + the N∈{16,64} proofs are bundled into the function via `vercel.json`
`functions."api/verify-proof.ts".includeFiles` (`verify-assets/`). The portable binary
(`verify-assets/leanagg-verify`) is committed and SHA-256-pinned
(`87732d16…85f483`, 4,177,120 B — asserted by `dashboard/test/verify-proof.test.ts`), so the deploy is
self-contained; no manual publisher step. For local dev the handler falls back to
`bench/leanagg/dist/leanagg-verify`.
