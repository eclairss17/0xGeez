// leanXMSS signing and leanVM aggregation, wrapping @kevaundray/lean-pq (ethereum/lean-pq-bindings).
// The agent's second endorsement over the shared digest e is a leanXMSS signature; a watcher folds a
// batch of them into one recursive proof. Hex strings in and out so records serialize cleanly to DA.
//
// The native binding is CJS and ships prebuilt binaries for linux/darwin/win x64+arm64. It is loaded
// lazily so importing this module never fails on a platform without the binary — it fails only on use,
// which the watcher turns into a guardian ALERT rather than a crash. Windows has no leaf-state guarantee
// here; detect and fail loudly.
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);

interface XmssSecretKey { readonly publicKey: Buffer; sign(message: Buffer, leafIndex: number): Promise<Buffer> }
interface AggregateProof { toBytes(): Buffer }
interface LeanPq {
  setup(threads?: number): Promise<void>;
  XmssSecretKey: { fromSeed(seed: Buffer): Promise<XmssSecretKey> };
  xmssVerify(publicKey: Buffer, message: Buffer, signature: Buffer): void;
  aggregate(input: { xmss?: SignedMessage[] }): Promise<AggregateProof>;
  Aggregate: { fromBytes(data: Buffer, claims?: { xmss?: Claim[] }): Promise<unknown> };
}

interface SignedMessage { publicKey: Buffer; message: Buffer; signature: Buffer }
interface Claim { publicKey: Buffer; message: Buffer }

export interface HexSignedMessage { publicKey: string; message: string; signature: string }
export interface HexClaim { publicKey: string; message: string }

let mod: LeanPq | undefined;
let setupDone = false;

function lp(): LeanPq {
  if (process.platform === "win32") throw new Error("leanXMSS leaf-state is not supported on Windows; run the signer on Linux or macOS");
  if (!mod) mod = require("@kevaundray/lean-pq") as LeanPq;
  return mod;
}

export async function ensureSetup(threads = 0): Promise<void> {
  if (!setupDone) {
    await lp().setup(threads);
    setupDone = true;
  }
}

const toBuf = (h: string) => Buffer.from(h.startsWith("0x") ? h.slice(2) : h, "hex");
const toHex = (b: Buffer | Uint8Array) => `0x${Buffer.from(b).toString("hex")}`;

/** A stateful leanXMSS key. Never sign two different messages at the same leaf (enforced by the keystore). */
export class LeanSigner {
  private constructor(private readonly key: XmssSecretKey) {}

  static async fromSeed(seedHex: string): Promise<LeanSigner> {
    await ensureSetup();
    return new LeanSigner(await lp().XmssSecretKey.fromSeed(toBuf(seedHex)));
  }

  get publicKey(): string { return toHex(this.key.publicKey); }

  async sign(messageHex: string, leaf: number): Promise<string> {
    return toHex(await this.key.sign(toBuf(messageHex), leaf));
  }
}

export function leanVerify(publicKeyHex: string, messageHex: string, signatureHex: string): boolean {
  try {
    lp().xmssVerify(toBuf(publicKeyHex), toBuf(messageHex), toBuf(signatureHex));
    return true;
  } catch {
    return false;
  }
}

/** Fold a batch of leanXMSS signatures into one recursive proof (hex bytes). */
export async function leanAggregate(signed: HexSignedMessage[]): Promise<string> {
  await ensureSetup();
  const xmss: SignedMessage[] = signed.map((s) => ({ publicKey: toBuf(s.publicKey), message: toBuf(s.message), signature: toBuf(s.signature) }));
  const proof = await lp().aggregate({ xmss });
  return toHex(proof.toBytes());
}

/** Verify a proof proves exactly these (publicKey, message) claims. */
export async function leanVerifyAggregate(proofHex: string, claims: HexClaim[]): Promise<boolean> {
  await ensureSetup();
  const xmss: Claim[] = claims.map((c) => ({ publicKey: toBuf(c.publicKey), message: toBuf(c.message) }));
  try {
    await lp().Aggregate.fromBytes(toBuf(proofHex), { xmss });
    return true;
  } catch {
    return false;
  }
}
