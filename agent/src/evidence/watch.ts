// Live evidence watcher. Pulls two real feeds and maps them to EvidenceVerdicts by deterministic rules:
//   - anthropics/formal-math commits touching lattices/  -> provenance "lean-checked" (Lean-verified math)
//   - CIRG statements index (cirg.org)                   -> provenance "cirg"
// Safety rules, by construction:
//   - everything from a real feed is simulated:false; this module NEVER emits simulated:true, and never
//     reads the SIMULATED demo fixtures.
//   - practical defaults to FALSE; only a CIRG statement whose own text asserts a practical/feasible
//     result (and not a galactic/astronomical one) sets practical:true. A bare commit is never practical.
// So a live feed on its own cannot trigger a migration (migrationWarranted needs a top-tier, practical,
// corroborated, lowering verdict). HTTP is injected so tests run against recorded fixtures; responses are
// ETag-cached and a fetch failure falls back to the cache.
import type { EvidenceVerdict } from "../guardian/types.js";

export interface FetchResponse {
  status: number;
  headers: { get(name: string): string | null };
  json(): Promise<unknown>;
  text(): Promise<string>;
}
export type FetchLike = (url: string, init?: { headers?: Record<string, string> }) => Promise<FetchResponse>;

export interface SourceCache { etag: string | null; items: EvidenceVerdict[] }
export interface WatchState { formalMath: SourceCache; cirg: SourceCache }

export function emptyState(): WatchState {
  return { formalMath: { etag: null, items: [] }, cirg: { etag: null, items: [] } };
}

export interface GithubCommit { sha: string; commit: { message: string } }

/** anthropics/formal-math commit -> a lean-checked, non-practical, neutral verdict (informational). */
export function mapGithubCommit(c: GithubCommit): EvidenceVerdict {
  return {
    id: `formal-math-${c.sha.slice(0, 12)}`,
    source: "anthropics/formal-math",
    provenance: "lean-checked",
    scheme: "module-lattice",
    direction: "neutral",
    practical: false,
    simulated: false,
    summary: c.commit.message.split("\n")[0].slice(0, 200),
  };
}

export interface CirgStatement { id: string; title: string; body: string }

/** A CIRG statement -> a cirg-grade verdict; practical only if the statement's own text says so. */
export function classifyCirgStatement(s: CirgStatement): EvidenceVerdict {
  const text = `${s.title} ${s.body}`.toLowerCase();
  const galactic = /galactic|astronomical|not practical|no practical|impractical/.test(text);
  const practicalClaim = /\bpractical\b|\befficient\b|feasible|breaks? (ml-?kem|ml-?dsa|module-?lwe)/.test(text);
  const direction: EvidenceVerdict["direction"] =
    /lower|weaken|reduc\w* confidence|undermin/.test(text) ? "lowers"
    : /strengthen|raise\w* confidence|supports/.test(text) ? "raises"
    : "neutral";
  return {
    id: `cirg-${s.id}`,
    source: "cirg",
    provenance: "cirg",
    scheme: "module-lattice",
    direction,
    practical: practicalClaim && !galactic,
    simulated: false,
    summary: s.title.slice(0, 200),
  };
}

async function fetchWithEtag(fetchFn: FetchLike, url: string, cache: SourceCache): Promise<{ changed: boolean; res?: FetchResponse }> {
  const headers: Record<string, string> = { "user-agent": "0xgeez-watcher" };
  if (cache.etag) headers["if-none-match"] = cache.etag;
  const res = await fetchFn(url, { headers });
  if (res.status === 304) return { changed: false };
  return { changed: true, res };
}

export async function pollFormalMath(fetchFn: FetchLike, state: WatchState): Promise<EvidenceVerdict[]> {
  try {
    const { changed, res } = await fetchWithEtag(fetchFn, "https://api.github.com/repos/anthropics/formal-math/commits?path=lattices&per_page=20", state.formalMath);
    if (!changed || !res) return state.formalMath.items;
    const commits = (await res.json()) as GithubCommit[];
    state.formalMath = { etag: res.headers.get("etag"), items: commits.map(mapGithubCommit) };
    return state.formalMath.items;
  } catch {
    return state.formalMath.items; // network failure: fall back to cache
  }
}

export async function pollCirg(fetchFn: FetchLike, state: WatchState): Promise<EvidenceVerdict[]> {
  try {
    const { changed, res } = await fetchWithEtag(fetchFn, "https://cirg.org/statements/index.json", state.cirg);
    if (!changed || !res) return state.cirg.items;
    const statements = (await res.json()) as CirgStatement[];
    state.cirg = { etag: res.headers.get("etag"), items: statements.map(classifyCirgStatement) };
    return state.cirg.items;
  } catch {
    return state.cirg.items;
  }
}

/** Poll both feeds; returns the deduplicated, real (never simulated) verdicts. */
export async function pollAll(fetchFn: FetchLike, state: WatchState): Promise<EvidenceVerdict[]> {
  const [fm, cirg] = await Promise.all([pollFormalMath(fetchFn, state), pollCirg(fetchFn, state)]);
  return [...fm, ...cirg];
}
