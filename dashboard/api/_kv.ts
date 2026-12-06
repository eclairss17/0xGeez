// Shared helpers for the serverless API. Underscore-prefixed so Vercel does not route it as a function.
// Holds NO Hedera key: the only secret here is the Upstash KV REST token (queue access only), read from
// the Vercel environment. All signing and all on-chain spending happen in the runner, never here.

export const KEYS = {
  queue: "0xgeez:queue", // LPUSH by the API, RPOP by the runner (FIFO)
  heartbeat: "0xgeez:heartbeat", // SET by the runner every 60s
  job: "0xgeez:job:", // SET by the runner per step (docs/API.md §12); prefix + job id
  snapshot: "0xgeez:snapshot", // SET by the runner after each job (docs/API.md §13)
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

/** Read endpoints work with either the read-only or the read-write token. */
export function kvReadConfigured(): boolean {
  return Boolean(process.env.UPSTASH_REDIS_REST_URL &&
    (process.env.UPSTASH_REDIS_REST_READONLY_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN));
}

async function run(token: string, cmd: (string | number)[]): Promise<unknown> {
  const url = process.env.UPSTASH_REDIS_REST_URL as string;
  const r = await fetch(url, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify(cmd),
  });
  if (!r.ok) throw new Error(`kv ${r.status}`);
  return (await r.json() as { result: unknown }).result;
}

/** Run a Redis command with the read-WRITE token (queue push, rate limit). Throws on transport/non-2xx. */
export async function redis(cmd: (string | number)[]): Promise<unknown> {
  return run(process.env.UPSTASH_REDIS_REST_TOKEN as string, cmd);
}

/** Run a Redis command on the READ path with the least-privilege read-only token (docs/API.md §14),
 *  falling back to the read-write token when no read-only token is configured. */
export async function redisRead(cmd: (string | number)[]): Promise<unknown> {
  const token = process.env.UPSTASH_REDIS_REST_READONLY_TOKEN || (process.env.UPSTASH_REDIS_REST_TOKEN as string);
  return run(token, cmd);
}

export function clientIp(req: ApiReq): string {
  const xff = req.headers["x-forwarded-for"];
  const raw = Array.isArray(xff) ? xff[0] : (xff ?? "");
  return raw.split(",")[0].trim() || "unknown";
}
