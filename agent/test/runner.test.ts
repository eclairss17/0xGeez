import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { keccak256, toUtf8Bytes } from "ethers";
import { keygen } from "../src/crypto/xmss.js";
import { SimulatedChain } from "../src/swarm/chain.js";
import { DEMO_GAS } from "../src/swarm/scenario.js";
import { RunnerLoop, type RunnerDeps } from "../src/runner/loop.js";
import { InMemoryKvQueue } from "../src/runner/kvQueue.js";
import type { RunResult } from "../src/swarm/events.js";

const key = keygen(keccak256(toUtf8Bytes("run/seed")), keccak256(toUtf8Bytes("run/master")), 8);
const downgrade = JSON.parse(readFileSync(new URL("../src/evidence/fixtures/simulated-downgrade.json", import.meta.url), "utf8"));

function setup(over: Partial<RunnerDeps> = {}) {
  const queue = (over.queue as InMemoryKvQueue) ?? new InMemoryKvQueue();
  const live: RunResult[] = [];
  let leaf = 0;
  const loop = new RunnerLoop({
    chain: new SimulatedChain(), key, reserveLeaf: () => leaf++,
    agentAddress: "0xA6E5", merchant: "0x7E5F4552091A69125d5DfCb7b8C2659029395Bdf",
    gas: DEMO_GAS, simulatedDowngrade: downgrade,
    spendCapTinybar: 1_000_000_000n, perScenarioTinybar: 100_000_000n,
    writeLive: (r) => live.push(r),
    ...over,
    queue,
  });
  return { loop, queue, live };
}

describe("RunnerLoop", () => {
  it("returns null when the queue is empty", async () => {
    const queue = new InMemoryKvQueue();
    const { loop } = setup({ queue });
    expect(await loop.tick()).toBeNull();
  });

  it("processes a queued job and writes the live run", async () => {
    const queue = new InMemoryKvQueue();
    const { loop, live } = setup({ queue });
    queue.push({ id: "job_1", scenario: "honest", ts: Date.now() });
    const r = await loop.tick();
    expect(r?.events.some((e) => e.kind === "release-direct")).toBe(true);
    expect(live).toHaveLength(1);
    expect(loop.spentTinybar).toBe(100_000_000n);
    expect(loop.processingId).toBeNull();
  });

  it("stops paying once the spend cap is reached but stays alive", async () => {
    const queue = new InMemoryKvQueue();
    const { loop } = setup({ queue, spendCapTinybar: 150_000_000n, perScenarioTinybar: 100_000_000n });
    queue.push({ id: "a", scenario: "honest", ts: 0 });
    queue.push({ id: "b", scenario: "honest", ts: 0 });
    expect(await loop.tick()).not.toBeNull(); // first: 100M <= 150M
    expect(await loop.tick()).toBeNull();      // second would exceed cap -> dropped
    expect(loop.spentTinybar).toBe(100_000_000n);
  });

  it("cirg_downgrade does not count against the spend cap", async () => {
    const queue = new InMemoryKvQueue();
    const { loop } = setup({ queue });
    queue.push({ id: "c", scenario: "cirg_downgrade", ts: 0 });
    await loop.tick();
    expect(loop.spentTinybar).toBe(0n);
  });

  it("publishes a heartbeat with spend and cap", async () => {
    const queue = new InMemoryKvQueue();
    const { loop } = setup({ queue, now: () => 1765000000000 });
    await loop.publishHeartbeat();
    expect(queue.last).toEqual({ ms: 1765000000000, spentTinybar: "0", capTinybar: "1000000000", processingId: null });
  });

  it("runs an ambient honest round", async () => {
    const { loop, live } = setup();
    const r = await loop.ambientRound();
    expect(r?.events.some((e) => e.kind === "lock")).toBe(true);
    expect(live).toHaveLength(1);
  });

  it("tracks a queued job: makeJobSink -> running -> recordRun, and pushes a snapshot", async () => {
    const queue = new InMemoryKvQueue();
    const calls: string[] = [];
    let snaps = 0;
    const sink = {
      running: async () => { calls.push("running"); },
      recordRun: async () => { calls.push("recordRun"); },
      fail: async () => { calls.push("fail"); },
    };
    const { loop } = setup({
      queue,
      makeJobSink: (id, scenario) => { calls.push(`make:${id}:${scenario}`); return sink; },
      pushSnapshot: async () => { snaps++; },
    });
    queue.push({ id: "job_x", scenario: "honest", ts: 0 });
    await loop.tick();
    expect(calls).toEqual(["make:job_x:honest", "running", "recordRun"]);
    expect(snaps).toBe(1);
  });
  it("forwards the finished run's real payments to pushSnapshot", async () => {
    const queue = new InMemoryKvQueue();
    let seen: unknown[] | undefined;
    const { loop } = setup({ queue, pushSnapshot: async (r) => { seen = r.payments; } });
    queue.push({ id: "job_p", scenario: "honest", ts: 0 });
    await loop.tick();
    expect(seen).toHaveLength(1);
    expect((seen as Array<{ amountTinybar: number }>)[0].amountTinybar).toBe(100_000_000);
  });


  it("ambient rounds are not tracked as jobs (no job id)", async () => {
    const calls: string[] = [];
    const { loop } = setup({ makeJobSink: (id) => { calls.push(id); return { running: async () => {}, recordRun: async () => {}, fail: async () => {} }; } });
    await loop.ambientRound();
    expect(calls).toEqual([]);
  });
});
