import type { EvidenceVerdict, Provenance } from "../guardian/types.js";
import { TIER } from "./grade.js";

const PROVENANCES: Provenance[] = ["lean-checked", "cirg", "peer-reviewed", "preprint", "social"];
const DIRECTIONS = ["lowers", "raises", "neutral"] as const;

/** Raw item from a watcher feed (Anthropic formal-math repo, CIRG statements, ethresear.ch, social). */
export interface RawFeedItem {
  id: string;
  source: string;
  provenance: string;
  scheme: string;
  direction: string;
  practical: boolean;
  summary?: string;
  simulated?: boolean;
}

function valid(it: RawFeedItem): it is RawFeedItem & { provenance: Provenance } {
  return PROVENANCES.includes(it.provenance as Provenance)
    && (DIRECTIONS as readonly string[]).includes(it.direction)
    && typeof it.practical === "boolean";
}

/**
 * Grade raw feed items into deduplicated verdicts, strongest provenance first. Unknown provenance,
 * direction or a non-boolean practical flag is dropped rather than trusted. Deduplication keeps the
 * highest-tier verdict per id.
 */
export function grade(items: RawFeedItem[]): EvidenceVerdict[] {
  const best = new Map<string, EvidenceVerdict>();
  for (const it of items) {
    if (!valid(it)) continue;
    const v: EvidenceVerdict = {
      id: it.id,
      source: it.source,
      provenance: it.provenance as Provenance,
      scheme: it.scheme as EvidenceVerdict["scheme"],
      direction: it.direction as EvidenceVerdict["direction"],
      practical: it.practical,
      summary: it.summary,
      simulated: it.simulated ?? false,
    };
    const prev = best.get(v.id);
    if (!prev || TIER[v.provenance] > TIER[prev.provenance]) best.set(v.id, v);
  }
  return [...best.values()].sort((a, b) => TIER[b.provenance] - TIER[a.provenance]);
}
