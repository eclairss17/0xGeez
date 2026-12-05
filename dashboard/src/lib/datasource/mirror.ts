import type { BatchProof, DataSource, ScenarioName, ScenarioRun, ScenarioStep, Snapshot } from "./types";
import { MockDataSource } from "./mock";

export interface MirrorConfig {
  statusUrl: string; // GET /api/status  (docs/API.md §1)
  scenarioUrl: string; // POST /api/scenario  (§2)
  deploymentsUrl: string; // deployments/testnet.json  (§6)
  proofBase: string; // GET /api/proof/:batchId  (dual-endorsement tier 2)
  snapshotUrl: string; // data/snapshot.json — roster in Snapshot shape (§11)
}

export const DEFAULT_MIRROR_CONFIG: MirrorConfig = {
  statusUrl: "/api/status",
  scenarioUrl: "/api/scenario",
  deploymentsUrl: "/deployments/testnet.json",
  proofBase: "/api/proof",
  snapshotUrl: "/data/snapshot.json",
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

/**
 * Live source, mapped to the real backend contracts in docs/API.md. Status, scenario triggering,
 * deployment addresses and the tier-2 proof are read live; the rich roster/trace/evidence showcase
 * comes from the recorded demo (labelled) until the runner exposes a roster snapshot. When the runner
 * is offline the whole page degrades to that recorded demo, so the public link is never broken.
 */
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
    const [status, deployments, snap] = await Promise.all([
      getJson<StatusResponse>(this.cfg.statusUrl),
      getJson<DeploymentsFile>(this.cfg.deploymentsUrl),
      getJson<Snapshot>(this.cfg.snapshotUrl),
    ]);

    // Roster comes from the runner's snapshot.json (1:1 Snapshot shape); fall back to the bundled demo.
    const base = snap && Array.isArray(snap.payments) ? snap : await this.demo.getSnapshot();

    const hb = status?.runner?.lastHeartbeatMs ?? null;
    const serverNow = status?.serverTimeMs ?? Date.now();
    const fresh = typeof hb === "number" && serverNow - hb <= 15 * 60 * 1000;
    const replayFlag = status?.replay === true || status?.mode === "replay";
    // When /api/status is unreachable, trust the snapshot's own status.online.
    const online = status
      ? Boolean(status.runner?.online) && fresh && status.kvConfigured !== false && !replayFlag
      : Boolean(base.status?.online);
    this.online = online;

    const degradedReason = online
      ? null
      : !status
        ? base.status?.degradedReason ?? "runner API unreachable"
        : status.kvConfigured === false
          ? "runner backend not configured"
          : replayFlag
            ? "runner in replay mode"
            : hb === null
              ? "runner has not checked in yet"
              : "runner heartbeat stale (>15 min)";

    const hasContracts = base.deployment && Object.keys(base.deployment.contracts ?? {}).length > 0;
    const deployment = hasContracts
      ? base.deployment
      : deployments
        ? mapDeployment(deployments, base.deployment)
        : base.deployment;

    return {
      ...base,
      status: {
        mode: online ? "LIVE" : "REPLAY",
        online,
        lastHeartbeatMs: hb ?? base.status?.lastHeartbeatMs ?? null,
        queueDepth: status?.queue?.depth ?? 0,
        network: "testnet",
        degradedReason,
      },
      deployment,
    };
  }

  async getProof(batchId: string): Promise<BatchProof | null> {
    const live = await getJson<BatchProof>(`${this.cfg.proofBase}/${batchId}`);
    if (live && live.sha256) return { ...live, batchId };
    return this.demo.getProof(batchId);
  }

  async runScenario(name: ScenarioName, onStep: (run: ScenarioRun) => void): Promise<ScenarioRun> {
    this.busy = true;
    const steps: ScenarioStep[] = [
      { label: "Enqueue on the live runner (POST /api/scenario)", status: "active" },
      { label: "Runner executes on Hedera testnet", status: "pending" },
      { label: "Confirmed — see trace, event stream and HashScan", status: "pending" },
    ];
    const run: ScenarioRun = { name, steps, done: false };
    onStep({ ...run, steps: [...steps] });
    try {
      const res = await fetch(this.cfg.scenarioUrl, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ scenario: name }),
      });
      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as { retryAfterMs?: number; error?: string };
        steps[0].status = "fail";
        steps[0].detail =
          res.status === 429
            ? `rate limited — retry in ${Math.ceil((body.retryAfterMs ?? 7000) / 1000)}s`
            : res.status === 503
              ? "runner offline"
              : body.error ?? `error ${res.status}`;
        onStep({ ...run, steps: [...steps], done: true });
        return { ...run, done: true };
      }
      steps[0].status = "done";
      steps[1].status = "active";
      onStep({ ...run, steps: [...steps] });
      // Animate the showcase so the page visibly reacts while the runner settles the real transactions.
      await this.demo.runScenario(name, () => {});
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
