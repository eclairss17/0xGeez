// Crash-safe XMSS leaf reservation. One leaf signs exactly once, so reuse breaks the scheme. The store
// reserves a leaf durably BEFORE the caller signs with it: the write-ahead log entry is fsync'd before
// reserve() returns, so a crash can only ever skip a leaf, never hand the same one out twice.
//
// Recovery takes nextLeaf = max(state.nextLeaf, lastWalLeaf + 1), so a crash between the WAL append and
// the state write still never reuses a leaf. Rotation fires at a configurable safety margin before the
// tree is exhausted.
import {
  openSync, writeSync, fsyncSync, closeSync, renameSync, existsSync, mkdirSync, readFileSync, appendFileSync, readdirSync,
} from "node:fs";
import { join } from "node:path";

interface StoreState { keyId: string; height: number; nextLeaf: number; }

function fsyncDir(dir: string): void {
  const fd = openSync(dir, "r");
  try { fsyncSync(fd); } finally { closeSync(fd); }
}

export class LeafStore {
  readonly dir: string;
  private state: StoreState;

  private get statePath() { return join(this.dir, "state.json"); }
  private get walPath() { return join(this.dir, "wal.log"); }
  private get rotationsPath() { return join(this.dir, "rotations.log"); }

  private constructor(dir: string, state: StoreState) {
    this.dir = dir;
    this.state = state;
  }

  /** Open an existing store (running recovery) or initialize a fresh one. */
  static open(dir: string, init?: { keyId: string; height: number }): LeafStore {
    if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
    if (existsSync(join(dir, "state.json"))) {
      const s = JSON.parse(readFileSync(join(dir, "state.json"), "utf8")) as StoreState;
      const store = new LeafStore(dir, s);
      store.recover();
      return store;
    }
    if (!init) throw new Error("store not initialized and no init provided");
    const store = new LeafStore(dir, { keyId: init.keyId, height: init.height, nextLeaf: 0 });
    store.persistState();
    return store;
  }

  get keyId() { return this.state.keyId; }
  get height() { return this.state.height; }
  get total() { return 2 ** this.state.height; }
  get used() { return this.state.nextLeaf; }
  get remaining() { return this.total - this.state.nextLeaf; }

  /** True once the remaining leaves fall to marginPct% of the tree (keep a safety reserve). */
  needsRotation(marginPct: number): boolean {
    return this.remaining <= Math.floor((this.total * marginPct) / 100);
  }

  /** Reserve the next leaf, durably, before returning it to the caller to sign with. */
  reserve(): number {
    const leaf = this.state.nextLeaf;
    if (leaf >= this.total) throw new Error(`leaf space exhausted for key ${this.state.keyId}`);
    // WAL is the authority: append + fsync before the leaf is observable to the caller.
    const fd = openSync(this.walPath, "a");
    try {
      writeSync(fd, `${this.state.keyId} ${leaf}\n`);
      fsyncSync(fd);
    } finally {
      closeSync(fd);
    }
    this.state.nextLeaf = leaf + 1;
    this.persistState();
    return leaf;
  }

  /** Generate a new key epoch: archive the WAL and reset the counter. */
  rotate(newKeyId: string, height = this.state.height): void {
    appendFileSync(this.rotationsPath, `${Date.now()} ${this.state.keyId} -> ${newKeyId} atLeaf=${this.state.nextLeaf}\n`);
    if (existsSync(this.walPath)) renameSync(this.walPath, join(this.dir, `wal.${this.state.keyId}.log`));
    this.state = { keyId: newKeyId, height, nextLeaf: 0 };
    this.persistState();
  }

  /** nextLeaf = max(persisted, lastWalLeaf + 1): never reuse a leaf the WAL already handed out. */
  private recover(): void {
    let maxWal = -1;
    if (existsSync(this.walPath)) {
      for (const line of readFileSync(this.walPath, "utf8").split("\n")) {
        const parts = line.trim().split(" ");
        if (parts.length !== 2 || parts[0] !== this.state.keyId) continue;
        const n = Number(parts[1]);
        if (Number.isInteger(n) && n > maxWal) maxWal = n;
      }
    }
    const recovered = Math.max(this.state.nextLeaf, maxWal + 1);
    if (recovered !== this.state.nextLeaf) {
      this.state.nextLeaf = recovered;
      this.persistState();
    }
  }

  private persistState(): void {
    const tmp = join(this.dir, "state.json.tmp");
    const fd = openSync(tmp, "w");
    try {
      writeSync(fd, JSON.stringify(this.state));
      fsyncSync(fd);
    } finally {
      closeSync(fd);
    }
    renameSync(tmp, this.statePath);
    fsyncDir(this.dir);
  }

  /** Every leaf recorded in the live WAL, for audits/tests. */
  walLeaves(): number[] {
    if (!existsSync(this.walPath)) return [];
    const out: number[] = [];
    for (const line of readFileSync(this.walPath, "utf8").split("\n")) {
      const parts = line.trim().split(" ");
      if (parts.length === 2 && parts[0] === this.state.keyId) out.push(Number(parts[1]));
    }
    return out;
  }

  archivedWals(): string[] {
    return readdirSync(this.dir).filter((f) => f.startsWith("wal.") && f !== "wal.log");
  }
}
