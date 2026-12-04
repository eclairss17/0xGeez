import type { Decision, GuardianState, Observation } from "./types.js";

export interface PolicyConfig { gasThreshold: number; minBatch: number; maxWaitMs: number; leafMarginPct: number; cooldownMs: number; }
export const DEFAULTS: PolicyConfig = { gasThreshold: 300_000, minBatch: 15, maxWaitMs: 30_000, leafMarginPct: 10, cooldownMs: 3_600_000 };

/** Deterministic transition function. TODO: implement rules R1-R4 + ALERT reset; mirrored in spec/Guardian.tla. */
export function step(_state: GuardianState, _obs: Observation, _lastMigrationMs: number, _cfg: PolicyConfig = DEFAULTS): Decision {
  throw new Error("not implemented");
}
