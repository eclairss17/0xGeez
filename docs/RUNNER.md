# Running 0xGeez live

Two pieces run outside this repo's CI: the **runner** (on your laptop) and the **dashboard** (on Vercel).
The runner is outbound-only — it opens no listening socket; it polls a queue and pushes results. No
Hedera key ever goes to Vercel or into the frontend.

## 1. Fund the operator account (one time)
The agent's testnet account is `0x9d3309a88acf0885f409b2ea1653a64081eafebe` (EVM address of `OPERATOR_KEY`
in `.env`). From a browser at https://portal.hedera.com, create/associate a testnet account and fund this
address from the faucet. Confirm it shows up:
```sh
curl https://testnet.mirrornode.hedera.com/api/v1/accounts/0x9d3309a88acf0885f409b2ea1653a64081eafebe
```

## 2. Deploy the contracts (from a funded machine)
```sh
cd contracts
docker run --rm -u $(id -u):$(id -g) -e HOME=/tmp -v "$PWD":/w -w /w ghcr.io/foundry-rs/foundry:latest "forge build"
cd ../agent
npm ci
DRY=1 npm run deploy     # offline sanity check first (sends nothing)
npm run deploy           # deploys WotsVerifier, AggregationPool, Escrow, AgentRegistry; writes deployments/testnet.json
```
Commit the updated `deployments/testnet.json` (addresses + the agent key's public seed/root).

## 3. Create the HCS topics (native gRPC, on your laptop)
0xGeez uses three Hedera Consensus Service topics: **heartbeat** (runner liveness), **audit** (guardian
decisions) and **DA** (aggregation-batch data-availability commitments). Creating them needs native gRPC
(port 50211), which the dev sandbox blocks — so run this once on your laptop:
```sh
git clone <your-fork> 0xgeez && cd 0xgeez/agent
npm ci
# Copy your .env here securely (perms 600) — TESTNET ONLY, never commit:
#   scp your-secure-host:~/0xgeez/.env ../.env   # or re-create it (see §4), then:
chmod 600 ../.env
npm run hcs:setup              # creates heartbeat/audit/DA topics, posts one test message each,
                               # prints HashScan topic links, writes the ids into deployments/testnet.json
```
The payer is `OPERATOR` by default (set `HCS_PAYER_ROLE=AGENT_3` to pay from another funded role); its
`0.0.x` account id is resolved from its EVM address via the mirror node. Topic creation + three test
messages cost well under 0.1 HBAR total — fund the payer first.

Then commit the updated file so the runner and aggregator pick up the topics:
```sh
git add ../deployments/testnet.json
git commit -m "chore(hcs): created heartbeat/audit/DA topics"
```
Once `deployments/testnet.json` has `hcs.daTopicId` / `hcs.heartbeatTopicId`, the runner publishes
heartbeats and batch DA commitments to HCS automatically; without them it falls back to **contract
events** (the pool's `BatchPosted` event is the on-chain DA record) and the local `batch-*.json` files.

## 4. Run the runner on your laptop
Your laptop has a normal network, so the Hedera SDK uses native gRPC (the dev sandbox only had gRPC-web).
```sh
git clone <your-fork> 0xgeez && cd 0xgeez/agent
npm ci
# .env (perms 600) — TESTNET ONLY, never commit:
#   HEDERA_NETWORK=testnet
#   OPERATOR_KEY=<ecdsa hex>
#   OPERATOR_EVM_ADDRESS=0x9d33...febe
#   UPSTASH_REDIS_REST_URL=<from Upstash>
#   UPSTASH_REDIS_REST_TOKEN=<from Upstash>
#   SPEND_CAP_TINYBAR=2000000000     # optional, 20 HBAR default
RUNNER_ONCE=1 npm run runner   # smoke test: one round + heartbeat, then exits
npm run runner                 # long-running: polls every 3s, heartbeat 60s, ambient round every 10min
```
Keep it awake on macOS: `caffeinate -i npm run runner`. Stop with Ctrl-C.
If the account isn't funded or contracts aren't deployed, the runner self-labels **SIMULATED** and still
drives the dashboard via `data/live.json` — deploy + fund to go live.

## 5. Create the free KV (Upstash Redis)
Create a free Upstash Redis database, copy its **REST URL** and **REST token** into the runner's `.env`
(above) and into the Vercel project env (below). The serverless API and the runner share this one KV:
the API pushes scenario jobs and reads the heartbeat/proofs; the runner pops jobs and writes them. The
API holds only the KV token — never a Hedera key.

## 6. Deploy the dashboard on Vercel
1. Import your GitHub repo in Vercel.
2. Set the project **Root Directory** to `dashboard/`.
3. Add environment variables: `UPSTASH_REDIS_REST_URL`, `UPSTASH_REDIS_REST_TOKEN`.
4. Deploy. The serverless functions are `dashboard/api/status`, `dashboard/api/scenario`, and
   `dashboard/api/proof/[batchId]`. The live link is the Vercel URL — that is the judges' link.

## Security notes
- The runner never listens on a socket; it only makes outbound calls. No inbound surface to secure.
- `POST /api/scenario` accepts only the fixed scenario enum, is per-IP rate limited, and enqueues work —
  it never signs or sends a transaction. Worst case for abuse is an empty faucet wallet, bounded by the
  runner's spend cap.
- Secrets live only in `.env` (runner, gitignored) and Vercel env (API). Nothing secret is in the repo or
  the frontend bundle.
