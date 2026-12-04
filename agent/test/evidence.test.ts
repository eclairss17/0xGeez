import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { grade, type RawFeedItem } from "../src/evidence/feed.js";
import { migrationWarranted } from "../src/evidence/grade.js";

function load(name: string): RawFeedItem[] {
  return JSON.parse(readFileSync(new URL(`../src/evidence/fixtures/${name}`, import.meta.url), "utf8"));
}

describe("evidence grading", () => {
  it("the real Nov 30 CIRG statement does NOT warrant migrating hash-based agents", () => {
    const v = grade(load("cirg-statement-1.json"));
    expect(v).toHaveLength(1);
    expect(v[0].practical).toBe(false);
    expect(v[0].simulated).toBe(false);
    expect(migrationWarranted(v, "wots-xmss-keccak")).toBe(false);
  });

  it("a simulated corroborated downgrade of the current scheme warrants migration", () => {
    const v = grade(load("simulated-downgrade.json"));
    expect(v).toHaveLength(2);
    expect(v.every((e) => e.simulated === true)).toBe(true);
    expect(migrationWarranted(v, "wots-xmss-keccak")).toBe(true);
  });

  it("ranks stronger provenance first and drops invalid items", () => {
    const graded = grade([
      { id: "a", source: "x", provenance: "social", scheme: "wots-xmss-keccak", direction: "lowers", practical: true },
      { id: "b", source: "y", provenance: "lean-checked", scheme: "wots-xmss-keccak", direction: "lowers", practical: true },
      { id: "c", source: "z", provenance: "bogus", scheme: "wots-xmss-keccak", direction: "lowers", practical: true },
    ]);
    expect(graded.map((e) => e.id)).toEqual(["b", "a"]); // bogus dropped, lean-checked first
  });

  it("deduplicates by id keeping the strongest provenance", () => {
    const graded = grade([
      { id: "dup", source: "s", provenance: "preprint", scheme: "wots-xmss-keccak", direction: "lowers", practical: true },
      { id: "dup", source: "s", provenance: "cirg", scheme: "wots-xmss-keccak", direction: "lowers", practical: true },
    ]);
    expect(graded).toHaveLength(1);
    expect(graded[0].provenance).toBe("cirg");
  });
});
