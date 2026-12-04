// Child process for the crash-injection test. Opens the store and reserves leaves in a tight loop,
// printing each reserved leaf only AFTER reserve() has fsync'd it. The parent SIGKILLs this process at
// a random moment; any leaf printed here must never be handed out again after restart.
import { LeafStore } from "../../src/keystore/leafStore.js";

const dir = process.argv[2];
const store = LeafStore.open(dir, { keyId: "k0", height: 16 });

// Unbuffered-ish: write synchronously so a SIGKILL cannot drop an already-fsync'd reservation.
for (;;) {
  const leaf = store.reserve();
  process.stdout.write(`${leaf}\n`);
}
