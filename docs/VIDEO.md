# Demo video script

Target: **3:30** runtime (inside the 2–4 minute requirement), **720p** or higher, **audio narration with
no music**. The script follows the dashboard sections in order so the screen always matches the words.
Everything shown is Hedera **testnet**; anything modelled is on screen as **SIMULATED**. Keep a HashScan
tab visible whenever the narration says "on-chain". Numbers below match [BENCHMARKS.md](./BENCHMARKS.md);
if bench revises them, update this script in the same pass.

Format: **[mm:ss] SHOT — on screen / narration.**

---

**[0:00] COLD OPEN — the gas cliff (Hero)**
*On screen:* the hero gas counter; one agent verifies a single post-quantum payment on-chain, the
measured gas labelled.
*Narration:* "An AI agent pays for something on-chain. Its signature is post-quantum — safe against a
quantum computer — but verifying it costs real gas. Do that for every payment and it doesn't scale.
That's the problem 0xGeez solves."

**[0:22] WHAT THIS IS — one line**
*On screen:* title card — "0xGeez: quantum-safe payments for AI agents, on Hedera."
*Narration:* "0xGeez gives agents hash-based signatures, batches them so verification stays cheap, binds
every payment to what it pays for, and runs a guardian that decides when to batch, when to switch
schemes, and what to do with idle funds. On Hedera testnet — and you can check all of it yourself."

**[0:40] THE HAPPY PATH — honest payment (Agent swarm)**
*On screen:* click **Hire an honest merchant**. Escrow locks; the agent endorses with a one-time key; the
payment releases green; a HashScan link appears.
*Narration:* "The agent locks funds in escrow, bound to the exact request and the merchant's signed
price. It releases with a one-time hash-based signature the Hedera contract verifies directly — about a
hundred and eight thousand gas, measured, with the leaf burned so it can never sign twice. Here's the
transaction on HashScan, live on testnet."

**[1:05] CHEATING MERCHANT — fraud proof (Attack console)**
*On screen:* click **Hire a cheating merchant** (`substitute` or `overcharge`); a fraud proof submits;
the payment refunds red; the Refunded + MerchantSlashed events show on HashScan.
*Narration:* "Now a merchant cheats. The agent doesn't argue — the merchant's own signed receipt is the
proof. The contract refunds the agent and slashes the merchant's bond, in about seventy-three thousand
gas. Enforced on-chain, not on the agent's word."

**[1:30] VERIFY IT YOURSELF (Don't-trust-us panel)**
*On screen:* open the verify panel; the browser recomputes the WOTS+ signature and the Merkle inclusion
proof — green check. Flip **tamper one byte**; it turns red.
*Narration:* "Don't take the dashboard's word for it. Your browser recomputes the signature and the proof
from the same code the contract uses — valid. Change one byte, and it fails. Nothing here is a mock-up."

**[1:52] THE GAS CLIFF, SOLVED — dual endorsement + aggregation (Gas meter)**
*On screen:* gas-per-payment chart, direct vs pooled, as batch size grows.
*Narration:* "To stay cheap at scale, agents batch. Each payment is signed twice over one digest —
keccak WOTS+ on Hedera, and leanXMSS aggregated off-chain by leanVM into one recursive proof: about a
hundred ninety-five signatures a second, five hundred twelve signatures into one roughly one-hundred-
ninety-kilobyte proof, verified in under twenty milliseconds. Per payment, pooling cuts authorization gas
by up to nine hundred ninety-seven times."

**[2:15] A LYING AGGREGATOR — one signature slashes it (Attack console)**
*On screen:* click **Make the aggregator lie**; a batch with one bad claim posts; a challenge submits one
signature; the aggregator is slashed on HashScan.
*Narration:* "And the batch is trustless. If the aggregator sneaks in one invalid signature, anyone
submits that single signature to the on-chain verifier and slashes its bond. One bad claim, caught."

**[2:38] THE GUARDIAN DECIDES — migrate, and move funds (Guardian + Evidence + treasury)**
*On screen:* the four-state diagram. Show the real Nov 30 CIRG statement in the live evidence feed marked
"no migration." Then click **Fire a simulated CIRG downgrade** (SIMULATED badge); the guardian moves to
MIGRATING and rotates keys. Click **Rebalance treasury** to show the Bonzo move: idle escrow funds
supplied in NORMAL, and unwound on the migrate signal, with the HashScan link.
*Narration:* "Over it all is the guardian. The real November 30th lattice result is serious but not a
practical break, so — read live from the actual feed — it correctly does nothing. Feed it a simulated,
corroborated, practical downgrade and it migrates to a more conservative hash-based scheme and rotates
keys. And it acts on its money: it supplies idle funds to Bonzo in normal times and unwinds that position
when it migrates — a real DeFi action on Hedera, with an above-cap withdrawal gated behind a hash-based
approval on HCS. Every transition is a fixed rule, model-checked in TLA+. The language model only
narrates."

**[3:08] CLOSE — measured, checkable, shippable (Measured numbers)**
*On screen:* the measured-numbers panel; then the live link and repo URL.
*Narration:* "Quantum-safe payments, cheap to verify, provable when someone cheats, and an agent that
decides — and acts — on evidence it can defend. It's live, the numbers are reproducible, and you can
verify every claim yourself."

**[3:30] END CARD.** 0xGeez — live link, GitHub repo, "Hedera testnet · built with AI coding agents."

---

## Live-judging flow (ETHGlobal)

Round 1 is asynchronous review by Dec 5; only projects meeting the requirements proceed to round-2 live
judging (Dec 6, 17:30 EST per the submission text — confirm with a mentor). What a judge needs, and what
this video supports:

- **Live deployment** reachable by link — the Vercel dashboard, reading Hedera testnet through the mirror
  node, with the outbound-only runner driving the scenario buttons; REPLAY fallback if the runner is off.
- **This video**, 2–4 min, 720p, no music, uploaded to ETHGlobal.com.
- **Public GitHub repo** with frequent commits; README points judges at the contracts and the measured
  numbers.

During the live demo, drive the same six scenarios shown here from the attack console so judges trigger
and verify them in real time; keep HashScan and the HCS topic tabs open for the on-chain moments.

## Recording notes

- Capture at 1280×720 or higher; keep TESTNET / SIMULATED / REPLAY badges visible in every shot.
- Trigger scenarios live where possible; the labelled REPLAY of a real recorded run is an acceptable,
  truthful fallback if the runner is offline.
- No background music (requirement). One clear voice track.
- If a section runs long, cut in this order: [2:15] aggregator-fraud, then [0:22] the title card. Never
  cut the verify panel [1:30] or the guardian [2:38], which are the differentiators.
- The treasury rebalance at [2:38] runs through a Bonzo (WETHGateway) adapter on LIVE and a mock under
  SIMULATED; its HBAR-moving leg shares the on-chain settlement gate below, so if the account is not
  funded at record time, show the SIMULATED/mock run (labelled) or the REPLAY rather than implying a live
  transfer.
- On-chain batch *posting* (the aggregator-fraud slash at [2:15], and any posted-batch moment) depends on
  the tinybar-`minBond` contract redeploy and a funded operator account; if it is not funded at record
  time, use the labelled REPLAY of a real recorded run for those on-chain moments. The leanVM
  aggregate/verify shown in the proof panel is real off-chain regardless, and the WOTS+ release at [0:40]
  is the live on-chain moment.
