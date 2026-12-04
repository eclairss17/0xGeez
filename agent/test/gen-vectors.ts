// Writes cross-language fixtures consumed by contracts/test/CrossLang.t.sol
import { keygen, signLeaf, verify } from "../src/crypto/xmss.js";
import { keccak256, toUtf8Bytes, hexlify, randomBytes } from "ethers";
import { writeFileSync } from "node:fs";
const N = Number(process.env.VECTORS ?? 64), H = 6;
const k = keygen(keccak256(toUtf8Bytes("xl/seed")), keccak256(toUtf8Bytes("xl/master")), H);
const vecs = [];
for (let i = 0; i < N; i++) { const m = hexlify(randomBytes(32)); const leaf = i % (1 << H); const s = signLeaf(k, leaf, m); if (!verify(k.seed, k.root, m, s)) throw new Error("ts self-verify failed"); vecs.push({ leaf, m, sig: s.sig, path: s.path }); }
writeFileSync(new URL("../../contracts/test/fixtures/vectors.json", import.meta.url), JSON.stringify({ seed: k.seed, root: k.root, height: H, count: N, vectors: vecs }));
console.log(`wrote ${N} vectors, root ${k.root}`);
