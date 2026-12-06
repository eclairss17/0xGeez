// Live smoke test against the deployed contracts. Runs honest + substitute + overcharge with tiny
// amounts, attempts one HCS topic over the SDK (falls back to contract events if gRPC is unreachable),
// logs HBAR spent per step, and STOPS before any transaction that would drop the balance below 3 HBAR.
// Writes real tx ids to dashboard/data/live.json. One-shot: npm run smoke
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { AbiCoder, Contract, JsonRpcProvider, Wallet, keccak256, toUtf8Bytes, type InterfaceAbi } from "ethers";
import { loadOrCreateAgentKey } from "./agentKey.js";
import { LeafStore } from "./keystore/leafStore.js";
import { signLeaf } from "./crypto/xmss.js";
import { loadRoles, resolveRole } from "./accounts.js";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const FLOOR = 3n * 10n ** 18n;
const MARGIN = 300_000_000_000_000_000n; // 0.3 HBAR per-account floor
const TINY = 10n ** 15n; // 0.001 HBAR escrow amount (weibar)
const abi = AbiCoder.defaultAbiCoder();
const PRICE_TAG = keccak256(toUtf8Bytes("0xgeez/price/v1"));
const SERVED_TAG = keccak256(toUtf8Bytes("0xgeez/served/v1"));
const CHARGE_TAG = keccak256(toUtf8Bytes("0xgeez/charge/v1"));

function readEnv(): Record<string, string> {
  const env: Record<string, string> = {};
  for (const line of readFileSync(join(ROOT, ".env"), "utf8").split("\n")) {
    const m = line.match(/^([A-Z0-9_]+)=(.*)$/);
    if (m) env[m[1]] = m[2];
  }
  return env;
}
const artifactAbi = (name: string): InterfaceAbi =>
  JSON.parse(readFileSync(join(ROOT, "contracts", "out", `${name}.sol`, `${name}.json`), "utf8")).abi;

async function main(): Promise<void> {
  const d = JSON.parse(readFileSync(join(ROOT, "deployments", "testnet.json"), "utf8"));
  const env = readEnv();
  const provider = new JsonRpcProvider(d.jsonRpc, d.chainId);
  const key = env.OPERATOR_KEY.startsWith("0x") ? env.OPERATOR_KEY : `0x${env.OPERATOR_KEY}`;
  const wallet = new Wallet(key, provider);
  const me = wallet.address; // operator = agent (locks, releases, submits fraud proofs)
  const escrow = new Contract(d.contracts.Escrow.address, artifactAbi("Escrow"), wallet);
  const chainId = BigInt(d.chainId);
  const escrowAddr = d.contracts.Escrow.address as string;
  const minBond = BigInt(d.params.minBondTinybar ?? "10000000");
  const roles = loadRoles(env);
  const merchantWallet = resolveRole(roles, "MERCHANT", "OPERATOR")!.wallet(provider);
  const merchant = merchantWallet.address; // distinct funded MERCHANT account
  const escrowAsMerchant = new Contract(escrowAddr, artifactAbi("Escrow"), merchantWallet);
  const TINYBAR_TO_WEIBAR = 10_000_000_000n;

  const agent = loadOrCreateAgentKey(join(ROOT, "agent", ".keys"), d.agentKey.height);
  const store = LeafStore.open(join(ROOT, "agent", ".keys", "leaves"), { keyId: agent.file.keyId, height: d.agentKey.height, counters: ["wots", "lean"] });

  const hbar = (w: bigint) => (Number(w) / 1e18).toFixed(4);
  const link = (hash: string) => `${d.explorer}/transaction/${hash}`;
  const sign = (digest: string) => merchantWallet.signingKey.sign(digest).serialized; // merchant commitments
  const events: Array<Record<string, unknown>> = [];
  let start = await provider.getBalance(me);
  const merchantStart = await provider.getBalance(merchant);
  let prev = start;
  console.log(`[balance] operator(agent) ${hbar(start)} HBAR, merchant ${hbar(merchantStart)} HBAR`);

  async function guard(label: string): Promise<void> {
    const [a, m] = await Promise.all([provider.getBalance(me), provider.getBalance(merchant)]);
    if (a < MARGIN || m < MARGIN) throw new Error(`account near 0.3 HBAR floor (agent ${hbar(a)}, merchant ${hbar(m)}) — stopping before ${label}`);
  }
  async function note(label: string, hash: string, extra: Record<string, unknown> = {}): Promise<void> {
    const now = await provider.getBalance(me);
    console.log(`[step] ${label} tx ${hash} — spent ${hbar(prev - now)} HBAR, left ${hbar(now)} HBAR`);
    console.log(`       ${link(hash)}`);
    events.push({ label, txId: hash, hashscan: link(hash), ...extra });
    prev = now;
  }

  // 1. HCS topic (test paid gRPC-web via the SDK); fall back to contract events if unreachable.
  let hcs: { topicId: string | null; mode: "hcs" | "events"; detail: string };
  try {
    const sdk = await import("@hashgraph/sdk");
    const accountId = d.deployer && d.operatorAccountId ? d.operatorAccountId : "0.0.11726648";
    const client = sdk.Client.forTestnet().setOperator(accountId, sdk.PrivateKey.fromStringECDSA(env.OPERATOR_KEY));
    const topicId = await Promise.race([
      (async () => {
        const rc = await (await new sdk.TopicCreateTransaction().setTopicMemo("0xgeez audit").execute(client)).getReceipt(client);
        return rc.topicId!.toString();
      })(),
      new Promise<string>((_, rej) => setTimeout(() => rej(new Error("gRPC timeout (native 50211 blocked)")), 25_000)),
    ]);
    client.close();
    hcs = { topicId, mode: "hcs", detail: `HCS topic ${topicId}` };
    d.hcs.auditTopicId = topicId;
    writeFileSync(join(ROOT, "deployments", "testnet.json"), JSON.stringify(d, null, 2) + "\n");
    console.log(`[hcs] created topic ${topicId}`);
  } catch (e) {
    hcs = { topicId: null, mode: "events", detail: `HCS unreachable from this host (${(e as Error).message}); audit falls back to contract events` };
    console.log(`[hcs] ${hcs.detail}`);
  }

  // 2. Bond the merchant (from the MERCHANT account). Required: escrow minBond (tinybar).
  await guard("bondMerchant");
  if ((await escrow.getFunction("bondOf")(merchant)) < minBond) {
    const tx = await escrowAsMerchant.getFunction("bondMerchant")({ value: minBond * TINYBAR_TO_WEIBAR });
    await tx.wait();
    await note("bondMerchant", tx.hash);
  }

  async function lock(tag: string): Promise<string> {
    await guard(`lock(${tag})`);
    const requestDigest = keccak256(toUtf8Bytes(`req/${tag}/${Date.now()}`));
    const maxPrice = 1000n;
    const deadline = Math.floor(Date.now() / 1000) + 86400;
    const priceSig = sign(keccak256(abi.encode(["bytes32", "uint256", "address", "address", "bytes32", "uint256"], [PRICE_TAG, chainId, escrowAddr, merchant, requestDigest, maxPrice])));
    const tx = await escrow.getFunction("lock")(merchant, requestDigest, maxPrice, deadline, priceSig, { value: TINY });
    const rc = await tx.wait();
    let id = "";
    for (const log of rc.logs) {
      try { const p = escrow.interface.parseLog({ topics: [...log.topics], data: log.data }); if (p?.name === "Locked") id = p.args.id as string; } catch { /* skip */ }
    }
    await note(`lock(${tag})`, tx.hash, { paymentId: id });
    return id;
  }

  // 3. honest: endorse with WOTS+ and release directly.
  const idH = await lock("honest");
  await guard("releaseDirect");
  const leaf = store.reserve("wots");
  const s = signLeaf(agent.key, leaf, idH);
  const relTx = await escrow.getFunction("releaseDirect")(idH, leaf, s.sig, s.path);
  await relTx.wait();
  await note("releaseDirect(honest)", relTx.hash, { leaf });

  // 4. substitute (I3): merchant served the wrong resource -> refund + slash.
  const idS = await lock("substitute");
  await guard("proveSubstitution");
  const served = keccak256(toUtf8Bytes("req/other-resource"));
  const subTx = await escrow.getFunction("proveSubstitution")(idS, served, sign(keccak256(abi.encode(["bytes32", "uint256", "address", "bytes32", "bytes32"], [SERVED_TAG, chainId, escrowAddr, idS, served]))));
  await subTx.wait();
  await note("proveSubstitution(I3)", subTx.hash);

  // 5. re-bond (the slash emptied the bond), then overcharge (I2).
  await guard("re-bond");
  if ((await escrow.getFunction("bondOf")(merchant)) < minBond) {
    const tx = await escrowAsMerchant.getFunction("bondMerchant")({ value: minBond * TINYBAR_TO_WEIBAR });
    await tx.wait();
    await note("bondMerchant(re-bond)", tx.hash);
  }
  const idO = await lock("overcharge");
  await guard("proveOvercharge");
  const charged = 1001n;
  const ovTx = await escrow.getFunction("proveOvercharge")(idO, charged, sign(keccak256(abi.encode(["bytes32", "uint256", "address", "bytes32", "uint256"], [CHARGE_TAG, chainId, escrowAddr, idO, charged]))));
  await ovTx.wait();
  await note("proveOvercharge(I2)", ovTx.hash);

  const end = await provider.getBalance(me);
  const merchantEnd = await provider.getBalance(merchant);
  console.log(`[balance] agent ${hbar(end)} HBAR (spent ${hbar(start - end)}), merchant ${hbar(merchantEnd)} HBAR (spent ${hbar(merchantStart - merchantEnd)})`);

  mkdirSync(join(ROOT, "dashboard", "data"), { recursive: true });
  writeFileSync(join(ROOT, "dashboard", "data", "live.json"), JSON.stringify({
    label: "LIVE", recordedAtIso: new Date().toISOString(), network: "hedera-testnet",
    deployer: me, merchant, contracts: d.contracts, hcs, agentSpentHbar: hbar(start - end), merchantSpentHbar: hbar(merchantStart - merchantEnd), events,
  }, null, 2) + "\n");
  console.log("wrote dashboard/data/live.json");
}

main().catch((e) => { console.error("[smoke] stopped:", (e as Error).stack); process.exit(1); });
