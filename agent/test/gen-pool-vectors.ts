// Writes aggregation-pool fixtures consumed by contracts/test/AggregationPool.t.sol.
// Builds a claims tree over several endorsements: one with a valid signature (used for finalize /
// inclusion / "a valid claim cannot be slashed") and one whose committed signature is corrupted
// (used to prove the fraud challenge slashes the aggregator).
import { keygen, signLeaf, verify } from "../src/crypto/xmss.js";
import { claimLeaf, claimBytes, signatureBytes, sigHashOf, buildTree, inclusionProof } from "../src/crypto/merkle.js";
import { keccak256, toUtf8Bytes } from "ethers";
import { writeFileSync } from "node:fs";

const H = 6;
const k = keygen(keccak256(toUtf8Bytes("pool/seed")), keccak256(toUtf8Bytes("pool/master")), H);

interface Claim { leaf: number; message: string; sig: string[]; path: string[]; sigHash: string; }
const claims: Claim[] = [];
function add(leaf: number, label: string, corrupt: boolean) {
  const message = keccak256(toUtf8Bytes(label));
  const s = signLeaf(k, leaf, message);
  if (!verify(k.seed, k.root, message, s)) throw new Error("self-verify failed");
  const sig = s.sig.slice();
  if (corrupt) sig[0] = keccak256(toUtf8Bytes("tampered")); // breaks verification; aggregator lied
  claims.push({ leaf, message, sig, path: s.path, sigHash: sigHashOf(sig, s.path) });
}

add(1, "pay/honest-1", false);
add(2, "pay/honest-2", false);
add(3, "pay/invalid", true);
add(4, "pay/honest-4", false);
add(5, "pay/honest-5", false);

const leaves = claims.map((c) => claimLeaf(c.leaf, c.message, c.sigHash));
const tree = buildTree(leaves);

function pack(i: number) {
  const c = claims[i];
  return {
    index: i,
    leaf: c.leaf,
    message: c.message,
    sigHash: c.sigHash,
    leafHash: claimLeaf(c.leaf, c.message, c.sigHash),
    claimBytes: claimBytes(c.leaf, c.message, c.sigHash),
    signatureBytes: signatureBytes(c.sig, c.path),
    inclusion: inclusionProof(tree, i),
  };
}

writeFileSync(new URL("../../contracts/test/fixtures/pool-vectors.json", import.meta.url), JSON.stringify({
  seed: k.seed, root: k.root, height: H,
  claimsRoot: tree.root, count: claims.length, treeSize: tree.size,
  honest: pack(0), invalid: pack(2),
}));
console.log(`wrote pool fixtures, claimsRoot ${tree.root}, ${claims.length} claims, tree size ${tree.size}`);
