// Live aggregator_fraud on Hedera testnet. The on-chain WotsVerifier is bound to ONE baked-in key
// (deployments.agentKey), so the batch endorsements are signed with that key; AGENT_3 is the agent's
// registry/EVM identity for the run. AGGREGATOR bonds once and posts two batches under that bond: an
// HONEST batch (all claims valid) and a FRAUD batch (one claim's committed signature tampered). CHALLENGER
// reveals the fraud claim's committed signature + RFC 6962 inclusion proof; the pool recomputes the WOTS
// root, finds it invalid, and slashes the aggregator's bond to the challenger. The honest batch is
// finalized separately after the challenge window (npm run pool:finalize). Full signatures are written to
// the batch DA files (dashboard/data/batch-*.json) — the HCS DA path falls back to these + contract events
// on this host. Prints an itemized estimate; stops before any account would drop below 0.3 HBAR.
//
//   DRY=1 npm run pool:fraud   # estimate only
//   npm run pool:fraud
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { Contract, JsonRpcProvider, keccak256, toUtf8Bytes, type InterfaceAbi } from "ethers";
import { loadOrCreateAgentKey } from "./agentKey.js";
import { LeafStore } from "./keystore/leafStore.js";
import { signLeaf } from "./crypto/xmss.js";
import { Aggregator, type Endorsement } from "./aggregator/aggregator.js";
import { loadRoles } from "./accounts.js";
import { selectDaSink, type DaSink } from "./hedera/daSink.js";
import { hederaClient, hcsSubmitter, resolveAccountId } from "./hedera/hcs.js";
import { loadOrInitLive, addSpend, saveLive } from "./swarm/liveRecord.js";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const DRY = process.env.DRY === "1";
const FLOOR = 300_000_000_000_000_000n; // 0.3 HBAR weibar
const TINYBAR_TO_WEIBAR = 10_000_000_000n;
const hbar = (w: bigint) => (Number(w) / 1e18).toFixed(4);

function readEnv(): Record<string, string> {
  const env: Record<string, string> = {};
  for (const l of readFileSync(join(ROOT, ".env"), "utf8").split("\n")) { const m = l.match(/^([A-Z0-9_]+)=(.*)$/); if (m) env[m[1]] = m[2]; }
  return env;
}
const artifactAbi = (name: string): InterfaceAbi =>
  JSON.parse(readFileSync(join(ROOT, "contracts", "out", `${name}.sol`, `${name}.json`), "utf8")).abi;

async function main(): Promise<void> {
  const d = JSON.parse(readFileSync(join(ROOT, "deployments", "testnet.json"), "utf8"));
  const env = readEnv();
  const provider = new JsonRpcProvider(d.jsonRpc, d.chainId);
  const roles = loadRoles(env);
  const aggregator = roles.get("AGGREGATOR");
  const challenger = roles.get("CHALLENGER");
  if (!aggregator || !challenger) throw new Error("AGGREGATOR and CHALLENGER keys required in .env");
  const agentLabel = d.agents?.AGENT_3?.address ?? aggregator.address; // registry identity for the run

  const poolAbi = artifactAbi("AggregationPool");
  const poolAsAgg = new Contract(d.contracts.AggregationPool.address, poolAbi, aggregator.wallet(provider));
  const poolAsChal = new Contract(d.contracts.AggregationPool.address, poolAbi, challenger.wallet(provider));
  const minBondTinybar = BigInt(d.params.minBondTinybar ?? "10000000");
  const bondWei = minBondTinybar * TINYBAR_TO_WEIBAR;
  const link = (h: string) => `${d.explorer}/transaction/${h}`;

  // Sign batch endorsements with the deployed verifier's key (the only key it accepts).
  const key = loadOrCreateAgentKey(join(ROOT, "agent", ".keys"), d.agentKey.height);
  const store = LeafStore.open(join(ROOT, "agent", ".keys", "leaves"), { keyId: key.file.keyId, height: d.agentKey.height, counters: ["wots", "lean"] });
  const endorse = (label: string): Endorsement => {
    const leaf = store.reserve("wots");
    const message = keccak256(toUtf8Bytes(`0xgeez/pool/${label}/${leaf}`));
    const s = signLeaf(key.key, leaf, message);
    return { agent: agentLabel, leaf, message, sig: s.sig, path: s.path };
  };

  const aggBal0 = await provider.getBalance(aggregator.address);
  const chalBal0 = await provider.getBalance(challenger.address);
  console.log("=== aggregator_fraud — itemized estimate ===");
  console.log(`  AGGREGATOR ${aggregator.address}  balance ${hbar(aggBal0)} HBAR`);
  console.log(`  CHALLENGER ${challenger.address}  balance ${hbar(chalBal0)} HBAR`);
  console.log(`  bond ${hbar(bondWei)} HBAR (slashed to CHALLENGER, recovered across our wallets)`);
  console.log(`  + gas for: bond, postBatch(honest), postBatch(fraud), challenge  (~0.2 HBAR each)`);
  console.log(`  finalize(honest) runs later via npm run pool:finalize (after the ${d.params.challengeWindowSec}s window)`);
  if (aggBal0 < bondWei + FLOOR) throw new Error("AGGREGATOR balance too low for bond + floor");
  if (DRY) { console.log("[DRY] estimate only; nothing sent."); return; }

  const livePath = join(ROOT, "dashboard", "data", "live.json");
  const rec = loadOrInitLive(livePath, d.contracts);

  // DA sink: publish each batch's compact commitment to the HCS DA topic when configured, else the
  // on-chain BatchPosted event is the DA record (contract-events fallback). Native gRPC may be blocked.
  let daSink: DaSink = selectDaSink(null);
  if (d.hcs?.daTopicId) {
    try {
      const accountId = await resolveAccountId(d.mirrorNode, aggregator.address);
      const client = hederaClient(accountId, env.AGGREGATOR_KEY, false);
      daSink = selectDaSink(d.hcs.daTopicId, hcsSubmitter(client, d.hcs.daTopicId, d.explorer));
    } catch (e) { console.log(`[da] HCS unavailable (${(e as Error).message}); DA via contract events`); }
  }
  console.log(`[da] data availability via ${daSink.mode}${d.hcs?.daTopicId ? ` (topic ${d.hcs.daTopicId})` : ""}`);
  const writeBatchDA = (root: string, batch: ReturnType<Aggregator["build"]>, postedAt: number, kind: string) => {
    mkdirSync(join(ROOT, "dashboard", "data"), { recursive: true });
    const file = join(ROOT, "dashboard", "data", `batch-${root.slice(2, 14)}.json`);
    writeFileSync(file, JSON.stringify({ kind, claimsRoot: batch.claimsRoot, count: batch.count, treeSize: batch.treeSize, proofDigest: batch.proofDigest, postedAt, claims: batch.claims }, null, 2) + "\n");
    console.log(`       DA: wrote dashboard/data/batch-${root.slice(2, 14)}.json (${batch.count} claims, full signatures)`);
  };

  // 1. Bond the aggregator (once; backs both batches until slashed).
  if ((await poolAsAgg.getFunction("bondOf")(aggregator.address)) < bondWei) {
    let b = aggBal0;
    const tx = await poolAsAgg.getFunction("bond")({ value: bondWei });
    await tx.wait();
    const now = await provider.getBalance(aggregator.address);
    addSpend(rec, "AGGREGATOR", b - now);
    console.log(`[bond] AGGREGATOR tx ${tx.hash} — ${hbar(b - now)} HBAR (incl ${hbar(bondWei)} bond), left ${hbar(now)}`);
    console.log(`       ${link(tx.hash)}`);
  }

  // 2. Honest batch: two valid endorsements.
  let prev = await provider.getBalance(aggregator.address);
  const honest = new Aggregator({ minFlush: 1, maxWaitMs: 0 });
  honest.add(endorse("honest-a"));
  honest.add(endorse("honest-b"));
  const honestBatch = honest.build();
  let tx = await poolAsAgg.getFunction("postBatch")(honestBatch.claimsRoot, honestBatch.count, honestBatch.proofDigest);
  let rc = await tx.wait();
  const honestBatchId = Number(poolAsAgg.interface.parseLog(rc.logs.find((l: { topics: string[]; data: string }) => { try { return poolAsAgg.interface.parseLog({ topics: [...l.topics], data: l.data })?.name === "BatchPosted"; } catch { return false; } })!)!.args.batchId);
  const honestPostedAt = Date.now();
  let now = await provider.getBalance(aggregator.address);
  addSpend(rec, "AGGREGATOR", prev - now);
  console.log(`[post] honest batch #${honestBatchId} root ${honestBatch.claimsRoot.slice(0, 12)} tx ${tx.hash} — ${hbar(prev - now)} HBAR`);
  console.log(`       ${link(tx.hash)}`);
  writeBatchDA(honestBatch.claimsRoot, honestBatch, honestPostedAt, "honest");
  await daSink.publish({ batchId: honestBatchId, claimsRoot: honestBatch.claimsRoot, proofDigest: honestBatch.proofDigest, count: honestBatch.count }).catch(() => {});
  rec.events.push({ label: "postBatch(honest)", scenario: "aggregator_fraud", txId: tx.hash, hashscan: link(tx.hash), detail: { batchId: honestBatchId, claimsRoot: honestBatch.claimsRoot, count: honestBatch.count, postedAtMs: honestPostedAt, challengeWindowSec: Number(d.params.challengeWindowSec), da: daSink.mode } });

  // 3. Fraud batch: one valid claim + one with a tampered committed signature.
  prev = now;
  const fraud = new Aggregator({ minFlush: 1, maxWaitMs: 0 });
  fraud.add(endorse("fraud-good"));
  const bad = endorse("fraud-bad");
  bad.sig = bad.sig.slice();
  bad.sig[0] = keccak256(toUtf8Bytes("0xgeez/tampered")); // aggregator commits an invalid signature
  fraud.add(bad);
  const fraudBatch = fraud.build();
  tx = await poolAsAgg.getFunction("postBatch")(fraudBatch.claimsRoot, fraudBatch.count, fraudBatch.proofDigest);
  rc = await tx.wait();
  const fraudBatchId = Number(poolAsAgg.interface.parseLog(rc.logs.find((l: { topics: string[]; data: string }) => { try { return poolAsAgg.interface.parseLog({ topics: [...l.topics], data: l.data })?.name === "BatchPosted"; } catch { return false; } })!)!.args.batchId);
  now = await provider.getBalance(aggregator.address);
  addSpend(rec, "AGGREGATOR", prev - now);
  console.log(`[post] fraud batch #${fraudBatchId} root ${fraudBatch.claimsRoot.slice(0, 12)} tx ${tx.hash} — ${hbar(prev - now)} HBAR`);
  console.log(`       ${link(tx.hash)}`);
  writeBatchDA(fraudBatch.claimsRoot, fraudBatch, Date.now(), "fraud");
  await daSink.publish({ batchId: fraudBatchId, claimsRoot: fraudBatch.claimsRoot, proofDigest: fraudBatch.proofDigest, count: fraudBatch.count }).catch(() => {});
  rec.events.push({ label: "postBatch(fraud)", scenario: "aggregator_fraud", txId: tx.hash, hashscan: link(tx.hash), detail: { batchId: fraudBatchId, claimsRoot: fraudBatch.claimsRoot, invalidClaimIndex: 1, da: daSink.mode } });

  // 4. Challenger reveals the invalid committed signature -> aggregator slashed.
  const fraudClaim = fraudBatch.claims[1];
  const chalPrev = await provider.getBalance(challenger.address);
  tx = await poolAsChal.getFunction("challenge")(fraudBatchId, fraudClaim.index, fraudClaim.claimBytes, fraudClaim.inclusion, fraudClaim.signatureBytes);
  await tx.wait();
  const chalNow = await provider.getBalance(challenger.address);
  addSpend(rec, "CHALLENGER", chalPrev - chalNow);
  console.log(`[challenge] CHALLENGER slashed aggregator on batch #${fraudBatchId} claim ${fraudClaim.index} tx ${tx.hash} — net ${hbar(chalPrev - chalNow)} HBAR (bond ${hbar(bondWei)} received back less gas)`);
  console.log(`       ${link(tx.hash)}`);
  rec.events.push({ label: "challenge(fraud)", scenario: "aggregator_fraud", txId: tx.hash, hashscan: link(tx.hash), detail: { batchId: fraudBatchId, claimIndex: fraudClaim.index } });

  saveLive(livePath, rec);
  console.log(`\nhonest batch #${honestBatchId} posted at ${new Date(honestPostedAt).toISOString()}; finalize after ${d.params.challengeWindowSec}s via: npm run pool:finalize`);
  console.log("wrote dashboard/data/live.json (appended aggregator_fraud events)");
}

main().catch((e) => { console.error("[pool:fraud] stopped:", (e as Error).message); process.exit(1); });
