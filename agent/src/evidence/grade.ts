import type { EvidenceVerdict, Provenance } from "../guardian/types.js";

/** Provenance tiers, strongest first. A migration needs a top-tier (Lean-checked or CIRG) verdict. */
export const TIER: Record<Provenance, number> = {
  "lean-checked": 5,
  "cirg": 4,
  "peer-reviewed": 3,
  "preprint": 2,
  "social": 1,
};

const lowersCurrent = (e: EvidenceVerdict, scheme: string) =>
  e.direction === "lowers" && e.practical && e.scheme === scheme;

/**
 * Migration is warranted only when a Lean-checked or CIRG-grade verdict says the CURRENT scheme's
 * confidence is practically lowered, AND at least one independent source corroborates it. A single
 * preprint or social post can never trigger a migration; a galactic (practical=false) result cannot
 * either — which is why the real Nov 30 CIRG statement on module-lattices does not migrate hash-based
 * agents.
 */
export function migrationWarranted(v: EvidenceVerdict[], scheme: string): boolean {
  const relevant = v.filter((e) => lowersCurrent(e, scheme));
  const topTier = relevant.some((e) => TIER[e.provenance] >= TIER["cirg"]);
  const sources = new Set(relevant.map((e) => e.source));
  return topTier && sources.size >= 2;
}
