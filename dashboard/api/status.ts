// GET /api/status — runner liveness + queue depth. Always 200 (see docs/API.md §1). Holds no Hedera key.
import { KEYS, kvConfigured, redis, type ApiReq, type ApiRes } from "./_kv.js";

const STALE_MS = 15 * 60 * 1000;

interface Heartbeat { ms: number; spentTinybar?: string; capTinybar?: string; processingId?: string | null }

export default async function handler(_req: ApiReq, res: ApiRes): Promise<void> {
  const now = Date.now();
  const offline = {
    network: "hedera-testnet",
    serverTimeMs: now,
    runner: { online: false, lastHeartbeatMs: null, ageMs: null, spentTinybar: "0", capTinybar: "0" },
    queue: { depth: 0, processingId: null },
    mode: "replay",
    replay: true,
  };

  if (!kvConfigured()) {
    res.status(200).json({ ...offline, kvConfigured: false });
    return;
  }

  try {
    const [depthRaw, hbRaw] = await Promise.all([redis(["LLEN", KEYS.queue]), redis(["GET", KEYS.heartbeat])]);
    const hb: Heartbeat | null = hbRaw ? JSON.parse(hbRaw as string) : null;
    const lastHeartbeatMs = hb?.ms ?? null;
    const ageMs = lastHeartbeatMs !== null ? now - lastHeartbeatMs : null;
    const online = ageMs !== null && ageMs <= STALE_MS;
    res.status(200).json({
      network: "hedera-testnet",
      serverTimeMs: now,
      runner: {
        online,
        lastHeartbeatMs,
        ageMs,
        spentTinybar: hb?.spentTinybar ?? "0",
        capTinybar: hb?.capTinybar ?? "0",
      },
      queue: { depth: Number(depthRaw) || 0, processingId: hb?.processingId ?? null },
      mode: online ? "live" : "replay",
      replay: !online,
      kvConfigured: true,
    });
  } catch {
    res.status(200).json({ ...offline, kvConfigured: true, error: "kv_unreachable" });
  }
}
