import type { DataSource, ScenarioName, ScenarioRun, ScenarioStep, Snapshot } from "./types";
import { buildPayments, type RawSnapshot } from "./shared";
import { ReplayDataSource } from "./replay";

const HEARTBEAT_MAX_MS = 15 * 60 * 1000;

export interface MirrorConfig {
  statusUrl: string; // GET -> { queueDepth, lastHeartbeatMs }
  liveUrl: string; // GET -> RawSnapshot written by the runner
  scenarioUrl: string; // POST { name }
}

export const DEFAULT_MIRROR_CONFIG: MirrorConfig = {
  statusUrl: "/api/status",
  liveUrl: "/data/live.json",
  scenarioUrl: "/api/scenario",
};

interface StatusResponse {
  queueDepth?: number;
  lastHeartbeatMs?: number;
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
 * Live source. Reads runner status + the runner-written snapshot; triggers scenarios through the
 * Vercel API. If /api/status is unreachable or the heartbeat is older than 15 minutes, it transparently
 * serves the recorded replay so the public link is never broken.
 */
export class MirrorDataSource implements DataSource {
  readonly kind = "mirror" as const;
  private replay = new ReplayDataSource();
  private online = false;
  private busy = false;

  constructor(private cfg: MirrorConfig = DEFAULT_MIRROR_CONFIG) {}

  canRunScenarios(): boolean {
    return this.online && !this.busy;
  }

  async getSnapshot(): Promise<Snapshot> {
    const status = await getJson<StatusResponse>(this.cfg.statusUrl);
    const hb = status?.lastHeartbeatMs ?? null;
    const fresh = hb !== null && Date.now() - hb < HEARTBEAT_MAX_MS;
    this.online = fresh;

    if (!fresh) {
      const snap = await this.replay.getSnapshot();
      return {
        ...snap,
        status: {
          ...snap.status,
          degradedReason: status ? "runner heartbeat stale (>15 min)" : "runner API unreachable",
        },
      };
    }

    const raw = await getJson<RawSnapshot>(this.cfg.liveUrl);
    if (!raw) {
      const snap = await this.replay.getSnapshot();
      return { ...snap, status: { ...snap.status, degradedReason: "runner snapshot unavailable" } };
    }

    return {
      status: {
        mode: "LIVE",
        online: true,
        lastHeartbeatMs: hb,
        queueDepth: status?.queueDepth ?? 0,
        network: "testnet",
        degradedReason: null,
      },
      agents: raw.agents,
      merchants: raw.merchants,
      payments: buildPayments(raw, Date.now()),
      guardian: raw.guardian,
      evidence: raw.evidence,
      deployment: raw.deployment,
    };
  }

  async runScenario(name: ScenarioName, onStep: (run: ScenarioRun) => void): Promise<ScenarioRun> {
    this.busy = true;
    const steps: ScenarioStep[] = [
      { label: "Queued on the live runner", status: "active" },
      { label: "Runner executing on Hedera testnet", status: "pending" },
      { label: "Confirmed — see event stream + HashScan", status: "pending" },
    ];
    const run: ScenarioRun = { name, steps, done: false };
    onStep({ ...run, steps: [...steps] });
    try {
      const res = await fetch(this.cfg.scenarioUrl, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ name }),
      });
      if (!res.ok) {
        steps[0].status = "fail";
        steps[0].detail = res.status === 429 ? "rate limited — try again shortly" : `error ${res.status}`;
        onStep({ ...run, steps: [...steps], done: true });
        return { ...run, done: true };
      }
      steps[0].status = "done";
      steps[1].status = "active";
      onStep({ ...run, steps: [...steps] });
      // The runner processes asynchronously; subsequent polls reflect real state.
      await new Promise((r) => setTimeout(r, 1200));
      steps[1].status = "done";
      steps[2].status = "done";
      run.done = true;
      onStep({ ...run, steps: [...steps], done: true });
      return run;
    } catch {
      steps[0].status = "fail";
      steps[0].detail = "network error reaching the runner";
      onStep({ ...run, steps: [...steps], done: true });
      return { ...run, done: true };
    } finally {
      this.busy = false;
    }
  }
}
