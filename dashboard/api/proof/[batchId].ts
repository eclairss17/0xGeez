// GET /api/proof/:batchId — returns the leanVM aggregate proof (base64) the watcher stored for a batch,
// so the dashboard can show / re-verify it. Read-only; the runner writes the key directly to KV. The
// full proof (~165 KB) lives in KV with a 7-day TTL; only its sha256 ever went to HCS.
import { kvReadConfigured, redisRead, type ApiReq, type ApiRes } from "../_kv.js";

export default async function handler(req: ApiReq, res: ApiRes): Promise<void> {
  const raw = req.query?.batchId;
  const batchId = Array.isArray(raw) ? raw[0] : raw;
  if (!batchId) {
    res.status(400).json({ error: "missing_batchId" });
    return;
  }
  if (!kvReadConfigured()) {
    res.status(503).json({ error: "kv_unconfigured" });
    return;
  }
  try {
    const stored = (await redisRead(["GET", `0xgeez:proof:${batchId}`])) as string | null;
    if (!stored) {
      res.status(404).json({ error: "not_found", batchId });
      return;
    }
    res.status(200).json({ batchId, ...JSON.parse(stored) }); // { proofBase64, proofSha256, n, proveMs }
  } catch {
    res.status(502).json({ error: "kv_unreachable" });
  }
}
