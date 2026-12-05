// Queue + heartbeat transport for the runner. The runner is OUTBOUND-ONLY: it RPOPs jobs the serverless
// API pushed and writes its heartbeat; it never listens on a socket. HttpKvQueue talks to the same
// Upstash KV as dashboard/api over REST; InMemoryKvQueue backs the loop tests.
import type { Scenario } from "../swarm/events.js";

export interface QueueJob { id: string; scenario: Scenario; ts: number }
export interface Heartbeat { ms: number; spentTinybar: string; capTinybar: string; processingId: string | null }

export interface KvQueue {
  pop(): Promise<QueueJob | null>;
  depth(): Promise<number>;
  setHeartbeat(hb: Heartbeat): Promise<void>;
}

const KEYS = { queue: "0xgeez:queue", heartbeat: "0xgeez:heartbeat" };

export class HttpKvQueue implements KvQueue {
  constructor(private readonly url: string, private readonly token: string) {}

  private async cmd(c: (string | number)[]): Promise<unknown> {
    const r = await fetch(this.url, {
      method: "POST",
      headers: { Authorization: `Bearer ${this.token}`, "Content-Type": "application/json" },
      body: JSON.stringify(c),
    });
    if (!r.ok) throw new Error(`kv ${r.status}`);
    return (await r.json() as { result: unknown }).result;
  }

  async pop(): Promise<QueueJob | null> {
    const raw = (await this.cmd(["RPOP", KEYS.queue])) as string | null;
    return raw ? (JSON.parse(raw) as QueueJob) : null;
  }

  async depth(): Promise<number> {
    return Number(await this.cmd(["LLEN", KEYS.queue])) || 0;
  }

  async setHeartbeat(hb: Heartbeat): Promise<void> {
    await this.cmd(["SET", KEYS.heartbeat, JSON.stringify(hb), "EX", 1800]);
  }
}

export class InMemoryKvQueue implements KvQueue {
  private jobs: QueueJob[] = [];
  last: Heartbeat | null = null;

  push(job: QueueJob): void { this.jobs.push(job); }
  async pop(): Promise<QueueJob | null> { return this.jobs.shift() ?? null; }
  async depth(): Promise<number> { return this.jobs.length; }
  async setHeartbeat(hb: Heartbeat): Promise<void> { this.last = hb; }
}
