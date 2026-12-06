// Loads optional role accounts from env (<ROLE>_KEY / <ROLE>_EVM_ADDRESS, gitignored). Only ADDRESSES
// are exposed to callers (safe to log / put in the snapshot); the private key stays inside a closure and
// is used solely to build a signing wallet. Callers check mirror-node balances and skip unfunded roles,
// falling back to OPERATOR for agent roles and MERCHANT for merchant roles. No key is ever logged.
import { Wallet, type JsonRpcProvider } from "ethers";

export type Role =
  | "OPERATOR" | "AGENT_2" | "AGENT_3" | "AGENT_4"
  | "MERCHANT" | "MERCHANT_2" | "MERCHANT_3"
  | "AGGREGATOR" | "WATCHER" | "CHALLENGER";

export const ROLES: Role[] = [
  "OPERATOR", "AGENT_2", "AGENT_3", "AGENT_4",
  "MERCHANT", "MERCHANT_2", "MERCHANT_3", "AGGREGATOR", "WATCHER", "CHALLENGER",
];

export interface RoleAccount {
  role: Role;
  address: string;
  /** Build a signing wallet; the key lives only in this closure, never exposed or logged. */
  wallet(provider?: JsonRpcProvider): Wallet;
}

export function loadRoles(env: Record<string, string>): Map<Role, RoleAccount> {
  const map = new Map<Role, RoleAccount>();
  for (const role of ROLES) {
    const raw = env[`${role}_KEY`];
    if (!raw) continue;
    const key = raw.startsWith("0x") ? raw : `0x${raw}`;
    const address = env[`${role}_EVM_ADDRESS`] || new Wallet(key).address;
    map.set(role, { role, address, wallet: (p) => new Wallet(key, p) });
  }
  return map;
}

/** Resolve a role, falling back to another role (OPERATOR for agents, MERCHANT for merchants). */
export function resolveRole(map: Map<Role, RoleAccount>, role: Role, fallback: Role): RoleAccount | undefined {
  return map.get(role) ?? map.get(fallback);
}

/** Account balance in tinybar from the mirror node, or null if the account does not exist / is unreachable. */
export async function balanceTinybar(mirrorBase: string, evmAddress: string): Promise<bigint | null> {
  try {
    const r = await fetch(`${mirrorBase}/api/v1/accounts/${evmAddress}`);
    if (!r.ok) return null;
    const j = (await r.json()) as { balance?: { balance?: number } };
    return j.balance?.balance != null ? BigInt(j.balance.balance) : null;
  } catch {
    return null;
  }
}

/** Addresses only — safe for snapshots and logs. */
export function roleAddresses(map: Map<Role, RoleAccount>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [role, acct] of map) out[role] = acct.address;
  return out;
}
