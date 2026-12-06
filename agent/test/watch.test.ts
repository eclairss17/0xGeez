import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import {
  mapGithubCommit, classifyCirgStatement, pollFormalMath, pollCirg, emptyState,
  type FetchLike, type FetchResponse, type GithubCommit, type CirgStatement,
} from "../src/evidence/watch.js";

const commits: GithubCommit[] = JSON.parse(readFileSync(new URL("../src/evidence/fixtures/formal-math-commits.json", import.meta.url), "utf8"));
const statements: CirgStatement[] = JSON.parse(readFileSync(new URL("../src/evidence/fixtures/cirg-statements.json", import.meta.url), "utf8"));

function res(status: number, body: unknown, etag: string | null = null): FetchResponse {
  return { status, headers: { get: (n) => (n.toLowerCase() === "etag" ? etag : null) }, json: async () => body, text: async () => JSON.stringify(body) };
}

describe("evidence watcher", () => {
  it("maps formal-math commits to lean-checked, non-practical, real verdicts", () => {
    const v = mapGithubCommit(commits[0]);
    expect(v.provenance).toBe("lean-checked");
    expect(v.practical).toBe(false);
    expect(v.simulated).toBe(false);
    expect(v.scheme).toBe("module-lattice");
  });

  it("classifies the real galactic CIRG statement as lowers + NOT practical", () => {
    const v = classifyCirgStatement(statements[0]);
    expect(v.provenance).toBe("cirg");
    expect(v.direction).toBe("lowers");
    expect(v.practical).toBe(false);
    expect(v.simulated).toBe(false);
  });

  it("marks a CIRG statement practical only when its own text asserts a practical break", () => {
    const v = classifyCirgStatement({ id: "t", title: "Practical polynomial-time attack", body: "a practical, efficient polynomial-time break of ML-DSA; lowers confidence" });
    expect(v.practical).toBe(true);
    expect(v.direction).toBe("lowers");
    expect(v.simulated).toBe(false);
  });

  it("honors ETag: a 304 returns the cached items without remapping", async () => {
    const state = emptyState();
    let call = 0;
    const fetchFn: FetchLike = async () => { call++; return call === 1 ? res(200, commits, '"etag-1"') : res(304, null); };
    const first = await pollFormalMath(fetchFn, state);
    expect(first).toHaveLength(2);
    expect(state.formalMath.etag).toBe('"etag-1"');
    const second = await pollFormalMath(fetchFn, state);
    expect(second).toBe(first); // same cached array
  });

  it("falls back to cache on a network failure and never emits simulated items", async () => {
    const state = emptyState();
    const ok: FetchLike = async () => res(200, statements, null);
    const got = await pollCirg(ok, state);
    expect(got.every((v) => v.simulated === false)).toBe(true);
    const boom: FetchLike = async () => { throw new Error("cirg.org unreachable"); };
    const after = await pollCirg(boom, state);
    expect(after).toEqual(got); // cached
  });
});
