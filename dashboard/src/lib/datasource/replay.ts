import replayRaw from "../../../data/replay.json";
import type { DataSource, ScenarioName, ScenarioRun, Snapshot } from "./types";
import { buildPayments, type RawSnapshot } from "./shared";

// replay.json is a recorded run with real on-chain references. Verify bundles are regenerated
// client-side (see shared.buildPayments) so the "don't trust us" panel still works in REPLAY mode.
export class ReplayDataSource implements DataSource {
  readonly kind = "replay" as const;
  private snapshot: Snapshot;

  constructor(reason = "runner offline — showing the last recorded run") {
    const raw = replayRaw as unknown as RawSnapshot;
    this.snapshot = {
      status: {
        mode: "REPLAY",
        online: false,
        lastHeartbeatMs: null,
        queueDepth: 0,
        network: "testnet",
        degradedReason: reason,
      },
      agents: raw.agents,
      merchants: raw.merchants,
      payments: buildPayments(raw, Date.now()),
      guardian: raw.guardian,
      evidence: raw.evidence,
      deployment: raw.deployment,
    };
  }

  canRunScenarios(): boolean {
    return false;
  }

  async getSnapshot(): Promise<Snapshot> {
    return this.snapshot;
  }

  async runScenario(name: ScenarioName, onStep: (run: ScenarioRun) => void): Promise<ScenarioRun> {
    const run: ScenarioRun = {
      name,
      steps: [{ label: "Live runner offline — scenarios disabled in REPLAY mode", status: "fail" }],
      done: true,
    };
    onStep(run);
    return run;
  }
}
