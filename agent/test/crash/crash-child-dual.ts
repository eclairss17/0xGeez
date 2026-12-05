// Crash-injection child for the dual-counter store: reserves a (wots, lean) pair each loop and prints
// both only after each reserve() has fsync'd. The parent SIGKILLs it; neither counter may reuse a leaf.
import { LeafStore } from "../../src/keystore/leafStore.js";

const dir = process.argv[2];
const store = LeafStore.open(dir, { keyId: "k0", height: 16, counters: ["wots", "lean"] });

for (;;) {
  const w = store.reserve("wots");
  const l = store.reserve("lean");
  process.stdout.write(`${w} ${l}\n`);
}
