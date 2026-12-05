# 0xGeez dashboard

The live, single-page demo for 0xGeez — **quantum-safe payments for AI agents** on Hedera. A judge
opens one link and, within ~10 seconds, sees the problem (the gas cliff), the system running, and can
**verify a payment in their own browser**.

Vite + React + TypeScript + Tailwind. Static build (`dist/`), deployable to Vercel. No secrets in the
bundle.

## Run locally

```bash
cd dashboard
npm ci
npm run dev          # http://localhost:5173  (defaults to ?ds=mock)
```

Build and preview the production bundle:

```bash
npm run build
npm run preview      # http://localhost:4173
```

Screenshots of every section (1280×720) and interaction/responsive checks:

```bash
npm run build && npm run shots      # -> screenshots/*.png
node scripts/checks.mjs             # -> screenshots/checks/*.png
```

## Data sources (one interface, one-line switch)

Everything the UI renders goes through the `DataSource` interface (`src/lib/datasource/`). Pick one with
`?ds=`:

| `?ds=` | source | scenarios | use |
|--------|--------|-----------|-----|
| `mock` | in-browser, animated, real verifiable signatures | enabled | local dev / offline demo (default in dev) |
| `replay` | same recorded showcase, scenarios off | disabled | a "recorded run" view |
| `mirror` | live runner API + deployments + tier-2 proof | when runner online | production (default) |

`mirror` degrades to the recorded showcase (badge flips to **REPLAY**) whenever the runner is offline,
so the public link is **never broken**.

The in-browser verify panel imports the real crypto verifier from `../agent/src/crypto` (`wots.ts`,
`xmss.ts`, `merkle.ts`) verbatim — the browser runs byte-identical code to the signer and the Solidity
contract. Measured numbers (section 7) are imported at **build time** from `bench/results/*.json`
(`src/lib/bench.ts`), with the committed baseline as fallback. Nothing numeric is hardcoded in JSX.

The `mirror` adapter reads the roster from the runner's `data/snapshot.json` (1:1 with `Snapshot` in
`src/lib/datasource/types.ts`): `agents`, `merchants`, `payments` (with `batchId` + a real `VerifyBundle`),
`guardian.trace`, `evidence`, `deployment`. The committed `snapshot.json` is the REPLAY baseline, so the
deployed link shows the full real roster and real contract addresses with no backend running. The build
copies `data/*.json` and `deployments/testnet.json` into `dist/` (see `vite.config.ts`) so a static Vercel
deploy serves them at `/data/*` and `/deployments/*`. Tier-2 proofs come from `GET /api/proof/:batchId`;
until the pool's bonded flow is redeployed, the panel shows "not posted yet" and Tier-1 stays live.

## Deploy (Vercel)

Project root = `dashboard/`. `vercel.json` pins `framework: vite`, `buildCommand: npm run build`,
`outputDirectory: dist`. The serverless API under `dashboard/api/` (owned by the agent team) is
auto-detected. Optional env var `VITE_GITHUB_URL` sets the footer's source link.

## What the backend must serve (see `../docs/API.md`)

The mirror adapter already consumes these live:

- `GET /api/status` — real shape in API.md §1 (`runner.online`, `runner.lastHeartbeatMs`, `queue.depth`,
  `kvConfigured`). Heartbeat older than 15 min ⇒ REPLAY.
- `POST /api/scenario` `{ scenario }` — one of `honest | substitute | overcharge | cirg_downgrade |
  aggregator_fraud`. 202 / 400 / 429 / 503 handled.
- `deployments/testnet.json` — API.md §6; `null` addresses tolerated.
- `GET /api/proof/:batchId` — tier-2 leanVM proof: `{ batchId, scheme:"lean-xmss", n, proofBytes,
  sha256, hcsMessageSha256, proveMs, claimIndices[], hcsUrl }`.

For a **fully live roster** (the swarm/guardian/evidence rendered from real on-chain state rather than
the recorded showcase), the runner should additionally publish a snapshot the dashboard can map. The
shape the UI needs is `Snapshot` in `src/lib/datasource/types.ts` (agents, merchants, payments with
`batchId`, guardian trace, evidence). Until that exists, LIVE overlays real status/scenario/proof on the
recorded showcase content.

## Sections

1. Hero — the gas cliff (measured 147k gas direct vs amortized pooled).
2. Agent swarm — agents→merchants, payments animating by state; click to inspect.
3. Guardian — 4-state machine (NORMAL/AGGREGATING/MIGRATING/ALERT) + decision trace.
4. Attack console — the five scenarios with progress + HashScan links.
5. Verify — recompute WOTS+ chains and RFC 6962 inclusion in-browser; tamper toggle; tier-2 proof.
6. Evidence — graded by provenance; real CIRG = no migration; simulated downgrade labelled.
7. Numbers — measured charts from `bench/results/*.json`.
8. Footer — how it works, contract addresses, GitHub.
