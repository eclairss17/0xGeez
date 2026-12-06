// Creates the three HCS topics 0xGeez uses — heartbeat (runner liveness), audit (guardian decisions),
// and DA (aggregation batch data-availability commitments) — over NATIVE Hedera gRPC (Client.forTestnet,
// port 50211), posts one test message to each, writes the ids into deployments/testnet.json, and prints
// their HashScan links. Native gRPC is blocked in the dev sandbox, so this is meant for the OWNER'S
// LAPTOP (see docs/RUNNER.md); here, the runner/aggregator fall back to contract-events DA. The payer is
// the HCS_PAYER_ROLE account (default OPERATOR); its 0.0.x id is resolved from its EVM address via the
// mirror node. After running it, commit deployments/testnet.json.
//
//   npm run hcs:setup
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { hederaClient, createTopic, hcsSubmitter, resolveAccountId } from "./hcs.js";
import { loadRoles, type Role } from "../accounts.js";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");

function readEnv(): Record<string, string> {
  const env: Record<string, string> = {};
  for (const l of readFileSync(join(ROOT, ".env"), "utf8").split("\n")) { const m = l.match(/^([A-Z0-9_]+)=(.*)$/); if (m) env[m[1]] = m[2]; }
  return env;
}

const TOPICS: Array<{ key: "heartbeatTopicId" | "auditTopicId" | "daTopicId"; memo: string; test: string }> = [
  { key: "heartbeatTopicId", memo: "0xgeez/heartbeat", test: JSON.stringify({ kind: "heartbeat", ms: Date.now(), note: "hcs:setup test" }) },
  { key: "auditTopicId", memo: "0xgeez/audit", test: JSON.stringify({ kind: "audit", ms: Date.now(), note: "hcs:setup test" }) },
  { key: "daTopicId", memo: "0xgeez/da", test: JSON.stringify({ kind: "da", ms: Date.now(), note: "hcs:setup test" }) },
];

async function main(): Promise<void> {
  const d = JSON.parse(readFileSync(join(ROOT, "deployments", "testnet.json"), "utf8"));
  const env = readEnv();
  const payerRole = (process.env.HCS_PAYER_ROLE as Role) ?? "OPERATOR";
  const roles = loadRoles(env);
  const payer = roles.get(payerRole);
  if (!payer) throw new Error(`no ${payerRole} key in .env`);
  const keyRaw = env[`${payerRole}_KEY`];

  const accountId = await resolveAccountId(d.mirrorNode, payer.address);
  console.log(`[hcs:setup] payer ${payerRole} ${payer.address} -> account ${accountId}`);
  const client = hederaClient(accountId, keyRaw, false); // native gRPC (50211)

  d.hcs ??= {};
  for (const t of TOPICS) {
    const topicId = await createTopic(client, t.memo);
    const submit = hcsSubmitter(client, topicId, d.explorer);
    const ref = await submit(t.test);
    d.hcs[t.key] = topicId;
    console.log(`[hcs:setup] ${t.memo} -> topic ${topicId}`);
    console.log(`            topic   ${d.explorer}/topic/${topicId}`);
    console.log(`            test tx ${ref.hashscan}`);
  }
  client.close();

  d.hcs.mode = "hcs";
  d.hcs.detail = `HCS topics created ${new Date().toISOString()} (heartbeat/audit/DA)`;
  writeFileSync(join(ROOT, "deployments", "testnet.json"), JSON.stringify(d, null, 2) + "\n");
  console.log("wrote deployments/testnet.json (.hcs). Commit it so the runner/aggregator use HCS DA.");
}

main().catch((e) => { console.error("[hcs:setup] stopped:", (e as Error).message); console.error("If this is 'gRPC timeout'/UNAVAILABLE, native port 50211 is blocked on this host — run on your laptop (docs/RUNNER.md)."); process.exit(1); });
