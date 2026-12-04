import { describe, it, expect } from "vitest";
import { spawn } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { LeafStore } from "../src/keystore/leafStore.js";

function tmp(): string {
  return mkdtempSync(join(tmpdir(), "0xgeez-leaf-"));
}

describe("LeafStore", () => {
  it("reserves strictly increasing leaves", () => {
    const s = LeafStore.open(tmp(), { keyId: "k0", height: 4 });
    const seen = Array.from({ length: 10 }, () => s.reserve());
    expect(seen).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
    expect(s.used).toBe(10);
  });

  it("throws when the leaf space is exhausted", () => {
    const s = LeafStore.open(tmp(), { keyId: "k0", height: 2 }); // 4 leaves
    [0, 1, 2, 3].forEach(() => s.reserve());
    expect(() => s.reserve()).toThrow(/exhausted/);
  });

  it("signals rotation at the configured margin", () => {
    const s = LeafStore.open(tmp(), { keyId: "k0", height: 4 }); // 16 leaves; 10% margin -> rotate at 15 (>=14.4)
    while (!s.needsRotation(10)) s.reserve();
    expect(s.used).toBe(15);
    expect(s.remaining).toBe(1);
  });

  it("rotation starts a fresh epoch and archives the old WAL", () => {
    const dir = tmp();
    const s = LeafStore.open(dir, { keyId: "k0", height: 4 });
    s.reserve();
    s.reserve();
    s.rotate("k1");
    expect(s.keyId).toBe("k1");
    expect(s.used).toBe(0);
    expect(s.reserve()).toBe(0);
    expect(s.archivedWals()).toContain("wal.k0.log");
  });

  it("recovery never rewinds below the WAL high-water mark", () => {
    const dir = tmp();
    const a = LeafStore.open(dir, { keyId: "k0", height: 8 });
    [0, 1, 2, 3, 4].forEach(() => a.reserve());
    // Reopen (simulates a restart): must continue past the last reserved leaf.
    const b = LeafStore.open(dir);
    expect(b.used).toBe(5);
    expect(b.reserve()).toBe(5);
  });

  it("never reuses a leaf across repeated SIGKILL crashes", async () => {
    const dir = tmp();
    const tsx = join(process.cwd(), "node_modules", ".bin", "tsx");
    const child = join(process.cwd(), "test", "crash", "crash-child.ts");
    const printed: number[] = [];

    for (let cycle = 0; cycle < 6; cycle++) {
      const leaves = await new Promise<number[]>((resolve, reject) => {
        const p = spawn(tsx, [child, dir], { stdio: ["ignore", "pipe", "ignore"] });
        let buf = "";
        let timer: NodeJS.Timeout | undefined;
        p.on("error", reject);
        p.stdout.on("data", (d) => {
          buf += d.toString();
          // Arm the kill only once the child is actually reserving (tsx has a cold-start cost),
          // so the SIGKILL always lands mid-run rather than during startup.
          if (!timer) timer = setTimeout(() => p.kill("SIGKILL"), 40 + Math.floor(Math.random() * 160));
        });
        p.on("exit", () => {
          if (timer) clearTimeout(timer);
          // Only fully-terminated lines count as "handed out".
          const lines = buf.split("\n");
          lines.pop();
          resolve(lines.map(Number).filter(Number.isInteger));
        });
      });
      printed.push(...leaves);
    }

    const unique = new Set(printed);
    expect(printed.length).toBeGreaterThan(0);
    expect(unique.size).toBe(printed.length); // no leaf handed out twice

    const final = LeafStore.open(dir);
    expect(final.used).toBeGreaterThan(Math.max(...printed));
  }, 30_000);
});
