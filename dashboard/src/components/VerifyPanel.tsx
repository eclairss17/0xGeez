import { useEffect, useMemo, useRef, useState } from "react";
import type { BatchProof, DataSource, Payment } from "../lib/datasource";
import type { Mode } from "../hooks/useDashboard";
import { verifyBundle, tamperMessage } from "../lib/crypto";
import { loadRegistryRoots, type RegistryState } from "../lib/onchain";
import { Badge, SectionHeader } from "./ui";
import { shortHash } from "../lib/format";
import ProofVerifyCard from "./ProofVerifyCard";

type DispState = "pending" | "active" | "ok" | "bad" | "info";
interface Disp {
  label: string;
  detail: string;
  state: DispState;
}

export default function VerifyPanel({
  ds,
  payments,
  selectedId,
  onSelect,
  mode,
}: {
  ds: DataSource;
  payments: Payment[];
  selectedId: string | null;
  onSelect: (id: string) => void;
  mode: Mode;
}) {
  const newest = useMemo(
    () => (payments.length ? payments.reduce((a, b) => (b.createdMs > a.createdMs ? b : a)) : null),
    [payments],
  );
  const selected = useMemo(
    () => payments.find((p) => p.id === selectedId) ?? newest,
    [payments, selectedId, newest],
  );

  const [tamper, setTamper] = useState(false);
  const [reveal, setReveal] = useState(0);
  const [running, setRunning] = useState(false);
  const timer = useRef<number>(0);

  // On-chain AgentRegistry roots (read once via eth_call).
  const [reg, setReg] = useState<RegistryState | null>(null);
  useEffect(() => {
    let alive = true;
    void loadRegistryRoots().then((r) => alive && setReg(r));
    return () => {
      alive = false;
    };
  }, []);

  // Tier-2 leanVM proof.
  const [proof, setProof] = useState<BatchProof | null>(null);
  const [proofLoading, setProofLoading] = useState(false);
  useEffect(() => {
    let alive = true;
    if (selected?.batchId) {
      setProof(null);
      setProofLoading(true);
      void ds.getProof(selected.batchId).then((p) => {
        if (!alive) return;
        setProof(p);
        setProofLoading(false);
      });
    } else {
      setProof(null);
      setProofLoading(false);
    }
    return () => {
      alive = false;
    };
  }, [ds, selected?.batchId]);

  const result = useMemo(() => {
    if (!selected) return null;
    const msg = tamper ? tamperMessage(selected.verify.message) : selected.verify.message;
    return verifyBundle(selected.verify, msg);
  }, [selected, tamper]);

  // Step 3: compare the recomputed key root to the keys registered on-chain in AgentRegistry.
  const regRow: Disp = useMemo(() => {
    const base = "Check agent key on-chain (AgentRegistry eth_call)";
    if (!selected) return { label: base, detail: "", state: "pending" };
    if (!reg) return { label: base, detail: "querying AgentRegistry…", state: "active" };
    if (!reg.rpcOk)
      return { label: base, detail: "on-chain read unavailable — key checked against the signature only", state: "info" };
    const root = selected.verify.root.toLowerCase();
    if (reg.roots.has(root))
      return { label: base, detail: `root registered on-chain in AgentRegistry · ${shortHash(selected.verify.root, 8, 6)}`, state: "ok" };
    return { label: base, detail: "recorded/demo key — not among the on-chain-registered agent keys", state: "info" };
  }, [selected, reg]);

  const display: Disp[] = useMemo(() => {
    if (!result) return [];
    const sig = result.steps.slice(0, 2).map<Disp>((s) => ({ label: s.label, detail: s.detail, state: s.ok ? "ok" : "bad" }));
    const pool = result.steps.slice(2).map<Disp>((s) => ({ label: s.label, detail: s.detail, state: s.ok ? "ok" : "bad" }));
    return [...sig, regRow, ...pool];
  }, [result, regRow]);

  useEffect(() => {
    if (!display.length) return;
    setRunning(true);
    setReveal(0);
    window.clearInterval(timer.current);
    timer.current = window.setInterval(() => {
      setReveal((r) => {
        if (r >= display.length) {
          window.clearInterval(timer.current);
          setRunning(false);
          return r;
        }
        return r + 1;
      });
    }, 460);
    return () => window.clearInterval(timer.current);
    // re-run reveal only when the payment or tamper toggle changes, not on reg load
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selected?.id, tamper, result]);

  if (!selected || !result) return null;
  const done = !running && reveal >= display.length;
  const verdict = done ? result.ok : null; // crypto verdict; registry step is informational
  const onChain = Boolean(selected.hashscanUrl);

  return (
    <section id="verify" className="section">
      <SectionHeader
        index="02"
        kicker="Don't trust us"
        title="Verify a payment in your own browser"
        blurb="This runs the exact WOTS+/XMSS and RFC 6962 code the signer and the Solidity contract use. Step 3 reads the agent's key from the on-chain AgentRegistry. Toggle one tampered byte and watch it fail."
      />

      <div className="grid gap-4 lg:grid-cols-[320px_1fr]">
        <div className="card flex flex-col p-4">
          <span className="section-title">Pick a payment</span>
          <div className="mt-2 max-h-56 space-y-1.5 overflow-y-auto pr-1">
            {payments.slice(0, 10).map((p) => (
              <button
                key={p.id}
                onClick={() => onSelect(p.id)}
                className={`flex w-full items-center justify-between rounded-lg border px-2.5 py-1.5 text-left text-xs transition-colors ${
                  p.id === selected.id ? "border-brand/50 bg-brand/10" : "border-line bg-bg-raised hover:bg-bg-hover"
                }`}
              >
                <span className="mono text-ink">{shortHash(p.id, 6, 4)}</span>
                <span className="text-ink-faint">{p.hashscanUrl ? p.route : `${p.route} · recorded`}</span>
              </button>
            ))}
          </div>

          <label className="mt-4 flex cursor-pointer items-center justify-between rounded-lg border border-line bg-bg-raised px-3 py-2.5">
            <span className="text-sm text-ink">
              Tamper one byte
              <span className="block text-[11px] text-ink-faint">flip a bit of the signed message</span>
            </span>
            <input
              type="checkbox"
              checked={tamper}
              onChange={(e) => setTamper(e.target.checked)}
              className="relative h-4 w-8 cursor-pointer appearance-none rounded-full bg-line transition-colors before:absolute before:left-0.5 before:top-0.5 before:h-3 before:w-3 before:rounded-full before:bg-white before:transition-transform checked:bg-brand checked:before:translate-x-4"
            />
          </label>

          <div
            className={`mt-4 rounded-xl border p-4 text-center transition-colors ${
              verdict === null ? "border-line bg-bg-raised" : verdict ? "border-state-released/40 bg-state-released/10" : "border-state-slashed/40 bg-state-slashed/10"
            }`}
          >
            <div className="text-4xl">{verdict === null ? "⏳" : verdict ? "✓" : "✗"}</div>
            <div className={`mt-1 text-sm font-semibold ${verdict === null ? "text-ink-dim" : verdict ? "text-state-released" : "text-state-slashed"}`}>
              {verdict === null ? "Recomputing…" : verdict ? "Signature verified" : "Verification failed"}
            </div>
            {done && tamper && !verdict && <div className="mt-1 text-[11px] text-ink-dim">One flipped byte breaks the hash chain — exactly as it should.</div>}
          </div>
        </div>

        <div className="space-y-4">
          <div className="card p-4">
            <div className="mb-3 flex items-center justify-between">
              <span className="section-title">
                Tier 1 · WOTS+ / keccak{" "}
                <span className="text-ink-faint">{onChain ? "— verified on Hedera" : "— recomputed in your browser"}</span>
              </span>
              <div className="flex items-center gap-2">
                {tamper && <Badge tone="danger">tampered input</Badge>}
                {onChain ? <Badge tone="ok">on-chain tx</Badge> : <Badge tone="replay">recorded</Badge>}
                {selected.verify.pool && <Badge tone="neutral">pooled claim</Badge>}
              </div>
            </div>
            <ol className="space-y-2">
              {display.map((s, i) => (
                <StepRow key={i} step={s} shown={i < reveal} spinning={i === reveal - 1 && running} regLoading={!reg} />
              ))}
            </ol>
            <div className="mt-4 rounded-lg border border-line bg-bg px-3 py-2 text-[11px] text-ink-faint">
              <span className="text-ink-dim">message</span> <span className="mono">{shortHash(selected.verify.message, 10, 8)}</span>
              {" · "}
              <span className="text-ink-dim">root</span> <span className="mono">{shortHash(selected.verify.root, 10, 8)}</span>
            </div>
          </div>

          <Tier2 proof={proof} loading={proofLoading} pooled={Boolean(selected.batchId)} index={selected.verify.pool?.index} />

          <div className="card p-4">
            <span className="section-title">Verify a committed leanVM proof</span>
            <div className="mt-3 grid gap-3 sm:grid-cols-2">
              <ProofVerifyCard n={16} />
              <ProofVerifyCard n={64} />
            </div>
          </div>
        </div>
      </div>
      {mode === "LIVE" && <p className="mt-3 text-[11px] text-ink-faint">LIVE: showing the newest payment by default.</p>}
    </section>
  );
}

function icon(state: DispState) {
  if (state === "ok") return <span className="text-state-released">✓</span>;
  if (state === "bad") return <span className="text-state-slashed">✗</span>;
  if (state === "info") return <span className="text-state-locked">ℹ</span>;
  return <span className="inline-block h-3.5 w-3.5 animate-spin rounded-full border-2 border-brand border-t-transparent" />;
}

function StepRow({ step, shown, spinning, regLoading }: { step: Disp; shown: boolean; spinning: boolean; regLoading: boolean }) {
  const isReg = step.label.startsWith("Check agent key");
  const show = shown;
  const state: DispState = !show ? "pending" : spinning ? "active" : isReg && regLoading ? "active" : step.state;
  return (
    <li className={`flex items-start gap-3 rounded-lg border px-3 py-2 transition-all duration-300 ${show ? "border-line bg-bg-raised opacity-100" : "border-transparent opacity-30"}`}>
      <span className="mt-0.5 w-4 shrink-0 text-center">{!show ? <span className="text-ink-faint">○</span> : icon(state)}</span>
      <div className="min-w-0">
        <div className="text-[13px] text-ink">{step.label}</div>
        <div className="mono truncate text-[11px] text-ink-faint">{step.detail}</div>
      </div>
    </li>
  );
}

function Tier2({ proof, loading, pooled, index }: { proof: BatchProof | null; loading: boolean; pooled: boolean; index?: number }) {
  if (!pooled) {
    return (
      <div className="card p-4">
        <span className="section-title">
          Tier 2 · leanXMSS / leanVM <span className="text-ink-faint">— aggregated off-chain</span>
        </span>
        <p className="mt-2 text-[12px] text-ink-dim">
          Direct payment — settled with a single Tier-1 signature, not folded into a batch. Pooled payments carry a second,
          aggregated endorsement here.
        </p>
      </div>
    );
  }
  const kb = proof ? Math.round(proof.proofBytes / 1024) : null;
  const shaMatch = proof ? proof.sha256 === proof.hcsMessageSha256 : null;
  const covers = proof ? (proof.claimIndices ? (index === undefined ? true : proof.claimIndices.includes(index)) : true) && shaMatch : null;
  return (
    <div className="card p-4">
      <div className="mb-3 flex items-center justify-between">
        <span className="section-title">
          Tier 2 · leanXMSS / leanVM <span className="text-ink-faint">— aggregated off-chain</span>
        </span>
        {proof?.simulated && <Badge tone="sim">Simulated</Badge>}
      </div>
      {!proof ? (
        <p className="text-[12px] text-ink-dim">
          {loading ? "Fetching batch proof…" : "Tier-2 aggregate not posted yet for this batch — the pool's bonded flow lands after the funded redeploy. Tier-1 above is live and verifiable now."}
        </p>
      ) : (
        <>
          <div className="grid grid-cols-3 gap-2">
            <Mini label="signatures" value={`${proof.n}`} />
            <Mini label="proof size" value={`${kb} KB`} />
            <Mini label="prove time" value={`${(proof.proveMs / 1000).toFixed(1)} s`} />
          </div>
          <ul className="mt-3 space-y-1.5 text-[12px]">
            <Check ok={!!shaMatch} label="Proof sha256 matches the HCS data-availability message" detail={shortHash(proof.sha256, 8, 6)} />
            <Check ok={!!covers} label="Proof covers this payment (claim present in the batch)" />
          </ul>
        </>
      )}
    </div>
  );
}

function Mini({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-lg border border-line bg-bg-raised px-2.5 py-2 text-center">
      <div className="text-[10px] uppercase tracking-wider text-ink-faint">{label}</div>
      <div className="mono mt-0.5 text-sm font-semibold text-ink">{value}</div>
    </div>
  );
}

function Check({ ok, label, detail }: { ok: boolean; label: string; detail?: string }) {
  return (
    <li className="flex items-start gap-2">
      <span className={`mt-0.5 ${ok ? "text-state-released" : "text-state-slashed"}`}>{ok ? "✓" : "✗"}</span>
      <span className="text-ink-dim">
        {label}
        {detail && <span className="mono text-ink-faint"> · {detail}</span>}
      </span>
    </li>
  );
}
