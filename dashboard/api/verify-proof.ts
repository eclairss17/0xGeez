// GET /api/verify-proof?n=16|64 — runs the committed leanVM Rust verifier against the committed proof for
// n and returns the result, so the public dashboard can verify a proof live, exactly like the terminal
// `leanagg-bench verify <proof.bin> <claims.json>` command.
//
// SECURITY (builder-security): this is a PUBLIC endpoint — same anonymous audience as the sibling
// /api/proof on the public demo dashboard — so it is intentionally unauthenticated (auth would lock out
// the audience the page exists for). The abuse surface is command execution, bounded as follows:
//   - the ONLY input is `n` from a fixed allowlist {16,64}; anything else is 400. No paths from the user.
//   - the proof/claims paths are fixed server-side, derived from the allowlisted n.
//   - execFile with NO shell and fixed args (`verify <bin> <claims>`) — no shell-injection surface.
//   - an 8 s timeout + a stdout size cap bound CPU/memory; Upstash rate limits (20/min global, 5/min/IP)
//     and a 60 s in-memory cache bound request volume.
//   - failures return 200 { available:false, reason, cpu } with only short fixed reasons — never a stack
//     trace, error message or filesystem path.
// The bundled binary is the portable baseline-x86-64 dist build (no AVX2/PCLMULQDQ needed); the `cpu`
// field is informational only — availability never gates on CPU flags.
// It holds no Hedera key and runs no transaction. REPLAY/LIVE and the other endpoints are untouched.
import { execFile } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { kvConfigured, redis, clientIp, type ApiReq, type ApiRes } from "./_kv.js";
import {
  validateN, cpuFlagsFrom, rateVerdict, verifyProof, type Cpu, type VerifyResult,
} from "./_verify-proof.js";

const TIMEOUT_MS = 8_000;
const MAX_OUTPUT = 256 * 1024; // 256 KB stdout cap
const CACHE_MS = 60_000;

// Bundled by vercel.json functions.includeFiles (verify-assets/**). Falls back to the repo bench paths
// for local dev. VERIFY_ASSETS_DIR overrides the bundle location.
const ASSETS = process.env.VERIFY_ASSETS_DIR ?? join(process.cwd(), "verify-assets");
const BENCH = join(process.cwd(), "..", "bench");

function firstExisting(...candidates: string[]): string | null {
  for (const c of candidates) { if (existsSync(c)) return c; }
  return null;
}
function binaryPath(): string | null {
  // The deployed binary is the PORTABLE dist build (baseline x86-64, no AVX2/PCLMULQDQ required), bundled
  // at verify-assets/leanagg-verify. The bench dist path is the local-dev fallback — never the AVX2
  // target/release build.
  return firstExisting(join(ASSETS, "leanagg-verify"), join(BENCH, "leanagg", "dist", "leanagg-verify"));
}
function proofPaths(n: number): { bin: string; claims: string } | null {
  const bin = firstExisting(join(ASSETS, `agg-n${n}.bin`), join(BENCH, "results", "proofs", `agg-n${n}.bin`));
  const claims = firstExisting(join(ASSETS, `agg-n${n}.claims.json`), join(BENCH, "results", "proofs", `agg-n${n}.claims.json`));
  return bin && claims ? { bin, claims } : null;
}

function cpuFlags(): Cpu {
  try { return cpuFlagsFrom(readFileSync("/proc/cpuinfo", "utf8")); } catch { return { avx2: false, pclmulqdq: false }; }
}

// execFile wrapped as a promise, with the timeout + output cap applied here (the logic module is exec-agnostic).
const execVerify = (bin: string, args: string[]): Promise<string> =>
  new Promise((resolve, reject) => {
    execFile(bin, args, { timeout: TIMEOUT_MS, maxBuffer: MAX_OUTPUT, windowsHide: true }, (err, stdout) => {
      if (err) reject(err); else resolve(stdout);
    });
  });

// 60 s in-memory cache per n (warm-lambda best-effort; the KV limits bound cold volume).
const cache = new Map<number, { at: number; body: VerifyResult }>();

/** 20 req/min global + 5 req/min per IP via Upstash minute buckets. Fails open (no limit) if KV errors. */
async function overRateLimit(ip: string): Promise<boolean> {
  if (!kvConfigured()) return false;
  const minute = Math.floor(Date.now() / 60_000);
  const gKey = `0xgeez:vp:g:${minute}`;
  const ipKey = `0xgeez:vp:ip:${minute}:${ip}`;
  try {
    const [g, i] = await Promise.all([redis(["INCR", gKey]), redis(["INCR", ipKey])]);
    await Promise.all([redis(["EXPIRE", gKey, 90]), redis(["EXPIRE", ipKey, 90])]);
    return rateVerdict(Number(g), Number(i));
  } catch {
    return false;
  }
}

export default async function handler(req: ApiReq, res: ApiRes): Promise<void> {
  const cpu = cpuFlags();
  const n = validateN(req.query?.n);
  if (n === null) {
    res.status(400).json({ error: "invalid_n", allowed: [16, 64] });
    return;
  }

  const hit = cache.get(n);
  if (hit && Date.now() - hit.at < CACHE_MS) { res.status(200).json(hit.body); return; }

  if (await overRateLimit(clientIp(req))) {
    res.status(429).json({ error: "rate_limited", retryAfterMs: 60_000 - (Date.now() % 60_000) });
    return;
  }

  const body = await verifyProof({ binary: binaryPath(), proof: proofPaths(n), cpu, exec: execVerify });
  if (body.available) cache.set(n, { at: Date.now(), body });
  res.status(200).json(body); // always 200 on a reached verifier path; the UI falls back on available:false
}
