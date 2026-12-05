# 0xGeez demo video script (target 3:30, ≤4:00; 720p+; audio, no music)

Every on-screen number that is modelled or scripted shows a SIMULATED badge; everything else is live
Hedera testnet with HashScan links. Keep the HashScan tab visible when claiming "on-chain".

## 0:00–0:25 — The problem
> "AI agents are about to sign millions of payments. The post-quantum signatures that protect them are
> kilobytes each, so verifying one on-chain is a gas cliff. And on November 30th, Anthropic's lattice
> papers lowered confidence in ML-DSA — the scheme most chains planned to migrate to. An agent has to
> answer two questions on its own: which scheme can I trust, and how do I pay without the gas cliff."

## 0:25–1:05 — Quantum-safe payment, request-bound
- Dashboard: agent endorses a payment with a one-time WOTS+ leaf; escrow releases on-chain.
> "The agent signs with a hash-based scheme — 147,000 gas to verify on-chain, measured, with the used
> leaf burned so it can never sign twice. The payment is escrowed and bound to the exact request."

## 1:05–1:45 — Cheating merchant is slashed on-chain
- Run the `substitute` scenario (or `overcharge`).
> "If a merchant serves the wrong resource or charges above its commitment, anyone submits the merchant's
> own signed receipt as a fraud proof. The contract refunds the agent and slashes the merchant's bond —
> enforced on-chain, not on the agent's word." (Show the Refunded + MerchantSlashed events on HashScan.)

## 1:45–2:30 — Aggregation that can't be faked
- Run `aggregator_fraud`.
> "To beat the gas cliff, an aggregator folds many agents' endorsements into one posted root. It's
> optimistic: if any claim is invalid, a challenger reveals the committed signature and the aggregator's
> bond is slashed. Every payment is also endorsed a second time with leanXMSS; a watcher aggregates those
> with leanVM into one recursive proof — 256 signatures into ~190 KB — and posts the proof's digest to
> HCS." (Show the slash on HashScan and the proof panel.)

## 2:30–3:10 — The agent is smart: it decides
- Feed the real Nov 30 CIRG statement → guardian stays NORMAL. Then feed the SIMULATED downgrade →
  guardian goes MIGRATING and rotates keys.
> "The guardian is a deterministic, model-checked state machine. The real CIRG statement is galactic, not
> practical — so it correctly does nothing. A simulated practical, corroborated downgrade makes it migrate
> schemes and rotate keys. Every transition is replayable; the model is TLA+-checked for no deadlock, no
> thrash, and an always-escapable ALERT."

## 3:10–3:30 — Close
> "Quantum-safe, request-bound payments for AI agents: cheaters refunded on-chain, signatures aggregated
> without a trusted root, and an agent that migrates before the math breaks. Built on Hedera. Testnet
> today, and everything modelled is labelled."

## Shot list / fallback
- If the runner is offline, the dashboard plays `data/replay.json` with a REPLAY badge — still a complete
  walkthrough. Prefer a live run with the runner up (status shows "live").
- Keep HashScan transaction and HCS topic tabs ready for the on-chain moments.
