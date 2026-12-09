import {
  REPRO_NOTE,
  SIG_SIZES,
  SPHINCS_SIG_BYTES,
  OUR_SIG_BYTES,
  FALCON_GAS,
  PROOF_ROWS,
  SIZE_BREAK_EVEN,
  APPROVAL,
  SETTLE_DIRECT,
  RS_256,
  RS_SHIPPED_RATE,
  WSWEEP,
  WSWEEP_SHIPPED,
} from "../lib/benchmarks";
import { BENCH } from "../lib/bench";
import { Badge } from "./ui";
import ProofVerifyCard from "./ProofVerifyCard";

const fmtGas = (n: number) => n.toLocaleString();
const fmtBytes = (n: number) => (n >= 1_000_000 ? `${(n / 1_000_000).toFixed(2)} MB` : n >= 1000 ? `${Math.round(n / 1000)} KB` : `${n} B`);
const log10 = (n: number) => Math.log(Math.max(1, n)) / Math.LN10;

function Footer({ text = REPRO_NOTE }: { text?: string }) {
  return <p className="mt-3 border-t border-line pt-2 text-[10px] leading-relaxed text-ink-faint">{text}</p>;
}

function Section({ n, title, children }: { n: string; title: string; children: React.ReactNode }) {
  return (
    <section className="card p-5">
      <div className="mb-3 flex items-center gap-2">
        <span className="mono text-xs text-brand-soft/80">{n}</span>
        <h2 className="text-lg font-semibold text-ink">{title}</h2>
      </div>
      {children}
    </section>
  );
}

// ---- reusable: headline strip (also used compactly on the main page) ----
export function HeadlineStrip({ compact = false }: { compact?: boolean }) {
  const last = PROOF_ROWS[PROOF_ROWS.length - 1] ?? { n: 512, rawBytes: 1_230_848, proofBytes: 196_916 };
  const sphincsTotal = last.n * SPHINCS_SIG_BYTES;
  const vsSphincs = Math.round(sphincsTotal / last.proofBytes);
  const vsLean = Math.round((last.rawBytes / last.proofBytes) * 100) / 100;
  const items = [
    { big: `${vsSphincs}×`, title: "smaller than raw SPHINCS+", sub: `at ${last.n} signatures: ${fmtBytes(sphincsTotal)} vs ${fmtBytes(last.proofBytes)} (SPHINCS+ ${SPHINCS_SIG_BYTES.toLocaleString()} B/sig, cited)` },
    { big: `${vsLean}×`, title: "smaller than raw leanXMSS", sub: `${fmtBytes(last.rawBytes)} → ${fmtBytes(last.proofBytes)}` },
    { big: `${Math.round(last.proofBytes / 1000)} KB`, title: "aggregate proof", sub: `${last.n} signatures, leanVM STARK proof` },
  ];
  return (
    <div className={`grid gap-3 ${compact ? "sm:grid-cols-3" : "md:grid-cols-3"}`}>
      {items.map((it) => (
        <div key={it.title} className="rounded-xl border border-line bg-bg-raised p-4">
          <div className="mono text-3xl font-extrabold text-brand-soft">{it.big}</div>
          <div className="mt-1 text-sm font-semibold text-ink">{it.title}</div>
          {!compact && <div className="mt-1 text-[11px] text-ink-faint">{it.sub}</div>}
        </div>
      ))}
    </div>
  );
}

// ---- reusable: without/with table (full 6 rows, or first 3 compact) ----
interface WWRow { metric: string; without: string; with: string; result: string }
function wwRows(): WWRow[] {
  const a1024 = APPROVAL.find((r) => r.n === 1024);
  const a1 = APPROVAL.find((r) => r.n === 1);
  const last = PROOF_ROWS[PROOF_ROWS.length - 1];
  const rs1 = RS_256.find((r) => r.rate === 1);
  const rs4 = RS_256.find((r) => r.rate === 4);
  return [
    { metric: "Approval cost per payment (1,024 batched)", without: `${fmtGas(a1?.authPerSig ?? 174036)} gas`, with: `${fmtGas(a1024?.authPerSig ?? 170)} gas`, result: `${a1024?.reductionX ?? 997}× cheaper` },
    { metric: "Proof for 512 payments", without: fmtBytes(last?.rawBytes ?? 1_230_848), with: fmtBytes(last?.proofBytes ?? 196_916), result: `${Math.round((last?.rawBytes ?? 1230848) / (last?.proofBytes ?? 196916) * 100) / 100}× smaller` },
    { metric: "One quantum-safe signature", without: `${SPHINCS_SIG_BYTES.toLocaleString()} B (SPHINCS+)`, with: `${OUR_SIG_BYTES.toLocaleString()} B`, result: `${Math.round((SPHINCS_SIG_BYTES / OUR_SIG_BYTES) * 10) / 10}× smaller` },
    { metric: "Agent key storage", without: fmtBytes(BENCH.keySafety.naiveBytes), with: `${BENCH.keySafety.seedBytes} B seed`, result: `${BENCH.keySafety.compactionX.toLocaleString()}× smaller` },
    { metric: "Full payment cost (1,024 batched)", without: `${fmtGas(SETTLE_DIRECT)} gas`, with: `${fmtGas(APPROVAL.find((r) => r.n === 1024)?.settlePerPayment ?? 93192)} gas`, result: `${Math.abs(APPROVAL.find((r) => r.n === 1024)?.settleSavingPct ?? 46)}% cheaper` },
    { metric: "Reed–Solomon rate 4 vs rate 1 (N=256)", without: fmtBytes(rs1?.proofBytes ?? 264512), with: fmtBytes(rs4?.proofBytes ?? 148000), result: `${Math.round((1 - (rs4?.proofBytes ?? 148000) / (rs1?.proofBytes ?? 264512)) * 100)}% smaller` },
  ];
}

export function WithoutWith({ rows = 6 }: { rows?: number }) {
  const data = wwRows().slice(0, rows);
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-left text-[12px]">
        <thead>
          <tr className="text-ink-faint">
            <th className="py-1.5 pr-3 font-medium">Metric</th>
            <th className="py-1.5 pr-3 font-medium">Without us</th>
            <th className="py-1.5 pr-3 font-medium">With us</th>
            <th className="py-1.5 font-medium">Result</th>
          </tr>
        </thead>
        <tbody>
          {data.map((r) => (
            <tr key={r.metric} className="border-t border-line">
              <td className="py-1.5 pr-3 text-ink">{r.metric}</td>
              <td className="mono py-1.5 pr-3 text-ink-dim">{r.without}</td>
              <td className="mono py-1.5 pr-3 text-ink-dim">{r.with}</td>
              <td className="py-1.5">
                <span className="rounded-md border border-state-released/40 bg-state-released/10 px-2 py-0.5 font-semibold text-state-released">{r.result}</span>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

// ---- charts ----
function FalconBars() {
  const max = Math.max(...FALCON_GAS.map((f) => f.gas));
  const min = Math.min(...FALCON_GAS.map((f) => f.gas));
  const lo = log10(min) - 0.15;
  const hi = log10(max) + 0.05;
  return (
    <div className="space-y-3">
      {FALCON_GAS.map((f) => {
        const pct = Math.max(6, ((log10(f.gas) - lo) / (hi - lo)) * 100);
        const ours = f.status === "MEASURED";
        return (
          <div key={f.label}>
            <div className="flex items-baseline justify-between text-[12px]">
              <span className="text-ink">{f.label} {ours ? <Badge tone="ok">measured</Badge> : <Badge tone="neutral">cited</Badge>}</span>
              <span className="mono font-semibold text-ink">{fmtGas(f.gas)} gas</span>
            </div>
            <div className="mt-1 h-4 overflow-hidden rounded-md border border-line bg-bg">
              <div className={`h-full rounded-md ${ours ? "bg-state-released" : "bg-brand/60"}`} style={{ width: `${pct}%` }} />
            </div>
          </div>
        );
      })}
      <p className="text-[10px] text-ink-faint">Log scale (gas spans 108k → 3.8M).</p>
    </div>
  );
}

const CW = 560;
const CH = 240;
const PAD = { l: 48, r: 14, t: 14, b: 32 };
const px = (i: number, n: number) => PAD.l + ((CW - PAD.l - PAD.r) * i) / Math.max(1, n - 1);
const py = (v: number, max: number) => CH - PAD.b - ((CH - PAD.t - PAD.b) * v) / (max || 1);
const pyLog = (v: number, lo: number, hi: number) => CH - PAD.b - ((CH - PAD.t - PAD.b) * (log10(v) - lo)) / (hi - lo);

function ProofVsBatch() {
  const maxKB = Math.max(...PROOF_ROWS.map((p) => Math.max(p.rawBytes, p.proofBytes))) / 1024;
  const line = (sel: (p: ProofRowT) => number) => PROOF_ROWS.map((p, i) => `${px(i, PROOF_ROWS.length)},${py(sel(p) / 1024, maxKB)}`).join(" ");
  // break-even x position interpolated between n=64 (index) and n=128 (index)
  const i64 = PROOF_ROWS.findIndex((p) => p.n === 64);
  const i128 = PROOF_ROWS.findIndex((p) => p.n === 128);
  const beX = i64 >= 0 && i128 >= 0 ? px(i64 + (SIZE_BREAK_EVEN - 64) / (128 - 64), PROOF_ROWS.length) : null;
  return (
    <svg viewBox={`0 0 ${CW} ${CH}`} className="w-full" role="img" aria-label="Proof size vs batch size">
      {[0, 0.5, 1].map((f) => (
        <g key={f}>
          <line x1={PAD.l} x2={CW - PAD.r} y1={py(maxKB * f, maxKB)} y2={py(maxKB * f, maxKB)} stroke="#23262f" />
          <text x={PAD.l - 6} y={py(maxKB * f, maxKB) + 3} textAnchor="end" fill="#636a78" fontSize="9">{Math.round(maxKB * f)}</text>
        </g>
      ))}
      {beX !== null && (
        <g>
          <line x1={beX} x2={beX} y1={PAD.t} y2={CH - PAD.b} stroke="#f5a524" strokeDasharray="4 4" />
          <text x={beX + 4} y={PAD.t + 10} fill="#f5a524" fontSize="9">~{SIZE_BREAK_EVEN} break-even (derived)</text>
        </g>
      )}
      <polyline points={line((p) => p.rawBytes)} fill="none" stroke="#ff6b6b" strokeWidth="2" />
      <polyline points={line((p) => p.proofBytes)} fill="none" stroke="#30d158" strokeWidth="2" />
      {PROOF_ROWS.map((p, i) => (
        <g key={p.n}>
          <circle cx={px(i, PROOF_ROWS.length)} cy={py(p.rawBytes / 1024, maxKB)} r="3" fill="#ff6b6b" />
          <circle cx={px(i, PROOF_ROWS.length)} cy={py(p.proofBytes / 1024, maxKB)} r="3" fill="#30d158" />
          <text x={px(i, PROOF_ROWS.length)} y={CH - PAD.b + 15} textAnchor="middle" fill="#636a78" fontSize="9">{p.n}</text>
        </g>
      ))}
      <text x={CW / 2} y={CH - 2} textAnchor="middle" fill="#636a78" fontSize="9">batch size (signatures) · KB</text>
    </svg>
  );
}
type ProofRowT = (typeof PROOF_ROWS)[number];

function ApprovalCurve() {
  const vals = APPROVAL.flatMap((a) => [a.authPerSig, a.settlePerPayment]).filter((v) => v > 0);
  const lo = log10(Math.min(...vals)) - 0.1;
  const hi = log10(Math.max(...vals)) + 0.1;
  const line = (sel: (a: (typeof APPROVAL)[number]) => number) =>
    APPROVAL.filter((a) => sel(a) > 0).map((a, i, arr) => `${px(i, arr.length)},${pyLog(sel(a), lo, hi)}`).join(" ");
  return (
    <svg viewBox={`0 0 ${CW} ${CH}`} className="w-full" role="img" aria-label="Approval gas vs batch size">
      {[2, 3, 4, 5, 6].map((e) => (
        <g key={e}>
          <line x1={PAD.l} x2={CW - PAD.r} y1={pyLog(10 ** e, lo, hi)} y2={pyLog(10 ** e, lo, hi)} stroke="#23262f" />
          <text x={PAD.l - 6} y={pyLog(10 ** e, lo, hi) + 3} textAnchor="end" fill="#636a78" fontSize="9">{10 ** e >= 1e6 ? `${10 ** e / 1e6}M` : `${10 ** e / 1e3}k`}</text>
        </g>
      ))}
      <polyline points={line((a) => a.authPerSig)} fill="none" stroke="#30d158" strokeWidth="2" />
      <polyline points={line((a) => a.settlePerPayment)} fill="none" stroke="#0a84ff" strokeWidth="2" />
      {APPROVAL.map((a, i) => (
        <text key={a.n} x={px(i, APPROVAL.length)} y={CH - PAD.b + 15} textAnchor="middle" fill="#636a78" fontSize="8">{a.n}</text>
      ))}
      <text x={CW / 2} y={CH - 2} textAnchor="middle" fill="#636a78" fontSize="9">batch size N · gas (log)</text>
    </svg>
  );
}

function RsChart() {
  const maxKB = Math.max(...RS_256.map((r) => r.proofBytes)) / 1024;
  return (
    <svg viewBox={`0 0 ${CW} ${CH}`} className="w-full" role="img" aria-label="Reed-Solomon proof size vs proving time">
      {RS_256.map((r, i) => {
        const bw = (CW - PAD.l - PAD.r) / (RS_256.length * 1.8);
        const cx = px(i, RS_256.length);
        const top = py(r.proofBytes / 1024, maxKB);
        const shipped = r.rate === RS_SHIPPED_RATE;
        return (
          <g key={r.rate}>
            <rect x={cx - bw / 2} y={top} width={bw} height={CH - PAD.b - top} rx="3" fill={shipped ? "#7c5cff" : "#3a3550"} />
            <text x={cx} y={top - 14} textAnchor="middle" fill="#9aa0ad" fontSize="9">{Math.round(r.proofBytes / 1024)} KB</text>
            <text x={cx} y={top - 4} textAnchor="middle" fill="#636a78" fontSize="8">{r.proveMs} ms</text>
            <text x={cx} y={CH - PAD.b + 15} textAnchor="middle" fill={shipped ? "#a48bff" : "#636a78"} fontSize="9">rate {r.rate}{shipped ? " (shipped)" : ""}</text>
          </g>
        );
      })}
      <text x={CW / 2} y={CH - 2} textAnchor="middle" fill="#636a78" fontSize="9">bar height = proof size (KB); label = median proving time</text>
    </svg>
  );
}

function SizeBars() {
  const max = Math.max(...SIG_SIZES.map((s) => s.sigBytes));
  return (
    <div className="space-y-2.5">
      {SIG_SIZES.map((s) => (
        <div key={s.label}>
          <div className="flex items-baseline justify-between text-[12px]">
            <span className="text-ink">{s.label} {s.status === "MEASURED" ? <Badge tone="ok">measured</Badge> : <Badge tone="neutral">cited</Badge>}</span>
            <span className="mono text-ink-dim">{s.sigBytes.toLocaleString()} B</span>
          </div>
          <div className="mt-1 h-3.5 overflow-hidden rounded-md border border-line bg-bg">
            <div className={`h-full rounded-md ${s.status === "MEASURED" ? "bg-state-released" : "bg-brand/50"}`} style={{ width: `${Math.max(3, (s.sigBytes / max) * 100)}%` }} />
          </div>
        </div>
      ))}
    </div>
  );
}

export default function Benchmarks({ onBack }: { onBack: () => void }) {
  return (
    <main className="section py-10">
      <a href="/" onClick={(e) => { e.preventDefault(); onBack(); }} className="text-sm text-brand-soft hover:underline">← Back to the dashboard</a>
      <h1 className="mt-4 text-3xl font-bold">Benchmarks</h1>
      <p className="mt-2 max-w-2xl text-sm text-ink-dim">
        Every number is measured on our own hardware and reproduced from bench/results, except the two external Falcon
        gas figures (cited, ZKNox/NIST). Each chart says how to reproduce it.
      </p>

      <div className="mt-8 space-y-6">
        <Section n="1" title="Headline">
          <HeadlineStrip />
          <Footer />
        </Section>

        <Section n="2" title="On-chain verification gas vs Falcon">
          <FalconBars />
          <p className="my-3 rounded-lg border border-state-released/40 bg-state-released/10 px-4 py-3 text-sm font-bold text-state-released">
            13× cheaper than the cheapest published Solidity Falcon verifier and 35× cheaper than NIST Falcon.
          </p>
          <Footer text={`${REPRO_NOTE} — Falcon figures: ZKNox ETHFALCON main-branch table (github.com/ZKNoxHQ/ETHFALCON) vs our median over 1,000 messages (execution gas, local EVM, Foundry). Different schemes — Falcon is a structured-lattice scheme; experimental ZKNox branches not compared.`} />
        </Section>

        <Section n="3" title="Proof size vs batch size">
          <ProofVsBatch />
          <p className="mt-2 text-[13px] text-ink-dim">Below ~{SIZE_BREAK_EVEN} signatures, sending the raw signatures is smaller. Above it, one proof wins.</p>
          <p className="mt-1 text-[11px] text-ink-faint">This is a <span className="text-ink-dim">size</span> break-even (derived, interpolated between 64 and 128). The gas break-even is separate: N=2 authorization, N=4 settlement.</p>
          <div className="mt-3 overflow-x-auto">
            <table className="w-full text-left text-[12px]">
              <thead><tr className="text-ink-faint"><th className="py-1 pr-3 font-medium">N</th><th className="py-1 pr-3 font-medium">Raw signatures</th><th className="py-1 pr-3 font-medium">One proof</th><th className="py-1 font-medium">Compression</th></tr></thead>
              <tbody>
                {PROOF_ROWS.map((p) => (
                  <tr key={p.n} className="border-t border-line">
                    <td className="mono py-1 pr-3 text-ink">{p.n}</td>
                    <td className="mono py-1 pr-3 text-ink-dim">{p.rawBytes.toLocaleString()} B</td>
                    <td className="mono py-1 pr-3 text-ink-dim">{p.proofBytes.toLocaleString()} B</td>
                    <td className="mono py-1 text-ink-dim">{Math.round(p.compression * 100) / 100}×</td>
                  </tr>
                ))}
                <tr className="border-t border-line text-state-locked"><td className="py-1 pr-3">~{SIZE_BREAK_EVEN}</td><td className="py-1 pr-3" colSpan={3}>derived (interpolated between 64 and 128)</td></tr>
              </tbody>
            </table>
          </div>
          <Footer />
        </Section>

        <Section n="4" title="Approval gas per payment">
          <ApprovalCurve />
          <div className="mt-2 flex flex-wrap gap-4 text-[12px]">
            <span className="flex items-center gap-1.5"><span className="h-2 w-3 rounded bg-state-released" /> per-signature approval: {fmtGas(APPROVAL.find((a) => a.n === 1)?.authPerSig ?? 174036)} → {fmtGas(APPROVAL.find((a) => a.n === 64)?.authPerSig ?? 2719)} at 64 (62×) → {fmtGas(APPROVAL.find((a) => a.n === 1024)?.authPerSig ?? 170)} at 1,024 (997×)</span>
          </div>
          <div className="mt-1 flex flex-wrap gap-4 text-[12px]">
            <span className="flex items-center gap-1.5"><span className="h-2 w-3 rounded bg-[#0a84ff]" /> full-payment settlement: {fmtGas(SETTLE_DIRECT)} direct → ~{fmtGas(APPROVAL.find((a) => a.n === 1024)?.settlePerPayment ?? 93192)} pooled (46% cheaper)</span>
          </div>
          <p className="mt-1 text-[11px] text-ink-faint">997× is the per-signature approval amortization, not the whole payment — the full payment is ~46% cheaper.</p>
          <Footer />
        </Section>

        <Section n="5" title="Without us / With us">
          <WithoutWith rows={6} />
          <Footer />
        </Section>

        <Section n="6" title="Reed–Solomon trade-off (N=256)">
          <RsChart />
          <p className="mt-2 text-[13px] text-ink-dim">
            Up to 44% smaller proofs (rate 4 vs rate 1: 264,512 → 148,000 B), at about 2.5× the proving time; verification
            stays flat (17.5–21.4 ms).
          </p>
          <p className="mt-1 text-[12px] text-ink-faint">The shipped rate 2 is 28% smaller than rate 1 at about 1.2× proving time.</p>
          <Footer />
        </Section>

        <Section n="7" title="Signature and key sizes">
          <SizeBars />
          <div className="mt-4 grid grid-cols-2 gap-3">
            <div className="rounded-lg border border-line bg-bg-raised px-3 py-2">
              <div className="text-[10px] uppercase tracking-wider text-ink-faint">Agent key storage (naive)</div>
              <div className="mono mt-0.5 text-lg font-semibold text-ink">{fmtBytes(BENCH.keySafety.naiveBytes)}</div>
            </div>
            <div className="rounded-lg border border-line bg-bg-raised px-3 py-2">
              <div className="text-[10px] uppercase tracking-wider text-ink-faint">0xGeez (master seed)</div>
              <div className="mono mt-0.5 text-lg font-semibold text-state-released">{BENCH.keySafety.seedBytes} B</div>
            </div>
          </div>
          <Footer />
        </Section>

        <Section n="8" title="Winternitz parameter (w)">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-[12px]">
              <thead><tr className="text-ink-faint"><th className="py-1 pr-3 font-medium">w</th><th className="py-1 pr-3 font-medium">chain length</th><th className="py-1 pr-3 font-medium">signature</th><th className="py-1 pr-3 font-medium">avg chain-walk hashes</th><th className="py-1 font-medium">signature calldata gas</th></tr></thead>
              <tbody>
                {WSWEEP.map((r) => (
                  <tr key={r.w} className={`border-t border-line ${r.w === WSWEEP_SHIPPED ? "bg-brand/5" : ""}`}>
                    <td className="mono py-1 pr-3 text-ink">w={r.w}{r.w === WSWEEP_SHIPPED && <Badge tone="ok">shipped</Badge>}</td>
                    <td className="mono py-1 pr-3 text-ink-dim">{r.len}</td>
                    <td className="mono py-1 pr-3 text-ink-dim">{r.sigBytes.toLocaleString()} B</td>
                    <td className="mono py-1 pr-3 text-ink-dim">~{Math.round(r.chainHashes)}</td>
                    <td className="mono py-1 text-ink-dim">{r.calldataGas.toLocaleString()}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="mt-2 text-[12px] text-ink-dim">We ship <span className="text-ink">w=16</span>: w=4 roughly doubles the signature (and its calldata), while w=256 needs ~8.6× more hashing so on-chain verification gas explodes.</p>
          <Footer />
        </Section>

        <Section n="9" title="Verify a leanVM proof">
          <p className="mb-3 text-[12px] text-ink-dim">Run the Rust leanVM verifier against a committed proof — decode, verify, and two negative checks that must fail.</p>
          <div className="grid gap-3 sm:grid-cols-2">
            <ProofVerifyCard n={16} />
            <ProofVerifyCard n={64} />
          </div>
          <Footer />
        </Section>
      </div>
    </main>
  );
}
