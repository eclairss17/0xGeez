import type { EvidenceVerdict } from "../guardian/types.js";
/** Migration requires a CIRG-grade (or Lean-checked) confidence-lowering verdict AND one independent corroboration. TODO */
export function migrationWarranted(_v: EvidenceVerdict[], _scheme: string): boolean { throw new Error("not implemented"); }
