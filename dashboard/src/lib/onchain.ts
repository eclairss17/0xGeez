import { Interface } from "ethers";

// Reads the real deployments/testnet.json (served statically), the on-chain AgentRegistry via
// JSON-RPC eth_call, and maps raw EVM addresses to friendly role names for the LIVE job steps.

export interface DeploymentsFile {
  jsonRpc?: string;
  mirrorNode?: string;
  explorer?: string;
  deployer?: string;
  contracts?: Record<string, { address?: string | null }>;
  agentKey?: { root?: string | null; leanPk?: string | null };
  agents?: Record<string, { address?: string; wotsRoot?: string }>;
  defi?: { lendingPool?: string; wethGateway?: string };
}

let cache: DeploymentsFile | null | undefined;

export async function loadDeployments(): Promise<DeploymentsFile | null> {
  if (cache !== undefined) return cache;
  try {
    const res = await fetch("/deployments/testnet.json", { cache: "no-store" });
    cache = res.ok ? ((await res.json()) as DeploymentsFile) : null;
  } catch {
    cache = null;
  }
  return cache;
}

/** Decode a Hedera long-zero EVM address (0x00..00<entityNum>) to its 0.0.x id. */
export function longZeroToHedera(addr?: string): string | null {
  if (!addr) return null;
  const a = addr.toLowerCase().replace(/^0x/, "");
  if (a.length !== 40 || !/^0{24}[0-9a-f]+$/.test(a)) return null;
  const num = parseInt(a.slice(24), 16);
  return Number.isFinite(num) && num > 0 ? `0.0.${num}` : null;
}

const CONTRACT_ROLE: Record<string, string> = {
  Escrow: "Escrow",
  AggregationPool: "Aggregator",
  AgentRegistry: "Registry",
  WotsVerifier: "Verifier",
};

/** Build a label(address) → "Agent / Escrow / Merchant / Aggregator (0.0.x)" mapper from deployments. */
export function makeLabeler(d: DeploymentsFile | null): (addr?: string | null) => string {
  const roles = new Map<string, string>();
  const add = (addr: string | undefined | null, role: string) => {
    if (addr) roles.set(addr.toLowerCase(), role);
  };
  if (d) {
    for (const [name, c] of Object.entries(d.contracts ?? {})) add(c?.address ?? null, CONTRACT_ROLE[name] ?? name);
    add(d.deployer, "Agent");
    for (const a of Object.values(d.agents ?? {})) add(a.address, "Agent");
    add(d.defi?.lendingPool, "Bonzo");
    add(d.defi?.wethGateway, "Bonzo");
  }
  return (addr?: string | null) => {
    if (!addr) return "off-chain";
    const role = roles.get(addr.toLowerCase());
    const hedera = longZeroToHedera(addr);
    const id = hedera ? ` (${hedera})` : "";
    if (role) return `${role}${id}`;
    if (hedera) return hedera;
    return `${addr.slice(0, 6)}…${addr.slice(-4)}`;
  };
}

const REGISTRY_IFACE = new Interface([
  "function keysOf(address) view returns (bytes32 wotsRoot, bytes32 leanPk, bool registered)",
]);

export interface RegistryState {
  rpcOk: boolean;
  registryAddress: string | null;
  roots: Set<string>; // lowercased wotsRoots registered on-chain
  byAgent: { address: string; wotsRoot: string }[];
}

async function ethCall(rpc: string, to: string, data: string): Promise<string | null> {
  try {
    const res = await fetch(rpc, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "eth_call", params: [{ to, data }, "latest"] }),
    });
    if (!res.ok) return null;
    const j = (await res.json()) as { result?: string; error?: unknown };
    return typeof j.result === "string" ? j.result : null;
  } catch {
    return null;
  }
}

/**
 * Read the agent keys registered on-chain in AgentRegistry via eth_call, for the deployer and every
 * agent address in deployments. Returns the set of registered wotsRoots so the verify panel can check
 * a payment's key against the chain (not against its own signature).
 */
export async function loadRegistryRoots(): Promise<RegistryState> {
  const d = await loadDeployments();
  const rpc = d?.jsonRpc;
  const registry = d?.contracts?.AgentRegistry?.address ?? null;
  const out: RegistryState = { rpcOk: false, registryAddress: registry, roots: new Set(), byAgent: [] };
  if (!rpc || !registry) return out;

  const addrs = new Set<string>();
  if (d?.deployer) addrs.add(d.deployer);
  for (const a of Object.values(d?.agents ?? {})) if (a.address) addrs.add(a.address);

  let ok = false;
  for (const addr of addrs) {
    const data = REGISTRY_IFACE.encodeFunctionData("keysOf", [addr]);
    const result = await ethCall(rpc, registry, data);
    if (!result) continue;
    try {
      const [wotsRoot, , registered] = REGISTRY_IFACE.decodeFunctionResult("keysOf", result) as unknown as [string, string, boolean];
      ok = true;
      if (registered && wotsRoot && /^0x0{64}$/.test(wotsRoot) === false) {
        out.roots.add(wotsRoot.toLowerCase());
        out.byAgent.push({ address: addr, wotsRoot: wotsRoot.toLowerCase() });
      }
    } catch {
      /* ignore decode errors */
    }
  }
  out.rpcOk = ok;
  return out;
}
