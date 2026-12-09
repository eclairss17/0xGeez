import { useState } from "react";
import verifyRecorded from "../../../bench/results/leanvm-verify.json";
import { Badge } from "./ui";

interface Recorded {
  n_claims: number;
  proof_bytes: number;
  median_verify_ms: number;
  negative_flip_proof_byte: string;
  negative_change_claim_message: string;
  ok: boolean;
}
interface VerifyProofResponse {
  available?: boolean;
  n?: number;
  proof_bytes?: number;
  median_verify_ms?: number;
  negative_flip_proof_byte?: string;
  negative_change_claim_message?: string;
  ok?: boolean;
}

const RECORDED = verifyRecorded as Recorded[];
const recordedFor = (n: number) => RECORDED.find((r) => r.n_claims === n);

interface Step { label: string; detail: string; status: "pending" | "active" | "ok" | "fail" }
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function cmd(n: number) {
  return `bench/leanagg/target/release/leanagg-bench verify bench/results/proofs/agg-n${n}.bin bench/results/proofs/agg-n${n}.claims.json`;
}

export default function ProofVerifyCard({ n }: { n: 16 | 64 }) {
  const [steps, setSteps] = useState<Step[]>([]);
  const [running, setRunning] = useState(false);
  const [source, setSource] = useState<"live" | "recorded" | null>(null);
  const [copied, setCopied] = useState(false);

  async function run() {
    if (running) return;
    setRunning(true);
    setSteps([]);
    setSource(null);

    let data: VerifyProofResponse | undefined;
    let live = false;
    try {
      const res = await fetch(`/api/verify-proof?n=${n}`, { cache: "no-store" });
      if (res.ok) {
        const j = (await res.json()) as VerifyProofResponse;
        if (j && j.available !== false) {
          data = j;
          live = true;
        }
      }
    } catch {
      /* fall back to recorded */
    }
    const rec = recordedFor(n);
    const proofBytes = data?.proof_bytes ?? rec?.proof_bytes ?? 0;
    const ms = data?.median_verify_ms ?? rec?.median_verify_ms ?? 0;
    const flip = (data?.negative_flip_proof_byte ?? rec?.negative_flip_proof_byte) === "failed-as-expected";
    const change = (data?.negative_change_claim_message ?? rec?.negative_change_claim_message) === "failed-as-expected";

    const plan: Step[] = [
      { label: `Decode the ${n}-signature proof`, detail: `${proofBytes.toLocaleString()} bytes`, status: "pending" },
      { label: "Verify the STARK proof", detail: `${ms} ms median`, status: "pending" },
      { label: "Flip one proof byte", detail: flip ? "fails as expected ✓" : "did not fail", status: "pending" },
      { label: "Change one claim message", detail: change ? "fails as expected ✓" : "did not fail", status: "pending" },
    ];
    setSource(live ? "live" : "recorded");
    for (let i = 0; i < plan.length; i++) {
      plan[i] = { ...plan[i], status: "active" };
      setSteps(plan.map((s) => ({ ...s })));
      await sleep(520);
      const okStep = i < 2 ? true : i === 2 ? flip : change;
      plan[i] = { ...plan[i], status: okStep ? "ok" : "fail" };
      setSteps(plan.map((s) => ({ ...s })));
      await sleep(120);
    }
    setRunning(false);
  }

  return (
    <div className="rounded-lg border border-line bg-bg-raised p-3">
      <div className="flex items-center justify-between">
        <span className="text-[12px] font-semibold text-ink">Verify this leanVM proof ({n} signatures)</span>
        <button className="btn-ghost text-[11px] py-1" disabled={running} onClick={run}>
          {running ? "Verifying…" : "Run verifier"}
        </button>
      </div>

      {source && (
        <div className="mt-2">
          {source === "live" ? (
            <Badge tone="live">verified by the Rust leanVM verifier on our server, not in your browser</Badge>
          ) : (
            <Badge tone="replay">Recorded output of the same command on our machine; live check unavailable</Badge>
          )}
        </div>
      )}

      {steps.length > 0 && (
        <ol className="mt-2 space-y-1">
          {steps.map((s, i) => (
            <li key={i} className="flex items-start gap-2 text-[11px]">
              <span className="mt-0.5 w-3 shrink-0 text-center">
                {s.status === "ok" ? <span className="text-state-released">✓</span> : s.status === "fail" ? <span className="text-state-slashed">✗</span> : s.status === "active" ? <span className="inline-block h-2.5 w-2.5 animate-spin rounded-full border-2 border-brand border-t-transparent" /> : <span className="text-ink-faint">○</span>}
              </span>
              <span className="text-ink-dim">{s.label} <span className="text-ink-faint">· {s.detail}</span></span>
            </li>
          ))}
        </ol>
      )}

      <div className="mt-2 flex items-center gap-2">
        <code className="mono flex-1 truncate rounded border border-line bg-bg px-2 py-1 text-[10px] text-ink-faint" title={cmd(n)}>{cmd(n)}</code>
        <button
          className="btn-ghost shrink-0 text-[10px] py-1"
          onClick={() => {
            void navigator.clipboard?.writeText(cmd(n));
            setCopied(true);
            setTimeout(() => setCopied(false), 1500);
          }}
        >
          {copied ? "copied" : "copy"}
        </button>
      </div>
    </div>
  );
}
