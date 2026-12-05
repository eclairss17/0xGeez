import type { Action, Decision, GuardianState, Observation, Scheme } from "./types.js";
import { migrationWarranted } from "../evidence/grade.js";

// minFlush = queued endorsements that trigger a batch flush (queue fill), distinct from the leanVM
// aggregation break-even (~73, see watcher.ts WATCHER_DEFAULTS and docs/BENCHMARKS.md).
export interface PolicyConfig { gasThreshold: number; minFlush: number; maxWaitMs: number; leafMarginPct: number; cooldownMs: number; }
export const DEFAULTS: PolicyConfig = { gasThreshold: 300_000, minFlush: 15, maxWaitMs: 30_000, leafMarginPct: 10, cooldownMs: 3_600_000 };

/** Conservative fallback when a migration is warranted: always to a hash-based alternative, never to a lattice scheme. */
export const ALT: Record<Scheme, Scheme> = {
  "wots-xmss-keccak": "lean-sphincs",
  "lean-sphincs": "wots-xmss-keccak",
  "lean-xmss": "wots-xmss-keccak",
};

function decision(from: GuardianState, to: GuardianState, rule: string, actions: Action[]): Decision {
  return { from, to, rule, actions };
}

function rotationDue(obs: Observation, cfg: PolicyConfig): boolean {
  if (obs.leavesTotal <= 0) return false;
  return obs.leavesTotal - obs.leavesUsed <= Math.floor((obs.leavesTotal * cfg.leafMarginPct) / 100);
}

/**
 * Deterministic 4-state transition. Rules are evaluated in a fixed precedence so every decision is
 * replayable from its inputs; the LLM only narrates the result. Mirrored in spec/Guardian.tla.
 *
 *  ALERT (sticky)  : exits only on an authorized human reset.
 *  R3 verify-failed: an aggregate proof that failed verification forces ALERT and pages a human.
 *  R2 migrate      : CIRG/Lean-grade, corroborated, practical confidence drop in the current scheme,
 *                    and the cooldown has elapsed -> MIGRATING + rotate to a hash-based alternative.
 *  R1 route        : rolling gas over threshold -> AGGREGATING (route via pool), else NORMAL (direct).
 */
export function step(state: GuardianState, obs: Observation, lastMigrationMs: number, cfg: PolicyConfig = DEFAULTS): Decision {
  if (state === "ALERT") {
    return obs.humanReset
      ? decision("ALERT", "NORMAL", "R4:human-reset", [{ kind: "route", via: "direct" }])
      : decision("ALERT", "ALERT", "R4:hold", [{ kind: "page-human", reason: "awaiting authorized reset" }]);
  }

  if (obs.aggregateVerifyFailed) {
    return decision(state, "ALERT", "R3:verify-failed", [{ kind: "page-human", reason: "aggregate proof failed verification" }]);
  }

  const cooldownElapsed = obs.nowMs - lastMigrationMs >= cfg.cooldownMs;
  if (migrationWarranted(obs.evidence, obs.currentScheme) && cooldownElapsed) {
    const to = ALT[obs.currentScheme];
    return decision(state, "MIGRATING", "R2:migrate", [
      { kind: "migrate", to },
      { kind: "rotate-keys", reason: `scheme migration to ${to}` },
    ]);
  }

  const actions: Action[] = [];
  if (rotationDue(obs, cfg)) actions.push({ kind: "rotate-keys", reason: "leaf margin reached" });

  const gasHigh = obs.rollingGasPerSig > cfg.gasThreshold;
  const batchReady = obs.pendingSigs >= cfg.minFlush || obs.oldestPendingMs >= cfg.maxWaitMs;
  if (gasHigh) {
    actions.push({ kind: "route", via: "pool" });
    return decision(state, "AGGREGATING", batchReady ? "R1:aggregate-flush" : "R1:aggregate-fill", actions);
  }
  actions.push({ kind: "route", via: "direct" });
  return decision(state, "NORMAL", "R1:direct", actions);
}
