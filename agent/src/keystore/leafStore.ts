// Crash-safe leaf reservation for one or more named counters (default "wots"; the dual signer adds
// "lean"). One leaf of a counter signs exactly once, so reuse breaks the scheme. reserve() fsyncs a
// write-ahead log entry BEFORE returning a leaf, so a crash can only ever skip a leaf, never hand the
// same one out twice. All counters share one WAL, each entry tagged with its counter. Recovery per
// counter takes next = max(state, lastWalLeaf + 1). Rotation fires per counter at a safety margin.
import {
  openSync, writeSync, fsyncSync, closeSync, renameSync, existsSync, mkdirSync, readFileSync, appendFileSync, readdirSync,
} from "node:fs";
import { join } from "node:path";

const DEFAULT = "wots";
interface StoreState { keyId: string; height: number; counters: Record<string, number>; }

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

  static open(dir: string, init?: { keyId: string; height: number; counters?: string[] }): LeafStore {
    if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
    if (existsSync(join(dir, "state.json"))) {
      const s = JSON.parse(readFileSync(join(dir, "state.json"), "utf8")) as StoreState & { nextLeaf?: number };
      if (!s.counters) s.counters = typeof s.nextLeaf === "number" ? { wots: s.nextLeaf } : {}; // migrate legacy single-counter files
      const store = new LeafStore(dir, s);
      store.recover();
      return store;
    }
    if (!init) throw new Error("store not initialized and no init provided");
    const counters: Record<string, number> = {};
    for (const k of init.counters ?? [DEFAULT]) counters[k] = 0;
    const store = new LeafStore(dir, { keyId: init.keyId, height: init.height, counters });
    store.persistState();
    return store;
  }

  get keyId() { return this.state.keyId; }
  get height() { return this.state.height; }
  get total() { return 2 ** this.state.height; }
  get used() { return this.usedOf(DEFAULT); }
  get remaining() { return this.remainingOf(DEFAULT); }

  usedOf(kind = DEFAULT): number { return this.state.counters?.[kind] ?? 0; }
  remainingOf(kind = DEFAULT): number { return this.total - this.usedOf(kind); }

  /** True once a counter's remaining leaves fall to marginPct% of the tree. */
  needsRotation(marginPct: number, kind = DEFAULT): boolean {
    return this.remainingOf(kind) <= Math.floor((this.total * marginPct) / 100);
  }

  /** Reserve the next leaf of a counter, durably, before returning it to the caller to sign with. */
  reserve(kind = DEFAULT): number {
    const leaf = this.usedOf(kind);
    if (leaf >= this.total) throw new Error(`leaf space exhausted for ${this.state.keyId}/${kind}`);
    const fd = openSync(this.walPath, "a");
    try {
      writeSync(fd, `${this.state.keyId} ${kind} ${leaf}\n`);
      fsyncSync(fd);
    } finally {
      closeSync(fd);
    }
    this.state.counters[kind] = leaf + 1;
    this.persistState();
    return leaf;
  }

  rotate(newKeyId: string, height = this.state.height): void {
    appendFileSync(this.rotationsPath, `${Date.now()} ${this.state.keyId} -> ${newKeyId} ${JSON.stringify(this.state.counters)}\n`);
    if (existsSync(this.walPath)) renameSync(this.walPath, join(this.dir, `wal.${this.state.keyId}.log`));
    const counters: Record<string, number> = {};
    for (const k of Object.keys(this.state.counters)) counters[k] = 0;
    this.state = { keyId: newKeyId, height, counters };
    this.persistState();
  }

  private recover(): void {
    const maxWal: Record<string, number> = {};
    if (existsSync(this.walPath)) {
      for (const line of readFileSync(this.walPath, "utf8").split("\n")) {
        const p = line.trim().split(" ");
        if (p.length !== 3 || p[0] !== this.state.keyId) continue;
        const [, kind, nStr] = p;
        const n = Number(nStr);
        if (Number.isInteger(n) && n > (maxWal[kind] ?? -1)) maxWal[kind] = n;
      }
    }
    let changed = false;
    for (const kind of Object.keys({ ...this.state.counters, ...maxWal })) {
      const recovered = Math.max(this.state.counters[kind] ?? 0, (maxWal[kind] ?? -1) + 1);
      if (recovered !== (this.state.counters[kind] ?? 0)) { this.state.counters[kind] = recovered; changed = true; }
    }
    if (changed) this.persistState();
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

  walLeaves(kind = DEFAULT): number[] {
    if (!existsSync(this.walPath)) return [];
    const out: number[] = [];
    for (const line of readFileSync(this.walPath, "utf8").split("\n")) {
      const p = line.trim().split(" ");
      if (p.length === 3 && p[0] === this.state.keyId && p[1] === kind) out.push(Number(p[2]));
    }
    return out;
  }

  archivedWals(): string[] {
    return readdirSync(this.dir).filter((f) => f.startsWith("wal.") && f !== "wal.log");
  }
}
