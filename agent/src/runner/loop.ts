// Runner loop core, independent of transport and chain so it can be driven by SimulatedChain + an
// in-memory queue in tests and by the live ethers/HCS stack in production. tick() processes at most one
// queued job; ambientRound() runs a background honest payment; both respect the spend cap.
import type { XmssKey } from "../crypto/xmss.js";
import { runScenario, type ScenarioDeps } from "../swarm/scenario.js";
import type { ChainAdapter } from "../swarm/chain.js";
import type { GasSummary, RunResult, Scenario } from "../swarm/events.js";
import type { TreasuryAdapter } from "../defi/types.js";
import type { Heartbeat, KvQueue } from "./kvQueue.js";

export interface RunnerDeps {
  signPrice?: ScenarioDeps["signPrice"]; signServed?: ScenarioDeps["signServed"]; signCharge?: ScenarioDeps["signCharge"];
  chain: ChainAdapter;
  queue: KvQueue;
  key: XmssKey;
  reserveLeaf: () => number;
  agentAddress: string;
  merchant: string;
  gas: GasSummary;
  simulatedDowngrade: unknown[];
  cirgEvidence?: unknown[];
  spendCapTinybar: bigint;
  perScenarioTinybar: bigint; // conservative estimate charged against the cap per run
  treasury?: TreasuryAdapter; // for treasury_rebalance jobs
  dualSigner?: import("../crypto/dualSigner.js").DualSigner;
  escrowAddr?: string;
  storeProof?: (batchId: number, payload: { proofBase64: string; proofSha256: string; n: number; proveMs: number }) => Promise<void>;
  writeLive: (r: RunResult) => void;
  onRun?: (r: RunResult) => Promise<void> | void; // optional: publish DA / append HCS audit
  /** LIVE job tracking: build a per-job sink that persists the record to KV after each step (§12). */
  makeJobSink?: (id: string, scenario: Scenario) => JobSink;
  /** Push the full roster snapshot to KV after each job (§13). */
  pushSnapshot?: (r: RunResult) => Promise<void>;
  now?: () => number;
}

/** Per-job tracking surface the runner wires to a JobTracker (enrich + KV write baked in). */
export interface JobSink {
  running(): Promise<void>;
  recordRun(events: RunResult["events"]): Promise<void>;
  fail(err: unknown): Promise<void>;
}

export class RunnerLoop {
  spentTinybar = 0n;
  processingId: string | null = null;

  constructor(private readonly d: RunnerDeps) {}

  private now(): number { return (this.d.now ?? Date.now)(); }

  private underCap(): boolean {
    return this.spentTinybar + this.d.perScenarioTinybar <= this.d.spendCapTinybar;
  }

  private scenarioDeps(): ScenarioDeps {
    return {
      chain: this.d.chain, key: this.d.key, reserveLeaf: this.d.reserveLeaf,
      agentAddress: this.d.agentAddress, merchant: this.d.merchant, gas: this.d.gas,
      simulatedDowngrade: this.d.simulatedDowngrade,
      cirgEvidence: this.d.cirgEvidence,
      treasury: this.d.treasury,
      dualSigner: this.d.dualSigner,
      escrowAddr: this.d.escrowAddr,
      storeProof: this.d.storeProof,
      signPrice: this.d.signPrice, signServed: this.d.signServed, signCharge: this.d.signCharge,
    };
  }

  private async run(scenario: Scenario, jobId?: string): Promise<RunResult> {
    const sink = jobId ? this.d.makeJobSink?.(jobId, scenario) : undefined;
    await sink?.running();
    let r: RunResult;
    try {
      r = await runScenario(scenario, this.scenarioDeps());
    } catch (e) {
      await sink?.fail(e);
      throw e;
    }
    // cirg_downgrade spends no HBAR; everything else settles at least one transaction.
    if (scenario !== "cirg_downgrade") this.spentTinybar += this.d.perScenarioTinybar;
    this.d.writeLive(r);
    await sink?.recordRun(r.events);
    await this.d.onRun?.(r);
    await this.d.pushSnapshot?.(r);
    return r;
  }

  /** Process at most one queued job. Returns the run, or null if the queue was empty or the cap is hit. */
  async tick(): Promise<RunResult | null> {
    const job = await this.d.queue.pop();
    if (!job) return null;
    if (!this.underCap()) return null; // spend cap reached: drop paid work, stay alive
    this.processingId = job.id;
    try {
      return await this.run(job.scenario, job.id);
    } finally {
      this.processingId = null;
    }
  }

  /** Background activity so the dashboard is never idle. */
  async ambientRound(): Promise<RunResult | null> {
    if (!this.underCap()) return null;
    return this.run("honest");
  }

  heartbeat(): Heartbeat {
    return {
      ms: this.now(),
      spentTinybar: this.spentTinybar.toString(),
      capTinybar: this.d.spendCapTinybar.toString(),
      processingId: this.processingId,
    };
  }

  async publishHeartbeat(): Promise<void> {
    await this.d.queue.setHeartbeat(this.heartbeat());
  }
}
