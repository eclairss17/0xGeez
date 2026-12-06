import { describe, it, expect } from "vitest";
import { enrichStep, decodeRevertReason, JobTracker, type AbiLike, type JobRecord, type StepEnrichment } from "../src/runner/jobTracker.js";
import type { RunEvent } from "../src/swarm/events.js";

// Mock ABI: recognises one event log and one custom error selector.
const abi: AbiLike = {
  parseLog: (l) => (l.data === "0xevent" ? { name: "Locked", args: { id: "0x1", amount: 100n } } : null),
  parseError: (d) => (d === "0x1234abcd" ? { name: "InsufficientBond", args: [] } : null),
};

const receipt = (status: number) => ({
  from: "0xAA", to: "0xBB", status, gasUsed: 100_000n, gasPrice: 50_000_000_000n,
  logs: [{ topics: ["0xt"], data: "0xevent" }],
});

const ev = (over: Partial<RunEvent>): RunEvent => ({
  t: 0, kind: "guardian", scenario: "honest", simulated: false, guardianState: "NORMAL", rule: null,
  txId: null, hashscan: null, summary: "step", ...over,
});

describe("enrichStep — real receipt + mirror, confirmed only on SUCCESS", () => {
  it("fills from/to/amount/fee/events from the receipt + mirror (not hard-coded) and confirms on success", () => {
    const en = enrichStep(receipt(1), { amount: 100_000, result: "SUCCESS" }, [abi]);
    expect(en.status).toBe("confirmed");
    expect(en.from).toBe("0xAA");
    expect(en.to).toBe("0xBB");
    expect(en.amountTinybar).toBe("100000"); // from the mirror amount
    expect(en.amountHbar).toBe("0.001");
    expect(en.feeTinybar).toBe("500000"); // 100000 gas * 50e9 weibar / 1e10 = 500000 tinybar
    expect(en.events).toEqual([{ name: "Locked", args: { id: "0x1", amount: "100" } }]);
    expect(en.reason).toBeNull();
  });

  it("marks failed with a decoded custom-error reason when the mirror reports a revert", () => {
    const en = enrichStep(receipt(0), { result: "CONTRACT_REVERT_EXECUTED", error_message: "0x1234abcd" }, [abi]);
    expect(en.status).toBe("failed");
    expect(en.reason).toBe("InsufficientBond");
  });

  it("never confirms when the mirror result is not SUCCESS even if the EVM status is 1", () => {
    const en = enrichStep(receipt(1), { result: "CONTRACT_REVERT_EXECUTED" }, [abi]);
    expect(en.status).toBe("failed");
  });

  it("amount is null (not a fabricated value) when the mirror provides none", () => {
    const en = enrichStep(receipt(1), { result: "SUCCESS" }, [abi]);
    expect(en.amountTinybar).toBeNull();
    expect(en.amountHbar).toBeNull();
  });
});

describe("decodeRevertReason", () => {
  it("decodes a custom error selector via the ABI", () => {
    expect(decodeRevertReason([abi], "0x1234abcd")).toBe("InsufficientBond");
  });
  it("returns null for unknown 0x data and passes plain strings through", () => {
    expect(decodeRevertReason([abi], "0xdeadbeef")).toBeNull();
    expect(decodeRevertReason([abi], "custom revert text")).toBe("custom revert text");
    expect(decodeRevertReason([abi], null)).toBeNull();
  });
});

describe("JobTracker — writes after every step", () => {
  const confirmedEnrich: StepEnrichment = { from: "0xA", to: "0xB", amountTinybar: "100000", amountHbar: "0.001", feeTinybar: "500000", events: [{ name: "Locked", args: {} }], status: "confirmed", reason: null };

  it("records running -> each step -> done, persisting after each step; off-chain steps confirm, on-chain enrich", async () => {
    const writes: JobRecord[] = [];
    const t = new JobTracker("job_1", "honest", async (rec) => { writes.push(structuredClone(rec)); }, () => 123);
    const events = [ev({ kind: "guardian", summary: "route direct" }), ev({ kind: "lock", txId: "0xhash", hashscan: "https://h/0xhash", summary: "lock" })];
    await t.recordRun(events, async () => confirmedEnrich);
    const last = writes.at(-1)!;
    expect(last.status).toBe("done");
    expect(last.steps).toHaveLength(2);
    expect(last.steps[0]).toMatchObject({ txId: null, status: "confirmed", fn: "", kind: "guardian" }); // off-chain guardian
    expect(last.steps[1]).toMatchObject({ txId: "0xhash", kind: "lock", fn: "lock", status: "confirmed", from: "0xA", amountTinybar: "100000" });
    expect(writes.length).toBeGreaterThanOrEqual(4); // running + per-step (2) + done
    expect(writes.some((w) => w.status === "running")).toBe(true);
  });

  it("a reverted on-chain step makes the job failed with the step's decoded reason", async () => {
    const writes: JobRecord[] = [];
    const t = new JobTracker("job_2", "aggregator_fraud", async (rec) => { writes.push(structuredClone(rec)); });
    const failEnrich: StepEnrichment = { ...confirmedEnrich, status: "failed", reason: "InsufficientBond" };
    await t.recordRun([ev({ kind: "batch-post", txId: "0xbad", hashscan: "h", summary: "post" })], async () => failEnrich);
    const last = writes.at(-1)!;
    expect(last.status).toBe("failed");
    expect(last.error).toBe("InsufficientBond");
    expect(last.steps[0].status).toBe("failed");
    expect(last.steps[0].reason).toBe("InsufficientBond");
  });

  it("fail() decodes a thrown custom error", async () => {
    const writes: JobRecord[] = [];
    const t = new JobTracker("job_3", "honest", async (rec) => { writes.push(structuredClone(rec)); });
    await t.running();
    await t.fail({ data: "0x1234abcd" }, [abi]);
    const last = writes.at(-1)!;
    expect(last.status).toBe("failed");
    expect(last.error).toBe("InsufficientBond");
  });
});
