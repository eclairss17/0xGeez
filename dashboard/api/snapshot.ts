// GET /api/snapshot — the live roster snapshot the runner pushes after each job (docs/API.md §13). When
// absent (runner has not pushed one), returns 404 so the dashboard falls back to data/snapshot.json
// (REPLAY). Read-only: uses the Upstash read-only token (§14). This never writes.
import { KEYS, kvReadConfigured, redisRead, type ApiReq, type ApiRes } from "./_kv.js";

export default async function handler(_req: ApiReq, res: ApiRes): Promise<void> {
  if (!kvReadConfigured()) {
    res.status(503).json({ error: "kv_unconfigured" });
    return;
  }
  try {
    const stored = (await redisRead(["GET", KEYS.snapshot])) as string | null;
    if (!stored) {
      res.status(404).json({ error: "not_found" });
      return;
    }
    res.status(200).json(JSON.parse(stored)); // Snapshot (docs/API.md §11/§13)
  } catch {
    res.status(502).json({ error: "kv_unreachable" });
  }
}
