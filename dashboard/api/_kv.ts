// Shared helpers for the serverless API. Underscore-prefixed so Vercel does not route it as a function.
// Holds NO Hedera key: the only secret here is the Upstash KV REST token (queue access only), read from
// the Vercel environment. All signing and all on-chain spending happen in the runner, never here.

export const KEYS = {
  queue: "0xgeez:queue", // LPUSH by the API, RPOP by the runner (FIFO)
  heartbeat: "0xgeez:heartbeat", // SET by the runner every 60s
} as const;

export interface ApiReq {
  method?: string;
  headers: Record<string, string | string[] | undefined>;
  body?: unknown;
  query?: Record<string, string | string[] | undefined>;
}
export interface ApiRes {
  status(code: number): ApiRes;
  json(data: unknown): void;
}

export function kvConfigured(): boolean {
  return Boolean(process.env.UPSTASH_REDIS_REST_URL && process.env.UPSTASH_REDIS_REST_TOKEN);
}

/** Run one Redis command through the Upstash REST API. Throws on transport/non-2xx. */
export async function redis(cmd: (string | number)[]): Promise<unknown> {
  const url = process.env.UPSTASH_REDIS_REST_URL as string;
  const token = process.env.UPSTASH_REDIS_REST_TOKEN as string;
  const r = await fetch(url, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify(cmd),
  });
  if (!r.ok) throw new Error(`kv ${r.status}`);
  return (await r.json() as { result: unknown }).result;
}

export function clientIp(req: ApiReq): string {
  const xff = req.headers["x-forwarded-for"];
  const raw = Array.isArray(xff) ? xff[0] : (xff ?? "");
  return raw.split(",")[0].trim() || "unknown";
}
