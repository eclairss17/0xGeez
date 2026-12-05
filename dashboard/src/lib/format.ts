const TINYBAR_PER_HBAR = 100_000_000;

export function hbar(tinybar: number): string {
  const v = tinybar / TINYBAR_PER_HBAR;
  return `${v.toLocaleString(undefined, { maximumFractionDigits: 4 })} ℏ`;
}

export function gas(n: number): string {
  if (n >= 1000) return `${(n / 1000).toLocaleString(undefined, { maximumFractionDigits: 1 })}k`;
  return `${n}`;
}

export function shortHash(h: string, lead = 6, tail = 4): string {
  if (!h || h.length <= lead + tail + 2) return h;
  return `${h.slice(0, 2 + lead)}…${h.slice(-tail)}`;
}

export function timeAgo(ms: number, now = Date.now()): string {
  const s = Math.max(0, Math.round((now - ms) / 1000));
  if (s < 5) return "just now";
  if (s < 60) return `${s}s ago`;
  const m = Math.round(s / 60);
  if (m < 60) return `${m}m ago`;
  const h = Math.round(m / 60);
  return `${h}h ago`;
}

export function hashscanTx(id: string, network = "testnet"): string {
  return `https://hashscan.io/${network}/transaction/${id}`;
}

export function hashscanTopic(id: string, network = "testnet"): string {
  return `https://hashscan.io/${network}/topic/${id}`;
}

export function hashscanContract(id: string, network = "testnet"): string {
  return `https://hashscan.io/${network}/contract/${id}`;
}
