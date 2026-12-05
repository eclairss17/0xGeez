import type { ReactNode } from "react";

export function Badge({
  children,
  tone = "neutral",
  title,
}: {
  children: ReactNode;
  tone?: "neutral" | "testnet" | "sim" | "live" | "replay" | "danger" | "ok";
  title?: string;
}) {
  const tones: Record<string, string> = {
    neutral: "border-line bg-bg-raised text-ink-dim",
    testnet: "border-brand/40 bg-brand/10 text-brand-soft",
    sim: "border-state-locked/40 bg-state-locked/10 text-state-locked",
    live: "border-state-released/40 bg-state-released/10 text-state-released",
    replay: "border-ink-faint/40 bg-bg-raised text-ink-dim",
    danger: "border-state-slashed/40 bg-state-slashed/10 text-state-slashed",
    ok: "border-state-released/40 bg-state-released/10 text-state-released",
  };
  return (
    <span
      title={title}
      className={`inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider ${tones[tone]}`}
    >
      {children}
    </span>
  );
}

export function Dot({ className = "" }: { className?: string }) {
  return <span className={`inline-block h-1.5 w-1.5 rounded-full ${className}`} />;
}

export function Card({
  children,
  className = "",
  as: Tag = "div",
}: {
  children: ReactNode;
  className?: string;
  as?: keyof JSX.IntrinsicElements;
}) {
  return <Tag className={`card ${className}`}>{children}</Tag>;
}

export function SectionHeader({
  index,
  kicker,
  title,
  blurb,
  right,
}: {
  index?: string;
  kicker: string;
  title: string;
  blurb?: string;
  right?: ReactNode;
}) {
  return (
    <div className="mb-6 flex items-end justify-between gap-4">
      <div>
        <div className="flex items-center gap-2">
          {index && <span className="mono text-xs text-brand-soft/80">{index}</span>}
          <span className="section-title">{kicker}</span>
        </div>
        <h2 className="mt-1.5 text-2xl font-bold text-ink sm:text-[28px]">{title}</h2>
        {blurb && <p className="mt-1.5 max-w-2xl text-sm text-ink-dim">{blurb}</p>}
      </div>
      {right && <div className="shrink-0">{right}</div>}
    </div>
  );
}

export function Stat({ label, value, sub }: { label: string; value: ReactNode; sub?: ReactNode }) {
  return (
    <div className="rounded-xl border border-line bg-bg-raised px-4 py-3">
      <div className="text-[11px] uppercase tracking-wider text-ink-faint">{label}</div>
      <div className="mono mt-1 text-xl font-semibold text-ink">{value}</div>
      {sub && <div className="mt-0.5 text-[11px] text-ink-dim">{sub}</div>}
    </div>
  );
}

export function ExternalLink({ href, children }: { href: string; children: ReactNode }) {
  return (
    <a
      href={href}
      target="_blank"
      rel="noreferrer noopener"
      className="inline-flex items-center gap-1 text-brand-soft underline-offset-2 hover:underline"
    >
      {children}
      <svg width="11" height="11" viewBox="0 0 24 24" fill="none" aria-hidden="true">
        <path d="M7 17 17 7M17 7H9m8 0v8" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    </a>
  );
}
