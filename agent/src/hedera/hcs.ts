// HCS helpers for the runner's audit log and heartbeat. Native gRPC works on the owner's laptop; a
// WebClient (gRPC-web over 443) fallback is used when native gRPC is blocked. Everything here is
// best-effort: the runner continues on failure and the dashboard still works from the KV heartbeat.
import { Client, PrivateKey, TopicCreateTransaction, TopicMessageSubmitTransaction } from "@hashgraph/sdk";
import type { TxRef } from "../swarm/chain.js";

/** Resolve the 0.0.x account id for an EVM address via the mirror node. */
export async function resolveAccountId(mirrorNode: string, evmAddress: string): Promise<string> {
  const r = await fetch(`${mirrorNode}/api/v1/accounts/${evmAddress}`);
  if (!r.ok) throw new Error(`mirror ${r.status}`);
  const j = await r.json() as { account: string };
  return j.account;
}

export function hederaClient(accountId: string, operatorKeyRaw: string, web: boolean): Client {
  const client = web ? Client.forName("testnet") : Client.forTestnet();
  client.setOperator(accountId, PrivateKey.fromStringECDSA(operatorKeyRaw));
  return client;
}

export async function createTopic(client: Client, memo: string): Promise<string> {
  const rc = await (await new TopicCreateTransaction().setTopicMemo(memo).execute(client)).getReceipt(client);
  return rc.topicId!.toString();
}

export function hcsSubmitter(client: Client, topicId: string, explorer: string) {
  return async (message: string): Promise<TxRef> => {
    const resp = await new TopicMessageSubmitTransaction({ topicId, message }).execute(client);
    const txId = resp.transactionId.toString();
    return { txId, hashscan: `${explorer}/transaction/${txId}` };
  };
}
