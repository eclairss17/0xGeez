import { MockDataSource } from "./mock";
import type { BatchProof, DataSource, ScenarioName, ScenarioRun, ScenarioStep, Snapshot } from "./types";

const REPLAY_LABEL = "Replay of a recorded testnet run";
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

interface RawEvent {
  t: number;
  scenario: ScenarioName;
  kind: string;
  simulated?: boolean;
  txId?: string | null;
  hashscan?: string | null;
  summary: string;
  detail?: { amountTinybar?: number; from?: string; to?: string };
}

async function getJson<T>(url: string, timeoutMs = 4000): Promise<T | null> {
  try {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), timeoutMs);
    const res = await fetch(url, { signal: ctrl.signal, cache: "no-store" });
    clearTimeout(t);
    if (!res.ok) return null;
    return (await res.json()) as T;
  } catch {
    return null;
  }
}

/**
 * REPLAY mode. The roster comes from the bundled snapshot.json; the attack buttons PLAY the recorded
 * run (replay.json events) step by step with their real HashScan links. It NEVER enqueues a job.
 */
export class ReplaySource implements DataSource {
  readonly kind = "replay" as const;
  private demo = new MockDataSource(false);
  private events: RawEvent[] | null | undefined;

  canRunScenarios(): boolean {
    return true;
  }

  async getSnapshot(): Promise<Snapshot> {
    const snap = await getJson<Snapshot>("/data/snapshot.json");
    const base = snap && Array.isArray(snap.payments) ? snap : await this.demo.getSnapshot();
    return {
      ...base,
      status: {
        mode: "REPLAY",
        online: false,
        lastHeartbeatMs: base.status?.lastHeartbeatMs ?? null,
        queueDepth: 0,
        network: "testnet",
        degradedReason: base.status?.degradedReason ?? "showing a recorded testnet run",
      },
    };
  }

  async getProof(batchId: string): Promise<BatchProof | null> {
    const live = await getJson<BatchProof>(`/api/proof/${batchId}`);
    if (live && (live as any).sha256) return { ...live, batchId };
    return this.demo.getProof(batchId);
  }

  private async loadEvents(): Promise<RawEvent[]> {
    if (this.events !== undefined) return this.events ?? [];
    const r = await getJson<{ events: RawEvent[] }>("/data/replay.json");
    this.events = r?.events ?? null;
    return this.events ?? [];
  }

  async runScenario(name: ScenarioName, onStep: (run: ScenarioRun) => void): Promise<ScenarioRun> {
    const events = (await this.loadEvents()).filter((e) => e.scenario === name);
    const steps: ScenarioStep[] = events.map((e) => ({
      label: e.summary,
      status: "pending",
      hashscanUrl: e.hashscan ?? undefined,
      amountTinybar: e.detail?.amountTinybar,
      from: e.detail?.from,
      to: e.detail?.to,
      simulated: e.simulated,
    }));
    if (!steps.length) {
      // Fall back to the demo's scripted steps if no recorded events exist for this scenario.
      return this.demo.runScenario(name, onStep);
    }
    const run: ScenarioRun = { name, steps, done: false, label: REPLAY_LABEL };
    onStep({ ...run, steps: [...steps] });
    for (let i = 0; i < steps.length; i++) {
      steps[i].status = "active";
      onStep({ ...run, steps: [...steps] });
      await sleep(560);
      steps[i].status = "done"; // recorded steps are already confirmed on-chain
      onStep({ ...run, steps: [...steps] });
      await sleep(140);
    }
    run.done = true;
    onStep({ ...run, steps: [...steps], done: true });
    return run;
  }
}
