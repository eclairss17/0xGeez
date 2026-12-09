export default function LeanFieldNote({ compact = false }: { compact?: boolean }) {
  return (
    <div className="rounded-xl border border-[#5ac8fa]/30 bg-[#0a84ff]/5 p-4">
      <div className="text-[11px] font-semibold uppercase tracking-wider text-[#5ac8fa]">leanXMSS field note</div>
      <p className="mt-2 text-[13px] leading-relaxed text-ink-dim">
        <span className="text-ink">leanXMSS:</span> Poseidon hash over the KoalaBear prime field
        (<span className="mono">p = 2³¹ − 2²⁴ + 1</span>), proven with a leanVM STARK.
      </p>
      {!compact && (
        <p className="mt-2 text-[12px] leading-relaxed text-ink-faint">
          The two tiers use different hashes on purpose: <span className="text-ink-dim">keccak</span> is cheap to
          verify inside the EVM (Tier 1, on-chain), while <span className="text-ink-dim">Poseidon over KoalaBear</span>{" "}
          is cheap to prove inside a STARK (Tier 2, off-chain).
        </p>
      )}
    </div>
  );
}
