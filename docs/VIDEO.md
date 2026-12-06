# Demo video script

Target **4:00** (inside the 2–4 min requirement), **720p+**, **audio narration, no music**. The script
leads with the real contribution — affordable on-chain post-quantum authorization and its aggregation —
and spends only ~30 s on the escrow/bond/fraud "safety rails". Everything is Hedera **testnet**; anything
modelled shows a **SIMULATED** badge. Keep a HashScan tab visible for on-chain moments. Numbers match
[BENCHMARKS.md](./BENCHMARKS.md); if bench revises them, update this script in the same pass.

Format: **[mm:ss] SHOT — on screen / narration.**

---

**[0:00] THE PROBLEM — post-quantum signatures are too expensive on-chain**
*On screen:* a size/cost comparison — ECDSA 65 B, a lattice ML-DSA key 1.3 KB, SPHINCS+ 17 KB — and a gas
figure ticking up for a post-quantum verify.
*Narration:* "Agents are starting to pay for things themselves, and the signatures protecting them need
to go post-quantum. But post-quantum signatures are big, and verifying one on-chain costs a lot of gas —
so in practice agents can't put one behind every payment. That's the problem 0xGeez solves."

**[0:22] THE CLAIM**
*On screen:* title — "0xGeez: affordable quantum-safe authorization for agent payments, on Hedera."
*Narration:* "We make quantum-safe authorization cheap enough to use: a hash-based signature the Hedera
contract verifies for about a hundred and eight thousand gas, and an aggregation step that drops the
per-signature cost far below that. Escrow and fraud proofs are in here too, but those are standard parts —
the new work is the authorization layer."

**[0:42] CONTRIBUTION 1 — on-chain post-quantum verification (the core)**
*On screen:* the "verify in your browser" panel recomputing a WOTS+/XMSS signature; then the on-chain
`releaseDirect` on HashScan with the `Consumed(leaf=…)` event and gas used.
*Narration:* "Each payment is authorized by a WOTS+/XMSS one-time signature — hash-based, so its security
rests only on keccak, not on any lattice assumption. The Hedera contract verifies it and burns its
one-time leaf in the same call, measured at about a hundred and eight thousand gas over a thousand random
messages. Your browser recomputes the same signature from the same code — valid; flip one byte and it
fails. This is the real transaction on HashScan: the leaf is now spent and can never sign again."

**[1:35] CONTRIBUTION 2 — leanVM aggregation collapses the cost**
*On screen:* the gas-per-signature curve (direct vs pooled) and the leanVM proof panel (size + verify
time).
*Narration:* "One signature per payment still doesn't scale, so we aggregate. A leanVM transparent STARK —
no trusted setup — folds many agents' signatures into a single proof that stays around a hundred ninety
kilobytes whether it covers sixteen signatures or five hundred, verified in under twenty milliseconds, at
about a hundred ninety-five signatures a second. Per signature, the on-chain authorization cost falls
sixty-two times at a batch of sixty-four, and up to nine hundred ninety-seven times at a thousand. These
are our measured numbers, and the proofs are committed and re-checkable."

**[2:20] CONTRIBUTION 3 — dual endorsement**
*On screen:* one payment digest `e` → two signatures (WOTS+ on-chain, leanXMSS aggregated).
*Narration:* "Both signatures are over the same payment digest — WOTS+ for what settles on Hedera,
leanXMSS for what the aggregate proves — at about a hundred twelve milliseconds a payment. So the proof
attests exactly the payments that settled, not a separate set."

**[2:45] CONTRIBUTION 4 — the crypto-agility guardian**
*On screen:* the four-state diagram; the live evidence feed showing the real Nov 30 CIRG statement marked
"no migration"; then a SIMULATED downgrade flipping the state to MIGRATING → leanSPHINCS.
*Narration:* "Which scheme should an agent trust? A four-state guardian decides from evidence graded by
source, and the whole machine is model-checked in TLA+. Shown the real November 30th CIRG statement, it
correctly does nothing — that result is galactic, not a practical break. A simulated, corroborated,
practical downgrade makes it migrate to leanSPHINCS. That switch is a logged decision: Hedera has no STARK
verifier, so the scheme change is recorded, not enforced on-chain."

**[3:15] CONTRIBUTION 5 — safe stateful keys**
*On screen:* a terminal SIGKILL-ing the signer mid-run; on restart, no leaf reused; the 32 B seed vs
2.19 MB figure.
*Narration:* "Hash-based one-time keys are only safe if a leaf never signs twice. The contract rejects a
reused leaf, and the client reserves each leaf to disk before signing — so even killed mid-signature, it
never reuses one. And the whole secret key is a single thirty-two-byte seed standing in for a two-megabyte
per-leaf store."

**[3:30] SAFETY RAILS (~30 s) — the standard parts that guard the money**
*On screen:* quickly fire **cheating merchant** (refund + slash) and **lying aggregator** (one signature
slashes the bond), each with its HashScan link.
*Narration:* "Around all of this is ordinary escrow: a cheating merchant is refunded against and slashed
by its own signed receipt, and a lying aggregator is slashed when anyone submits the one bad signature.
Standard building blocks — they protect the funds while the post-quantum layer does the new work."

**[3:55] CLOSE**
*Narration:* "Affordable post-quantum authorization for agent payments, aggregated, model-checked, and
live on Hedera testnet — with every number reproducible."

**[4:00] END CARD.** 0xGeez — live link, GitHub repo, "Hedera testnet · built with AI coding agents."

---

## Live-judging flow (ETHGlobal)

Round 1 is async review by Dec 5; qualifying projects present at round-2 live judging (Dec 6, 17:30 EST —
confirm with a mentor). What a judge needs, all satisfied: a reachable **live link** (the dashboard reading
Hedera testnet), **this video** (2–4 min, 720p, no music, uploaded to ETHGlobal.com), and the **public
repo** with frequent commits whose README points at the contracts and the measured numbers.

## Recording notes

- Capture 1280×720+; keep TESTNET / SIMULATED / REPLAY badges visible.
- The payment and fraud scenarios **settle on-chain today** (Escrow `0.0.11736346`, Pool `0.0.11736345`);
  use the decoded run in [results/](./results/) for the exact HashScan links and gas/fees. REPLAY of a
  real recorded run is an acceptable fallback if the runner is offline.
- The **treasury** rebalance is **simulated** (Bonzo `depositETH` reverts at gas estimation) — do not
  show it as a live transfer; it is not in this script's spine for that reason.
- leanSPHINCS migration is a **logged decision**, not an on-chain event — narrate it as such.
- No background music (requirement). One clear voice track. Gas/throughput figures must match
  [BENCHMARKS.md](./BENCHMARKS.md).
- If time runs over, trim the safety-rails segment first (never the §0:42 on-chain verify or §1:35
  aggregation, which are the contribution).
