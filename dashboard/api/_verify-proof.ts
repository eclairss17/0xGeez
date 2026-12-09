// Pure, side-effect-free logic for GET /api/verify-proof (handler in verify-proof.ts). Kept free of KV,
// fs and child_process so it is unit-testable with an injected ("mocked") exec: the handler wires the
// real execFile, these functions decide validity, map failures to SAFE reasons (no stack/paths), parse
// the verifier's output into the response, and decide rate limiting. Security notes live in the handler.

/** The ONLY accepted input values. Anything else is a 400 — no paths, no other parameters. */
export const ALLOWED_N = [16, 64] as const;
export type AllowedN = (typeof ALLOWED_N)[number];

export interface Cpu { avx2: boolean; pclmulqdq: boolean }

export interface VerifyResult {
  available: boolean;
  n_claims?: number;
  proof_bytes?: number;
  median_verify_ms?: number;
  flip_proof_byte?: string;
  change_claim_message?: string;
  ok?: boolean;
  reason?: string;
  cpu: Cpu;
  source: "vercel-serverless";
}

/** Validate the `n` query param against the allowlist. Returns the number or null (-> 400). */
export function validateN(raw: unknown): AllowedN | null {
  const s = Array.isArray(raw) ? raw[0] : raw;
  if (typeof s !== "string" || !/^\d+$/.test(s)) return null;
  const n = Number(s);
  return (ALLOWED_N as readonly number[]).includes(n) ? (n as AllowedN) : null;
}

/** Detect AVX2 / PCLMULQDQ support from /proc/cpuinfo text (the binary is built for them). */
export function cpuFlagsFrom(cpuinfo: string): Cpu {
  return { avx2: /\bavx2\b/.test(cpuinfo), pclmulqdq: /\bpclmulqdq\b/.test(cpuinfo) };
}

/** An execFile failure, mapped to a SHORT fixed reason. Never surface the error message, stack or paths. */
export function mapExecError(err: unknown): string {
  const e = (err ?? {}) as { signal?: string; killed?: boolean; code?: string };
  if (e.signal === "SIGILL") return "cpu_unsupported";                 // binary needs AVX2/PCLMULQDQ
  if (e.killed || e.signal === "SIGTERM") return "timeout";            // execFile timeout
  if (e.code === "ENOENT") return "binary_unavailable";
  if (e.code === "ERR_CHILD_PROCESS_STDIO_MAXBUFFER") return "output_too_large";
  return "verifier_error";
}

export function unavailable(reason: string, cpu: Cpu): VerifyResult {
  return { available: false, reason, cpu, source: "vercel-serverless" };
}

/** Map the verifier's one-line JSON (`leanagg-bench verify`) into the response shape. Throws on bad JSON. */
export function parseVerifyOutput(stdout: string, cpu: Cpu): VerifyResult {
  const j = JSON.parse(stdout) as {
    n_claims: number; proof_bytes: number; median_verify_ms: number;
    negative_flip_proof_byte: string; negative_change_claim_message: string; ok: boolean;
  };
  return {
    available: true,
    n_claims: j.n_claims,
    proof_bytes: j.proof_bytes,
    median_verify_ms: j.median_verify_ms,
    flip_proof_byte: j.negative_flip_proof_byte,
    change_claim_message: j.negative_change_claim_message,
    ok: j.ok,
    cpu,
    source: "vercel-serverless",
  };
}

/** True when the request is over a limit. Minute-bucket counts come from the KV INCRs. */
export function rateVerdict(globalCount: number, ipCount: number, limits = { global: 20, ip: 5 }): boolean {
  return globalCount > limits.global || ipCount > limits.ip;
}

/** An injected runner that mirrors execFile: resolves stdout, rejects with an error carrying signal/code/killed. */
export type Exec = (bin: string, args: string[]) => Promise<string>;

/** Run the verifier (via the injected exec) and produce the response, falling back to available:false on
 *  any failure. `n` is pre-validated; binary/proof paths are fixed server-side (no user input). */
export async function verifyProof(opts: {
  binary: string | null;
  proof: { bin: string; claims: string } | null;
  cpu: Cpu;
  exec: Exec;
}): Promise<VerifyResult> {
  if (!opts.binary || !opts.proof) return unavailable("assets_unavailable", opts.cpu);
  let stdout: string;
  try {
    stdout = await opts.exec(opts.binary, ["verify", opts.proof.bin, opts.proof.claims]);
  } catch (err) {
    return unavailable(mapExecError(err), opts.cpu);
  }
  try {
    return parseVerifyOutput(stdout, opts.cpu);
  } catch {
    return unavailable("unexpected_output", opts.cpu);
  }
}
