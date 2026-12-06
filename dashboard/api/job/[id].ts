// GET /api/job/:id — the LIVE job record the runner writes per step (docs/API.md §12). Read-only: uses
// the Upstash read-only token (§14). The runner owns writing `0xgeez:job:<id>`; this never writes.
import { KEYS, kvReadConfigured, redisRead, type ApiReq, type ApiRes } from "../_kv.js";

export default async function handler(req: ApiReq, res: ApiRes): Promise<void> {
  const raw = req.query?.id;
  const id = Array.isArray(raw) ? raw[0] : raw;
  if (!id) {
    res.status(400).json({ error: "missing_id" });
    return;
  }
  if (!kvReadConfigured()) {
    res.status(503).json({ error: "kv_unconfigured" });
    return;
  }
  try {
    const stored = (await redisRead(["GET", `${KEYS.job}${id}`])) as string | null;
    if (!stored) {
      res.status(404).json({ error: "not_found", id });
      return;
    }
    res.status(200).json(JSON.parse(stored)); // JobRecord (docs/API.md §12)
  } catch {
    res.status(502).json({ error: "kv_unreachable" });
  }
}
