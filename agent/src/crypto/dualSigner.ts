// Dual endorsement: every payment digest e is signed twice over the SAME e — once with keccak WOTS+/XMSS
// (enforced on-chain) and once with leanXMSS (folded by the watcher into a leanVM proof). Both leaf
// counters are reserved durably before either signature is produced, so a crash never reuses a leaf of
// either scheme.
import type { XmssKey } from "./xmss.js";
import { signLeaf } from "./xmss.js";
import { LeanSigner } from "./lean.js";
import type { LeafStore } from "../keystore/leafStore.js";

export interface DualEndorsement {
  e: string;
  wots: { leaf: number; sig: string[]; path: string[] };
  lean: { leaf: number; publicKey: string; sig: string };
}

export class DualSigner {
  private constructor(private readonly wotsKey: XmssKey, private readonly lean: LeanSigner, private readonly store: LeafStore) {}

  static async create(wotsKey: XmssKey, leanSeedHex: string, store: LeafStore): Promise<DualSigner> {
    return new DualSigner(wotsKey, await LeanSigner.fromSeed(leanSeedHex), store);
  }

  get wotsRoot(): string { return this.wotsKey.root; }
  get leanPublicKey(): string { return this.lean.publicKey; }

  /** Reserve both leaves (durably), then sign e under both schemes. */
  async endorse(e: string): Promise<DualEndorsement> {
    const wotsLeaf = this.store.reserve("wots");
    const leanLeaf = this.store.reserve("lean");
    const w = signLeaf(this.wotsKey, wotsLeaf, e);
    const leanSig = await this.lean.sign(e, leanLeaf);
    return {
      e,
      wots: { leaf: wotsLeaf, sig: w.sig, path: w.path },
      lean: { leaf: leanLeaf, publicKey: this.lean.publicKey, sig: leanSig },
    };
  }
}
