import type {
  BatchProof,
  DataSource,
  JobResponse,
  JobStep,
  ScenarioName,
  ScenarioRun,
  ScenarioStep,
  Snapshot,
} from "./types";
import { MockDataSource } from "./mock";

const LIVE_LABEL = "Live on Hedera testnet";

export interface MirrorConfig {
  statusUrl: string;
  scenarioUrl: string;
  deploymentsUrl: string;
  proofBase: string;
  snapshotUrl: string; // GET /api/snapshot (live roster); falls back to /data/snapshot.json
  jobBase: string; // GET /api/job/:id
}

export const DEFAULT_MIRROR_CONFIG: MirrorConfig = {
  statusUrl: "/api/status",
  scenarioUrl: "/api/scenario",
  deploymentsUrl: "/deployments/testnet.json",
  proofBase: "/api/proof",
  snapshotUrl: "/api/snapshot",
  jobBase: "/api/job",
};

interface StatusResponse {
  serverTimeMs?: number;
  runner?: { online?: boolean; lastHeartbeatMs?: number | null };
  queue?: { depth?: number };
  mode?: string;
  replay?: boolean;
  kvConfigured?: boolean;
}
interface DeploymentsFile {
  mirrorNode?: string;
  contracts?: Record<string, { address?: string | null }>;
  hcs?: { auditTopicId?: string | null; daTopicId?: string | null; heartbeatTopicId?: string | null };
}

async function getJson<T>(url: string, timeoutMs = 4500): Promise<T | null> {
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

function mapDeployment(d: DeploymentsFile, fallback: Snapshot["deployment"]): Snapshot["deployment"] {
  const contracts: Record<string, string> = {};
  for (const [name, c] of Object.entries(d.contracts ?? {})) if (c?.address) contracts[name] = c.address;
  const hcsTopicId = d.hcs?.auditTopicId ?? d.hcs?.daTopicId ?? d.hcs?.heartbeatTopicId ?? fallback.hcsTopicId;
  return {
    hcsTopicId: hcsTopicId ?? null,
    contracts: Object.keys(contracts).length ? contracts : fallback.contracts,
    mirrorBase: d.mirrorNode ? `${d.mirrorNode.replace(/\/$/, "")}/api/v1` : fallback.mirrorBase,
  };
}

function mapJobStep(s: JobStep): ScenarioStep {
  const status: ScenarioStep["status"] =
    s.status === "confirmed" ? "done" : s.status === "failed" ? "fail" : s.status === "active" ? "active" : "pending";
  return {
    label: s.label,
    status,
    hashscanUrl: s.hashscan ?? undefined,
    amountTinybar: typeof s.amountTinybar === "string" ? Number(s.amountTinybar) : s.amountTinybar,
    from: s.from,
    to: s.to,
    reason: s.reason,
    simulated: s.simulated,
  };
}

/** Live source on the real backend contracts (docs/API.md). Only used when the runner is online. */
export class MirrorDataSource implements DataSource {
  readonly kind = "mirror" as const;
  private demo = new MockDataSource(false);
  private online = false;
  private busy = false;

  constructor(private cfg: MirrorConfig = DEFAULT_MIRROR_CONFIG) {}

  canRunScenarios(): boolean {
    return this.online && !this.busy;
  }

  async getSnapshot(): Promise<Snapshot> {
    const [status, deployments, live, bundled] = await Promise.all([
      getJson<StatusResponse>(this.cfg.statusUrl),
      getJson<DeploymentsFile>(this.cfg.deploymentsUrl),
      getJson<Snapshot>(this.cfg.snapshotUrl),
      getJson<Snapshot>("/data/snapshot.json"),
    ]);

    const snap = live && Array.isArray(live.payments) ? live : bundled;
    const base = snap && Array.isArray(snap.payments) ? snap : await this.demo.getSnapshot();

    const hb = status?.runner?.lastHeartbeatMs ?? null;
    const serverNow = status?.serverTimeMs ?? Date.now();
    const fresh = typeof hb === "number" && serverNow - hb <= 3 * 60 * 1000;
    const replayFlag = status?.replay === true || status?.mode === "replay";
    const online = Boolean(status?.runner?.online) && fresh && status?.kvConfigured !== false && !replayFlag;
    this.online = online;

    const hasContracts = base.deployment && Object.keys(base.deployment.contracts ?? {}).length > 0;
    const deployment = hasContracts ? base.deployment : deployments ? mapDeployment(deployments, base.deployment) : base.deployment;

    return {
      ...base,
      status: {
        mode: online ? "LIVE" : "REPLAY",
        online,
        lastHeartbeatMs: hb ?? base.status?.lastHeartbeatMs ?? null,
        queueDepth: status?.queue?.depth ?? 0,
        network: "testnet",
        degradedReason: online ? null : "runner offline",
      },
      deployment,
    };
  }

  /** Lightweight status probe for the header LIVE gate. */
  async isOnline(): Promise<boolean> {
    const status = await getJson<StatusResponse>(this.cfg.statusUrl);
    const hb = status?.runner?.lastHeartbeatMs ?? null;
    const serverNow = status?.serverTimeMs ?? Date.now();
    const fresh = typeof hb === "number" && serverNow - hb <= 3 * 60 * 1000;
    this.online = Boolean(status?.runner?.online) && fresh && status?.kvConfigured !== false && status?.replay !== true;
    return this.online;
  }

  async getProof(batchId: string): Promise<BatchProof | null> {
    const live = await getJson<BatchProof>(`${this.cfg.proofBase}/${batchId}`);
    if (live && (live as any).sha256) return { ...live, batchId };
    return this.demo.getProof(batchId);
  }

  async runScenario(name: ScenarioName, onStep: (run: ScenarioRun) => void): Promise<ScenarioRun> {
    this.busy = true;
    const run: ScenarioRun = {
      name,
      label: LIVE_LABEL,
      done: false,
      steps: [{ label: "Enqueue on the live runner", status: "active" }],
    };
    onStep({ ...run, steps: [...run.steps] });
    try {
      const res = await fetch(this.cfg.scenarioUrl, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ scenario: name }),
      });
      const body = (await res.json().catch(() => ({}))) as { id?: string; retryAfterMs?: number; error?: string };
      if (!res.ok || !body.id) {
        run.steps[0].status = "fail";
        run.steps[0].reason =
          res.status === 429
            ? `rate limited — retry in ${Math.ceil((body.retryAfterMs ?? 7000) / 1000)}s`
            : res.status === 503
              ? "runner offline"
              : body.error ?? `error ${res.status}`;
        run.done = true;
        onStep({ ...run, steps: [...run.steps] });
        return run;
      }
      run.jobId = body.id;
      run.steps[0].status = "done";
      onStep({ ...run, steps: [...run.steps] });

      // Poll the job until it finishes or times out (~40s).
      for (let i = 0; i < 34; i++) {
        await new Promise((r) => setTimeout(r, 1200));
        const job = await getJson<JobResponse>(`${this.cfg.jobBase}/${body.id}`);
        if (!job) continue;
        const steps = job.steps?.length ? job.steps.map(mapJobStep) : run.steps;
        const finished = job.status === "done" || job.status === "failed";
        // The runner emits only pending|confirmed|failed; show a spinner on the first in-flight step.
        if (!finished) {
          const idx = steps.findIndex((s) => s.status === "pending");
          if (idx >= 0) steps[idx].status = "active";
        }
        run.steps = steps;
        run.done = finished;
        onStep({ ...run, steps: [...steps], done: finished });
        if (finished) return run;
      }
      run.done = true;
      onStep({ ...run, steps: [...run.steps], done: true });
      return run;
    } catch {
      run.steps[0].status = "fail";
      run.steps[0].reason = "network error reaching the runner";
      run.done = true;
      onStep({ ...run, steps: [...run.steps] });
      return run;
    } finally {
      this.busy = false;
    }
  }
}
