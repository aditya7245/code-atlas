/**
 * Tests for temporal coupling analysis.
 */

import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { computeTemporalCoupling, canonicalizePair } from "../../../src/core/git-miner/coupling.js";

describe("computeTemporalCoupling", () => {
  test("computes coupling pairs from co-changes", () => {
    const commits = [
      {
        hash: "c1",
        authorTimestamp: 1000,
        files: [{ path: "a.js" }, { path: "b.js" }],
      },
      {
        hash: "c2",
        authorTimestamp: 2000,
        files: [{ path: "a.js" }, { path: "b.js" }],
      },
      {
        hash: "c3",
        authorTimestamp: 3000,
        files: [{ path: "a.js" }, { path: "c.js" }],
      },
    ];
    const { pairs, diagnostics } = computeTemporalCoupling({ commits, minSupport: 2, minConfidence: 0.3 });
    assert.strictEqual(diagnostics.length, 0);
    assert.strictEqual(pairs.length, 1);
    assert.strictEqual(pairs[0].a, "a.js");
    assert.strictEqual(pairs[0].b, "b.js");
    assert.strictEqual(pairs[0].support, 2);
    // a.js changes 3 times, b.js changes 2 times -> confidence = 2/3
    assert.ok(Math.abs(pairs[0].confidence - 2/3) < 0.001);
    assert.strictEqual(pairs[0].lastCoChange, "c2");
    assert.strictEqual(pairs[0].rank, 1);
  });

  test("filters by minSupport", () => {
    const commits = [
      {
        hash: "c1",
        files: [{ path: "a.js" }, { path: "b.js" }],
      },
      {
        hash: "c2",
        files: [{ path: "a.js" }, { path: "c.js" }],
      },
    ];
    // minSupport = 2, but each pair only co-changes once
    const { pairs } = computeTemporalCoupling({ commits, minSupport: 2, minConfidence: 0.1 });
    assert.strictEqual(pairs.length, 0);
  });

  test("filters by minConfidence", () => {
    const commits = [
      {
        hash: "c1",
        files: [{ path: "a.js" }, { path: "b.js" }],
      },
      {
        hash: "c2",
        files: [{ path: "a.js" }, { path: "c.js" }],
      },
      {
        hash: "c3",
        files: [{ path: "a.js" }, { path: "d.js" }],
      },
    ];
    // a.js changes 3 times, each pair co-changes once -> confidence = 1/3 ≈ 0.33
    const { pairs } = computeTemporalCoupling({ commits, minSupport: 1, minConfidence: 0.5 });
    assert.strictEqual(pairs.length, 0);
  });

  test("handles commits with single file (no pairs)", () => {
    const commits = [
      { hash: "c1", files: [{ path: "a.js" }] },
      { hash: "c2", files: [{ path: "b.js" }] },
    ];
    const { pairs } = computeTemporalCoupling({ commits });
    assert.strictEqual(pairs.length, 0);
  });

  test("handles empty commits", () => {
    const { pairs } = computeTemporalCoupling({ commits: [] });
    assert.strictEqual(pairs.length, 0);
  });

  test("sorts by support descending, then confidence, then lexicographically", () => {
    const commits = [
      { hash: "c1", files: [{ path: "a.js" }, { path: "b.js" }] }, // a-b: support=1
      { hash: "c2", files: [{ path: "c.js" }, { path: "d.js" }] }, // c-d: support=1
      { hash: "c3", files: [{ path: "c.js" }, { path: "d.js" }] }, // c-d: support=2
    ];
    const { pairs } = computeTemporalCoupling({ commits, minSupport: 1, minConfidence: 0.1 });
    assert.strictEqual(pairs.length, 2);
    assert.strictEqual(pairs[0].a, "c.js");
    assert.strictEqual(pairs[0].b, "d.js");
    assert.strictEqual(pairs[0].support, 2);
    assert.strictEqual(pairs[1].a, "a.js");
    assert.strictEqual(pairs[1].b, "b.js");
    assert.strictEqual(pairs[1].support, 1);
  });

  test("canonicalizes pairs (lexicographically smaller first)", () => {
    const commits = [
      { hash: "c1", files: [{ path: "z.js" }, { path: "a.js" }] },
    ];
    const { pairs } = computeTemporalCoupling({ commits, minSupport: 1, minConfidence: 0.1 });
    assert.strictEqual(pairs[0].a, "a.js");
    assert.strictEqual(pairs[0].b, "z.js");
  });

  test("handles invalid minSupport with diagnostic", () => {
    const commits = [{ hash: "c1", files: [{ path: "a.js" }, { path: "b.js" }] }];
    const { pairs, diagnostics } = computeTemporalCoupling({ commits, minSupport: 0 });
    assert.ok(diagnostics.some(d => d.code === "COUPLING_INVALID_MIN_SUPPORT"));
    assert.strictEqual(pairs.length, 1); // Should still work with corrected minSupport=1
  });

  test("handles invalid minConfidence with diagnostic", () => {
    const commits = [{ hash: "c1", files: [{ path: "a.js" }, { path: "b.js" }] }];
    const { pairs, diagnostics } = computeTemporalCoupling({ commits, minSupport: 1, minConfidence: 1.5 });
    assert.ok(diagnostics.some(d => d.code === "COUPLING_INVALID_MIN_CONFIDENCE"));
    assert.strictEqual(pairs.length, 1); // Should still work with corrected minConfidence=0.3
  });

  test("commits with duplicate files in same commit counted once", () => {
    const commits = [
      { hash: "c1", files: [{ path: "a.js" }, { path: "a.js" }, { path: "b.js" }] },
    ];
    const { pairs } = computeTemporalCoupling({ commits, minSupport: 1, minConfidence: 0.1 });
    assert.strictEqual(pairs.length, 1);
    assert.strictEqual(pairs[0].support, 1);
  });
});

describe("canonicalizePair", () => {
  test("orders pair lexicographically", () => {
    assert.deepStrictEqual(canonicalizePair("b", "a"), ["a", "b"]);
    assert.deepStrictEqual(canonicalizePair("a", "b"), ["a", "b"]);
    assert.deepStrictEqual(canonicalizePair("src/a.js", "src/b.js"), ["src/a.js", "src/b.js"]);
  });
});