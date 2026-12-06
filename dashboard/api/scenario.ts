// POST /api/scenario — validate the fixed enum, rate-limit per IP, enqueue a job for the runner.
// Holds no Hedera key and never signs or sends a transaction (see docs/API.md §2).
import { KEYS, kvConfigured, redis, redisRead, clientIp, type ApiReq, type ApiRes } from "./_kv.js";

const ALLOWED = ["honest", "substitute", "overcharge", "cirg_downgrade", "aggregator_fraud", "treasury_rebalance"] as const;
const RATE_WINDOW_SEC = 10;
const RATE_MAX = 3; // requests per IP per window
const STALE_MS = 3 * 60 * 1000; // only an online runner (fresh heartbeat) may be enqueued (docs/API.md §1/§2)

function parseBody(body: unknown): { scenario?: unknown } {
  if (typeof body === "string") {
    try { return JSON.parse(body); } catch { return {}; }
  }
  return (body as { scenario?: unknown }) ?? {};
}

export default async function handler(req: ApiReq, res: ApiRes): Promise<void> {
  if (req.method !== "POST") {
    res.status(405).json({ accepted: false, error: "method_not_allowed" });
    return;
  }

  const scenario = parseBody(req.body).scenario;
  if (typeof scenario !== "string" || !(ALLOWED as readonly string[]).includes(scenario)) {
    res.status(400).json({ accepted: false, error: "invalid_scenario", allowed: ALLOWED });
    return;
  }

  if (!kvConfigured()) {
    res.status(503).json({ accepted: false, error: "runner_offline" });
    return;
  }

  try {
    // REPLAY / offline must never enqueue: only accept a job when the runner's heartbeat is fresh (LIVE).
    const hbRaw = (await redisRead(["GET", KEYS.heartbeat])) as string | null;
    const hb = hbRaw ? (JSON.parse(hbRaw) as { ms?: number }) : null;
    if (!hb?.ms || Date.now() - hb.ms > STALE_MS) {
      res.status(503).json({ accepted: false, error: "runner_offline" });
      return;
    }

    const rlKey = `0xgeez:rl:${clientIp(req)}`;
    const n = Number(await redis(["INCR", rlKey]));
    if (n === 1) await redis(["EXPIRE", rlKey, RATE_WINDOW_SEC]);
    if (n > RATE_MAX) {
      const ttl = Number(await redis(["TTL", rlKey]));
      res.status(429).json({ accepted: false, error: "rate_limited", retryAfterMs: Math.max(1, ttl) * 1000 });
      return;
    }

    const id = `job_${globalThis.crypto.randomUUID()}`;
    const now = Date.now();
    await redis(["LPUSH", KEYS.queue, JSON.stringify({ id, scenario, ts: now })]);
    // Seed a queued job record so a poll right after the click shows "queued" before the runner picks it
    // up; the runner overwrites it with per-step state (docs/API.md §12).
    await redis(["SET", `${KEYS.job}${id}`, JSON.stringify({ id, scenario, status: "queued", startedMs: now, updatedMs: now, error: null, steps: [] }), "EX", 86400]);
    const depth = Number(await redis(["LLEN", KEYS.queue]));
    res.status(202).json({ accepted: true, id, scenario, queueDepth: depth });
  } catch {
    res.status(503).json({ accepted: false, error: "runner_offline" });
  }
}
