# Crypto-risk guardian — CIRG downgrade

This scenario is **off-chain**: it produces no Hedera transactions. It exercises the guardian's
evidence-driven decision to migrate signature schemes, and — importantly — its decision **not** to migrate
on the real-world signal. Decisions below are from the recorded run (`dashboard/data/live.json`).

## Guardian decisions

| t (ms) | State | Rule | Label | Decision |
|---|---|---|---|---|
| 400 | NORMAL | R1:direct | real | Real **CIRG Statement 1** is *galactic* (not practically exploitable): **hold the scheme, no migration**. |
| 800 | MIGRATING | R2:migrate | **SIMULATED** | A simulated, corroborated, CIRG-grade downgrade of the *current* scheme: migration warranted. |
| 1200 | MIGRATING | R2:migrate | **SIMULATED** | Migrate the signature scheme to **lean-sphincs**. |
| 1600 | MIGRATING | — | **SIMULATED** | Rotate to a fresh key epoch for the new scheme. |

## In plain language

The agent reads cryptography-risk evidence and decides for itself. Shown the **real** November 30 2026
CIRG statement on module-lattices, it correctly does nothing: that result is galactic — astronomically
far from a practical attack — and it is about lattices, not the hash-based scheme the agent signs with. A
**clearly-labelled SIMULATED** downgrade that is CIRG-grade, corroborated by a second source, and
*practical* against the current scheme is what makes the guardian migrate to a more conservative
hash-based scheme (lean-sphincs) and rotate keys.

## Cryptography / decision logic

Evidence is graded by **provenance** (lean-checked > CIRG > peer-reviewed > preprint > social). Migration
is warranted only on a **CIRG- or Lean-grade, corroborated (≥2 sources), practical, confidence-lowering**
verdict about the *current* scheme. The real CIRG Statement 1 fails this bar on two independent counts
(not practical; not the current scheme), which is why it does not migrate hash-based agents. The migrating
trigger here is a SIMULATED fixture and is labelled as such end to end. The live evidence watcher that
polls the real feeds never emits simulated verdicts and can never, on its own, clear the migration bar.
See [../DESIGN.md §8](../DESIGN.md#8-evidence-grading).
