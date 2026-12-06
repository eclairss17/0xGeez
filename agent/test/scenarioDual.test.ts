import { describe, it, expect, beforeAll } from "vitest";
import { readFileSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { keccak256, toUtf8Bytes, hexlify, randomBytes } from "ethers";
import { keygen } from "../src/crypto/xmss.js";
import { DualSigner } from "../src/crypto/dualSigner.js";
import { LeafStore } from "../src/keystore/leafStore.js";
import { SimulatedChain } from "../src/swarm/chain.js";
import { runScenario, DEMO_GAS, type ScenarioDeps } from "../src/swarm/scenario.js";
import { MockTreasuryAdapter } from "../src/defi/types.js";

const wots = keygen(keccak256(toUtf8Bytes("sd/seed")), keccak256(toUtf8Bytes("sd/master")), 6);
const downgrade = JSON.parse(readFileSync(new URL("../src/evidence/fixtures/simulated-downgrade.json", import.meta.url), "utf8"));
let dual: DualSigner;
const stored: Array<{ proofSha256: string; n: number }> = [];

beforeAll(async () => {
  const store = LeafStore.open(mkdtempSync(join(tmpdir(), "0xgeez-sd-")), { keyId: "k0", height: 6, counters: ["wots", "lean"] });
  dual = await DualSigner.create(wots, hexlify(randomBytes(32)), store);
}, 60_000);

function deps(): ScenarioDeps {
  let leaf = 0;
  return {
    chain: new SimulatedChain(), key: wots, reserveLeaf: () => leaf++,
    agentAddress: "0xA6E5", merchant: "0x7E5F4552091A69125d5DfCb7b8C2659029395Bdf",
    gas: DEMO_GAS, simulatedDowngrade: downgrade, treasury: new MockTreasuryAdapter(400_000_000n),
    dualSigner: dual, escrowAddr: "0x0000000000000000000000000000000000000abc",
    storeProof: async (_id, p) => { stored.push({ proofSha256: p.proofSha256, n: p.n }); },
  };
}

describe("dual endorsement in the live-path scenarios", () => {
  it("honest: payment carries BOTH sigs and the batch has a verified leanVM proof", async () => {
    stored.length = 0;
    const r = await runScenario("honest", deps());
    const sign = r.events.find((e) => e.kind === "sign")!;
    expect(sign.detail?.dual).toBe(true);
    expect(typeof sign.detail?.leanLeaf).toBe("number"); // leanXMSS sig present
    const batch = r.events.find((e) => e.kind === "batch-post")!;
    expect(String(batch.detail?.proofSha256)).toMatch(/^0x[0-9a-f]{64}$/); // verified proof
    expect(stored).toHaveLength(1); // stored for /api/proof/:batchId
  }, 120_000);

  it("aggregator_fraud: valid dual endorsements still produce a verified leanVM proof", async () => {
    const r = await runScenario("aggregator_fraud", deps());
    const batch = r.events.find((e) => e.kind === "batch-post" && e.detail?.proofSha256);
    expect(batch).toBeTruthy();
    expect((batch!.detail as { n: number }).n).toBe(2);
  }, 120_000);
});
