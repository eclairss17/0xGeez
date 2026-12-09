import { describe, it, expect } from "vitest";
import { createHash } from "node:crypto";
import { readFileSync, existsSync, statSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import {
  validateN, cpuFlagsFrom, mapExecError, parseVerifyOutput, rateVerdict, verifyProof, type Exec,
} from "../api/_verify-proof.js";

// The deployed binary MUST be the portable dist build (baseline x86-64, no AVX2), never the AVX2
// target/release build — pin its identity (thread 73 feasibility evidence) so a wrong artifact fails CI.
const BINARY_SHA256 = "87732d1637bb6f4b09a2eebd59c0f15cf5bd04d1c710b3907b58dcd35185f483";
const BINARY_BYTES = 4_177_120;
const BINARY = join(dirname(fileURLToPath(import.meta.url)), "..", "verify-assets", "leanagg-verify");

const cpu = { avx2: true, pclmulqdq: true };
const proof = { bin: "/srv/verify-assets/agg-n16.bin", claims: "/srv/verify-assets/agg-n16.claims.json" };
// A real `leanagg-bench verify` line (captured).
const REAL = JSON.stringify({
  file: "agg-n16.bin", n_claims: 16, proof_bytes: 162960, verify_ms: [22.5, 24.58, 28.0],
  median_verify_ms: 24.58, negative_flip_proof_byte: "failed-as-expected",
  negative_change_claim_message: "failed-as-expected", ok: true,
});

describe("verify-proof: input allowlist", () => {
  it("accepts only 16 and 64", () => {
    expect(validateN("16")).toBe(16);
    expect(validateN("64")).toBe(64);
    expect(validateN(["16"])).toBe(16); // array query param
  });
  it("rejects everything else (-> 400)", () => {
    for (const bad of ["32", "0", "15", "abc", "16abc", "-16", "16.0", "", " 16", undefined, null, "../etc/passwd"]) {
      expect(validateN(bad)).toBeNull();
    }
  });
});

describe("verify-proof: cpu flag detection", () => {
  it("reads avx2 / pclmulqdq from cpuinfo text", () => {
    expect(cpuFlagsFrom("flags : fpu vme avx2 pclmulqdq sse")).toEqual({ avx2: true, pclmulqdq: true });
    expect(cpuFlagsFrom("flags : fpu vme sse")).toEqual({ avx2: false, pclmulqdq: false });
  });
});

describe("verify-proof: execFile error -> safe reason (no stack/paths)", () => {
  const SAFE = new Set(["cpu_unsupported", "timeout", "binary_unavailable", "output_too_large", "verifier_error"]);
  it("maps SIGILL, timeout, ENOENT, maxbuffer and generic errors", () => {
    expect(mapExecError({ signal: "SIGILL" })).toBe("cpu_unsupported");
    expect(mapExecError({ killed: true, signal: "SIGTERM" })).toBe("timeout");
    expect(mapExecError({ signal: "SIGTERM" })).toBe("timeout");
    expect(mapExecError({ code: "ENOENT" })).toBe("binary_unavailable");
    expect(mapExecError({ code: "ERR_CHILD_PROCESS_STDIO_MAXBUFFER" })).toBe("output_too_large");
    expect(mapExecError({ message: "/srv/secret/path blew up\n at foo" })).toBe("verifier_error");
  });
  it("never returns anything but a fixed short reason (no leaked message/path)", () => {
    const reason = mapExecError(new Error("boom at /var/task/verify-assets/leanagg-verify:42"));
    expect(SAFE.has(reason)).toBe(true);
    expect(reason).not.toMatch(/\/|leanagg|secret|boom/);
  });
});

describe("verify-proof: response shape", () => {
  it("maps the verifier JSON into the public response", () => {
    const r = parseVerifyOutput(REAL, cpu);
    expect(r).toEqual({
      available: true, n_claims: 16, proof_bytes: 162960, median_verify_ms: 24.58,
      flip_proof_byte: "failed-as-expected", change_claim_message: "failed-as-expected",
      ok: true, cpu, source: "vercel-serverless",
    });
  });
});

describe("verify-proof: rate-limit verdict", () => {
  it("limits over 20/min global or 5/min per IP", () => {
    expect(rateVerdict(20, 5)).toBe(false);
    expect(rateVerdict(21, 1)).toBe(true);
    expect(rateVerdict(1, 6)).toBe(true);
    expect(rateVerdict(20, 6)).toBe(true);
  });
});

describe("verify-proof: verifyProof with a mocked execFile", () => {
  const ok: Exec = async () => REAL;
  it("returns available:true with the parsed result on success", async () => {
    const r = await verifyProof({ binary: "/b/leanagg-verify", proof, cpu, exec: ok });
    expect(r.available).toBe(true);
    expect(r.ok).toBe(true);
    expect(r.n_claims).toBe(16);
    expect(r.source).toBe("vercel-serverless");
  });

  it("SIGILL -> 200 available:false cpu_unsupported (fallback), with cpu echoed", async () => {
    const sigill: Exec = async () => { throw { signal: "SIGILL" }; };
    const r = await verifyProof({ binary: "/b/leanagg-verify", proof, cpu, exec: sigill });
    expect(r).toEqual({ available: false, reason: "cpu_unsupported", cpu, source: "vercel-serverless" });
  });

  it("timeout -> available:false timeout", async () => {
    const slow: Exec = async () => { throw { killed: true, signal: "SIGTERM" }; };
    const r = await verifyProof({ binary: "/b/leanagg-verify", proof, cpu, exec: slow });
    expect(r.available).toBe(false);
    expect(r.reason).toBe("timeout");
  });

  it("missing binary/proof -> available:false assets_unavailable (exec never called)", async () => {
    let called = false;
    const spy: Exec = async () => { called = true; return REAL; };
    const r = await verifyProof({ binary: null, proof, cpu, exec: spy });
    expect(r.available).toBe(false);
    expect(r.reason).toBe("assets_unavailable");
    expect(called).toBe(false);
  });

  it("garbage stdout -> available:false unexpected_output", async () => {
    const junk: Exec = async () => "not json";
    const r = await verifyProof({ binary: "/b/leanagg-verify", proof, cpu, exec: junk });
    expect(r.available).toBe(false);
    expect(r.reason).toBe("unexpected_output");
  });

describe("verify-proof: bundled binary identity (must be the portable dist build, not the AVX2 build)", () => {
  it("the bundled verify-assets/leanagg-verify matches the pinned sha256 and size", () => {
    expect(existsSync(BINARY), "verify-assets/leanagg-verify must be committed (the portable dist build)").toBe(true);
    expect(statSync(BINARY).size).toBe(BINARY_BYTES);
    const sha = createHash("sha256").update(readFileSync(BINARY)).digest("hex");
    expect(sha).toBe(BINARY_SHA256);
  });
});
});
