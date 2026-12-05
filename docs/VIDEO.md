# Demo video script

Target: **3:30** runtime (inside the 2–4 minute requirement), **720p** or higher, **audio narration with
no music**. The script follows the dashboard sections in order so the screen always matches the words.
Everything shown is Hedera **testnet**; anything modelled is on screen as **SIMULATED**.

Format: **[mm:ss] SHOT — on screen / narration.** Narration is written to be read aloud at a calm pace;
each block is timed to fit.

---

**[0:00] COLD OPEN — the gas cliff (Hero)**
*On screen:* the hero gas counter. One agent signs a single post-quantum payment; the direct
on-chain-verification gas ticks up to its measured value, labelled.
*Narration:* "An AI agent pays for something on-chain. Its signature is post-quantum — safe against a
quantum computer — but verifying it costs a lot of gas. Do that for every payment and it doesn't scale.
That's the problem 0xGeez solves."

**[0:22] WHAT THIS IS — one line**
*On screen:* title card — "0xGeez: quantum-safe payments for AI agents, on Hedera."
*Narration:* "0xGeez gives agents hash-based signatures, batches them so verification stays cheap, binds
every payment to what it pays for, and runs a guardian that decides when to batch and when to switch
schemes. On Hedera testnet. Let me show you, and you can check it yourself."

**[0:40] THE HAPPY PATH — honest payment (Agent swarm)**
*On screen:* click **Hire an honest merchant**. A payment animates from agent to merchant; escrow locks,
the agent endorses with a one-time key, the payment releases green. A HashScan link appears.
*Narration:* "The agent locks funds in escrow, bound to the exact request and the merchant's signed
price. It releases with a one-time hash-based signature the Hedera contract verifies directly. Here's the
transaction on HashScan — this is live on testnet."

**[1:05] CHEATING MERCHANT — fraud proof (Attack console)**
*On screen:* click **Hire a cheating merchant**. The merchant serves the wrong resource; a fraud proof
submits; the payment refunds red and the merchant's bond is slashed to the agent.
*Narration:* "Now a merchant cheats — it serves the wrong thing. The agent doesn't have to argue. The
merchant's own signed response is the proof: the contract refunds the agent and slashes the merchant's
bond. Cheating costs it money, on-chain."

**[1:35] VERIFY IT YOURSELF (Don't-trust-us panel)**
*On screen:* click a payment, open the verify panel. The browser recomputes the WOTS+ signature and the
Merkle inclusion proof and shows a green check. Flip the **tamper one byte** switch; the check turns red.
*Narration:* "Don't take the dashboard's word for it. Your browser recomputes the signature and the proof
from the same code the contract uses — valid. Change one byte, and it fails. Nothing here is a mock-up."

**[2:00] THE GAS CLIFF, SOLVED — aggregation (Gas meter)**
*On screen:* gas-per-payment chart, direct vs pooled, as batch size grows; the pooled cost drops well
below direct past the break-even.
*Narration:* "To keep verification cheap at scale, the agents batch. An aggregator bonds and posts one
32-byte root for a whole batch, and publishes the signatures to Hedera's consensus service. Per payment,
the on-chain cost falls — these are our measured numbers."

**[2:22] A LYING AGGREGATOR — one signature slashes it (Attack console)**
*On screen:* click **Make the aggregator lie**. A batch with one bad claim is posted; a challenge submits
one signature; the aggregator is slashed.
*Narration:* "And the batch is trustless. If the aggregator sneaks in one invalid signature, anyone
submits that single signature to the on-chain verifier and slashes its bond. One bad claim, caught."

**[2:45] THE GUARDIAN — deciding, not guessing (Guardian + Evidence feed)**
*On screen:* the four-state diagram. Click **Fire a simulated CIRG downgrade** (SIMULATED badge visible);
the guardian moves to MIGRATING and rotates keys. Then show the real Nov 30 CIRG statement in the
evidence feed marked "no migration."
*Narration:* "Over it all is the guardian. Feed it a simulated, corroborated downgrade of the current
scheme and it migrates to a more conservative hash-based one. But the real November 30th lattice result?
It's serious but not a practical break — so the guardian correctly does nothing. Every transition is a
fixed rule, model-checked in TLA+. The language model only narrates."

**[3:12] CLOSE — measured, checkable, shippable (Measured numbers)**
*On screen:* the measured-numbers panel; then the live link and repo URL.
*Narration:* "Quantum-safe payments, cheap to verify, provable when someone cheats, and an agent that
decides on evidence it can defend. It's live, the numbers are reproducible, and you can verify every
claim yourself."

**[3:30] END CARD.** 0xGeez — live link, GitHub repo, "Hedera testnet · built with AI coding agents."

---

## Recording notes

- Capture at 1280×720 or higher; keep the TESTNET / SIMULATED / REPLAY badges visible in every shot.
- Trigger each scenario live where possible; if the runner is offline, the page's labelled REPLAY of a
  real recorded run is acceptable and stays truthful.
- No background music (requirement). One clear voice track.
- If a section runs long, the cuttable blocks in priority order are [2:22] aggregator-fraud, then [0:22]
  the title card — never cut the verify panel [1:35] or the guardian [2:45], which are the differentiators.
- Keep each HashScan link on screen long enough to read the transaction id.
