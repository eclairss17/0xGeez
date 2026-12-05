// Larger cross-language vector set for the periodic test (default 2000), split into chunk files so the
// on-chain verifier parses a small JSON per chunk. Uses the REAL agent signer; writes to
// bench/results/raw/ (gitignored) so thread 71's committed fixture is untouched.
import { writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { randomBytes } from "node:crypto";
import { keygen, signLeaf, verify } from "../../agent/src/crypto/xmss.js";

const here = dirname(fileURLToPath(import.meta.url));
const rawDir = join(here, "..", "results", "raw");
const N = Number(process.env.VECTORS ?? 2000), H = 6, CHUNK = 250;
const hx = (b) => "0x" + Buffer.from(b).toString("hex");
const SEED = "0x" + "11".repeat(32);
const MASTER = "0x" + "22".repeat(32);
const k = keygen(SEED, MASTER, H);

const chunks = Math.ceil(N / CHUNK);
for (let c = 0; c < chunks; c++) {
  const vecs = [];
  for (let i = c * CHUNK; i < Math.min(N, (c + 1) * CHUNK); i++) {
    const m = hx(randomBytes(32));
    const leaf = i % (1 << H);
    const s = signLeaf(k, leaf, m);
    if (!verify(k.seed, k.root, m, s)) throw new Error(`ts self-verify failed at ${i}`);
    vecs.push({ leaf, m, sig: s.sig, path: s.path });
  }
  writeFileSync(join(rawDir, `xlang-${c}.json`), JSON.stringify({ seed: k.seed, root: k.root, height: H, count: vecs.length, vectors: vecs }));
}
writeFileSync(join(rawDir, "xlang-meta.json"), JSON.stringify({ total: N, chunks, chunkSize: CHUNK, seed: k.seed, root: k.root, height: H }));
console.log(`wrote ${N} cross-language vectors in ${chunks} chunks (H=${H}), root ${k.root}`);
