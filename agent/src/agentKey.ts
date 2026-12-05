// The agent's long-lived XMSS key. The master seed is secret and never leaves a gitignored keys dir;
// only the public (seed, root, height) go into deployments/testnet.json and the on-chain verifier.
// The runner signs with the full key; the deploy script and dashboard only ever see the public part.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { hexlify, randomBytes, keccak256, toUtf8Bytes } from "ethers";
import { keygen, type XmssKey } from "./crypto/xmss.js";

export interface AgentKeyFile { keyId: string; seed: string; master: string; height: number; }
export interface AgentKeyPublic { keyId: string; scheme: "wots-xmss-keccak"; seed: string; root: string; height: number; }

export function loadOrCreateAgentKey(keysDir: string, height = 10): { key: XmssKey; file: AgentKeyFile; pub: AgentKeyPublic } {
  if (!existsSync(keysDir)) mkdirSync(keysDir, { recursive: true });
  const path = join(keysDir, "agent.json");
  let file: AgentKeyFile;
  if (existsSync(path)) {
    file = JSON.parse(readFileSync(path, "utf8"));
  } else {
    const seed = hexlify(randomBytes(32));
    const master = hexlify(randomBytes(32));
    const keyId = keccak256(toUtf8Bytes(`agent:${seed}`)).slice(0, 18);
    file = { keyId, seed, master, height };
    writeFileSync(path, JSON.stringify(file), { mode: 0o600 });
  }
  const key = keygen(file.seed, file.master, file.height);
  return {
    key,
    file,
    pub: { keyId: file.keyId, scheme: "wots-xmss-keccak", seed: file.seed, root: key.root, height: file.height },
  };
}
