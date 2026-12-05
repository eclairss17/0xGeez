import { describe, it, expect } from "vitest";
import { spawn } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { keccak256, toUtf8Bytes, hexlify, randomBytes } from "ethers";
import { keygen } from "../src/crypto/xmss.js";
import { verify } from "../src/crypto/xmss.js";
import { leanVerify } from "../src/crypto/lean.js";
import { DualSigner } from "../src/crypto/dualSigner.js";
import { LeafStore } from "../src/keystore/leafStore.js";

function tmp(): string { return mkdtempSync(join(tmpdir(), "0xgeez-dual-")); }

describe("dual endorsement", () => {
  it("signs e under both schemes and advances both counters", async () => {
    const wots = keygen(keccak256(toUtf8Bytes("d/seed")), keccak256(toUtf8Bytes("d/master")), 6);
    const store = LeafStore.open(tmp(), { keyId: "k0", height: 6, counters: ["wots", "lean"] });
    const signer = await DualSigner.create(wots, hexlify(randomBytes(32)), store);

    const e = keccak256(toUtf8Bytes("endorse/e1"));
    const d = await signer.endorse(e);
    expect(d.wots.leaf).toBe(0);
    expect(d.lean.leaf).toBe(0);
    expect(verify(wots.seed, wots.root, e, d.wots)).toBe(true);
    expect(leanVerify(d.lean.publicKey, e, d.lean.sig)).toBe(true);

    const d2 = await signer.endorse(keccak256(toUtf8Bytes("endorse/e2")));
    expect(d2.wots.leaf).toBe(1);
    expect(d2.lean.leaf).toBe(1);
    expect(store.usedOf("wots")).toBe(2);
    expect(store.usedOf("lean")).toBe(2);
  }, 60_000);

  it("never reuses a leaf of either counter across SIGKILL crashes", async () => {
    const dir = tmp();
    const tsx = join(process.cwd(), "node_modules", ".bin", "tsx");
    const child = join(process.cwd(), "test", "crash", "crash-child-dual.ts");
    const wots: number[] = [];
    const lean: number[] = [];

    for (let cycle = 0; cycle < 5; cycle++) {
      await new Promise<void>((resolve, reject) => {
        const p = spawn(tsx, [child, dir], { stdio: ["ignore", "pipe", "ignore"] });
        let buf = "";
        let timer: NodeJS.Timeout | undefined;
        p.on("error", reject);
        p.stdout.on("data", (dchunk) => {
          buf += dchunk.toString();
          if (!timer) timer = setTimeout(() => p.kill("SIGKILL"), 40 + Math.floor(Math.random() * 160));
        });
        p.on("exit", () => {
          if (timer) clearTimeout(timer);
          const lines = buf.split("\n");
          lines.pop();
          for (const line of lines) {
            const [w, l] = line.split(" ").map(Number);
            if (Number.isInteger(w) && Number.isInteger(l)) { wots.push(w); lean.push(l); }
          }
          resolve();
        });
      });
    }

    expect(wots.length).toBeGreaterThan(0);
    expect(new Set(wots).size).toBe(wots.length);
    expect(new Set(lean).size).toBe(lean.length);
  }, 30_000);
});
