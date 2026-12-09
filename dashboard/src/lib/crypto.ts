// Bridge to the REAL crypto verifier the agents and the Solidity contract use. We import the source
// verbatim from ../agent/src/crypto (never a copy) so the "don't trust us" panel runs byte-identical
// code to the signer. The only dependency those files have is ethers, which the dashboard also ships.
import { keygen, signLeaf, verify as xmssVerify, type XmssKey } from "../../../agent/src/crypto/xmss";
import { leafFromSig, node } from "../../../agent/src/crypto/wots";
import { sigHashOf, claimLeaf, buildTree, inclusionProof } from "../../../agent/src/crypto/merkle";
import { keccak256, toUtf8Bytes } from "ethers";
import type { VerifyBundle } from "./datasource/types";

export interface VerifyStep {
  label: string;
  detail: string;
  ok: boolean;
}

export interface VerifyResult {
  ok: boolean;
  steps: VerifyStep[];
}

const short = (h: string) => `${h.slice(0, 10)}…${h.slice(-6)}`;

/** Flip the final nibble of a hex message — the "tamper one byte" toggle. */
export function tamperMessage(message: string): string {
  const last = message.slice(-1);
  const flipped = (parseInt(last, 16) ^ 0x1).toString(16);
  return message.slice(0, -1) + flipped;
}

/**
 * Recompute a payment's full proof from scratch, the same way the chain does. Returns ordered steps
 * so the panel can reveal them one by one. Every hash here is computed in the browser.
 */
export function verifyBundle(b: VerifyBundle, message = b.message): VerifyResult {
  const steps: VerifyStep[] = [];

  // 1. WOTS+ chains: complete each of the 67 hash chains from the signature to the one-time public key.
  const computedLeaf = leafFromSig(b.seed, b.leaf, message, b.sig);
  steps.push({
    label: "Recompute 67 WOTS+ chains → one-time leaf",
    detail: short(computedLeaf),
    ok: true,
  });

  // 2. Fold the XMSS authentication path up to the root.
  let n = computedLeaf;
  b.path.forEach((sib, h) => {
    n = ((b.leaf >> h) & 1) === 0 ? node(n, sib) : node(sib, n);
  });
  const rootOk = n === b.root;
  steps.push({
    label: `Fold ${b.path.length}-node Merkle auth path → XMSS root`,
    detail: `${short(n)} ${rootOk ? "=" : "≠"} ${short(b.root)}`,
    ok: rootOk,
  });

  // 3. (The agent-key / AgentRegistry comparison is done by the verify panel, on-chain.)

  // 4. Optional: RFC 6962 inclusion of the claim in the finalized batch root.
  if (b.pool) {
    const sigHash = sigHashOf(b.sig, b.path);
    const claim = claimLeaf(b.leaf, message, sigHash);
    let c = claim;
    b.pool.proof.forEach((sib, h) => {
      c = ((b.pool!.index >> h) & 1) === 0 ? node(c, sib) : node(sib, c);
    });
    const incOk = c === b.pool.claimsRoot;
    steps.push({
      label: "Hash claim leaf (RFC 6962, 0x00 prefix)",
      detail: short(claim),
      ok: rootOk,
    });
    steps.push({
      label: `Fold ${b.pool.proof.length}-node inclusion proof → batch root`,
      detail: `${short(c)} ${incOk ? "=" : "≠"} ${short(b.pool.claimsRoot)}`,
      ok: incOk && rootOk,
    });
  }

  return { ok: steps.every((s) => s.ok), steps };
}

// ---------------------------------------------------------------------------
// Verifiable sample generation (used by the mock + replay adapters).
// Produces payments whose signatures genuinely verify, so the verify panel is honest offline.
// ---------------------------------------------------------------------------

export interface GenInput {
  id: string;
  leaf: number;
  text: string;
}

const HEX = (s: string) => keccak256(toUtf8Bytes(s));

/** One shared XMSS key per generated batch, height 3 (8 leaves) — instant to build in the browser. */
export function makeKey(label: string, height = 3): XmssKey {
  return keygen(HEX(`0xgeez/seed/${label}`), HEX(`0xgeez/master/${label}`), height);
}

/** Sign each input with a distinct leaf and return verify bundles. Optionally bind into a pool batch. */
export function signPayments(key: XmssKey, inputs: GenInput[], pooled: boolean): Map<string, VerifyBundle> {
  const out = new Map<string, VerifyBundle>();
  const messages = inputs.map((i) => HEX(`${i.id}/${i.text}`));
  const signed = inputs.map((i, k) => signLeaf(key, i.leaf, messages[k]));

  // Sanity: every signature must verify against the key root (fail fast in dev if the bridge drifts).
  signed.forEach((s, k) => {
    if (!xmssVerify(key.seed, key.root, messages[k], s)) {
      throw new Error(`generated signature for ${inputs[k].id} does not verify`);
    }
  });

  let claimsRoot = "";
  let proofs: string[][] = [];
  if (pooled) {
    const leaves = inputs.map((i, k) => claimLeaf(i.leaf, messages[k], sigHashOf(signed[k].sig, signed[k].path)));
    const tree = buildTree(leaves);
    claimsRoot = tree.root;
    proofs = inputs.map((_, k) => inclusionProof(tree, k));
  }

  inputs.forEach((i, k) => {
    out.set(i.id, {
      seed: key.seed,
      root: key.root,
      message: messages[k],
      leaf: i.leaf,
      sig: signed[k].sig,
      path: signed[k].path,
      pool: pooled ? { claimsRoot, index: k, proof: proofs[k] } : undefined,
    });
  });
  return out;
}

// ---------------------------------------------------------------------------
// Merkle ladders for the /protocol visual. Reuse the real leafFromSig/node/claimLeaf so the hashes
// shown are exactly the ones the contract computes.
// ---------------------------------------------------------------------------

export interface LadderLevel {
  node: string;
  sibling: string | null;
  side: "left" | "right" | null; // side the SIBLING sits on
}
export interface Ladder {
  levels: LadderLevel[]; // index 0 = leaf, last = root
  root: string;
  ok: boolean;
}

/** XMSS authentication path from a payment's signature up to the agent key root. */
export function xmssLadder(b: VerifyBundle, message = b.message): Ladder {
  const leaf = leafFromSig(b.seed, b.leaf, message, b.sig);
  const levels: LadderLevel[] = [{ node: leaf, sibling: null, side: null }];
  let n = leaf;
  b.path.forEach((sib, h) => {
    const bitZero = ((b.leaf >> h) & 1) === 0; // sibling on the right when our index bit is 0
    n = bitZero ? node(n, sib) : node(sib, n);
    levels.push({ node: n, sibling: sib, side: bitZero ? "right" : "left" });
  });
  return { levels, root: n, ok: n === b.root };
}

/** RFC 6962 inclusion path for one pooled claim up to the batch claims root. */
export function poolLadder(b: VerifyBundle, message = b.message): (Ladder & { claimsRoot: string }) | null {
  if (!b.pool) return null;
  const sigHash = sigHashOf(b.sig, b.path);
  const claim = claimLeaf(b.leaf, message, sigHash);
  const levels: LadderLevel[] = [{ node: claim, sibling: null, side: null }];
  let n = claim;
  b.pool.proof.forEach((sib, h) => {
    const bitZero = ((b.pool!.index >> h) & 1) === 0;
    n = bitZero ? node(n, sib) : node(sib, n);
    levels.push({ node: n, sibling: sib, side: bitZero ? "right" : "left" });
  });
  return { levels, root: n, ok: n === b.pool.claimsRoot, claimsRoot: b.pool.claimsRoot };
}
