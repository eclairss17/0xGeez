import type { EvidenceItem, Provenance } from "../lib/datasource";
import { Badge, SectionHeader, ExternalLink } from "./ui";
import { timeAgo } from "../lib/format";

const TIER: Record<Provenance, number> = { "lean-checked": 5, cirg: 4, "peer-reviewed": 3, preprint: 2, social: 1 };
const PROV_STYLE: Record<Provenance, { label: string; cls: string }> = {
  "lean-checked": { label: "Lean-checked", cls: "border-brand/40 bg-brand/10 text-brand-soft" },
  cirg: { label: "CIRG", cls: "border-[#0a84ff]/40 bg-[#0a84ff]/10 text-[#5ac8fa]" },
  "peer-reviewed": { label: "Peer-reviewed", cls: "border-state-released/40 bg-state-released/10 text-state-released" },
  preprint: { label: "Preprint", cls: "border-state-locked/40 bg-state-locked/10 text-state-locked" },
  social: { label: "Social", cls: "border-line bg-bg-raised text-ink-faint" },
};

function Direction({ dir }: { dir: EvidenceItem["direction"] }) {
  const map = {
    lowers: { t: "lowers confidence", c: "text-state-refunded", a: "▼" },
    raises: { t: "raises confidence", c: "text-state-released", a: "▲" },
    neutral: { t: "neutral", c: "text-ink-faint", a: "■" },
  } as const;
  const m = map[dir];
  return <span className={`${m.c} text-[11px] font-medium`}>{m.a} {m.t}</span>;
}

export default function EvidenceFeed({ evidence }: { evidence: EvidenceItem[] }) {
  const sorted = [...evidence].sort((a, b) => TIER[b.provenance] - TIER[a.provenance]);

  return (
    <section id="evidence" className="section">
      <SectionHeader
        index="06"
        kicker="Evidence feed"
        title="Graded by provenance, not by panic"
        blurb="The guardian migrates only on a CIRG- or Lean-grade, corroborated, practical downgrade of the scheme in use. A preprint or a viral thread can't move it."
        right={
          <div className="hidden items-center gap-1.5 text-[11px] text-ink-faint lg:flex">
            strongest
            {(Object.keys(TIER) as Provenance[])
              .sort((a, b) => TIER[b] - TIER[a])
              .map((p) => (
                <span key={p} className={`rounded border px-1.5 py-0.5 ${PROV_STYLE[p].cls}`}>{PROV_STYLE[p].label}</span>
              ))}
            weakest
          </div>
        }
      />

      <div className="grid gap-3 md:grid-cols-2">
        {sorted.map((e) => {
          const noMigration = e.direction === "lowers" && !e.practical;
          return (
            <div key={e.id} className="card p-4">
              <div className="flex flex-wrap items-center gap-2">
                <span className={`rounded border px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wider ${PROV_STYLE[e.provenance].cls}`}>
                  {PROV_STYLE[e.provenance].label}
                </span>
                <span className="mono text-[11px] text-ink-faint">{e.scheme}</span>
                <Direction dir={e.direction} />
                {e.simulated && <Badge tone="sim">Simulated</Badge>}
                {e.practical ? (
                  <Badge tone="danger">practical</Badge>
                ) : e.direction === "lowers" ? (
                  <Badge tone="ok" title="does not meet the practical bar for migration">no migration · not practical</Badge>
                ) : null}
              </div>
              <div className="mt-2 flex items-center gap-2">
                {e.url ? (
                  <a href={e.url} target="_blank" rel="noreferrer noopener" className="mono text-[12px] text-brand-soft hover:underline">
                    {e.source} ↗
                  </a>
                ) : (
                  <span className="mono text-[12px] text-ink">{e.source}</span>
                )}
                {e.fetchedAtMs && <span className="text-[11px] text-ink-faint">· fetched {timeAgo(e.fetchedAtMs)}</span>}
              </div>
              <p className="mt-1 text-[13px] leading-relaxed text-ink-dim">{e.summary}</p>
              {(e.hcsUrl || noMigration) && (
                <div className="mt-2 flex items-center gap-3 text-[11px]">
                  {e.hcsUrl && <ExternalLink href={e.hcsUrl}>HCS anchor</ExternalLink>}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </section>
  );
}
