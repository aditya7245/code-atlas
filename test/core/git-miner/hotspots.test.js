/**
 * Tests for hotspot scoring and ranking.
 */

import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { computeHotspots, rankWithTies, HOTSPOT_FORMULA_VERSION } from "../../../src/core/git-miner/hotspots.js";

describe("computeHotspots", () => {
  test("computes hotspots for files with churn and bug fixes", () => {
    const commits = [
      {
        authorTimestamp: 1000000,
        isBugFix: true,
        files: [{ path: "src/a.js", insertions: 10, deletions: 5 }],
      },
      {
        authorTimestamp: 2000000,
        isBugFix: false,
        files: [{ path: "src/a.js", insertions: 5, deletions: 3 }],
      },
      {
        authorTimestamp: 3000000,
        isBugFix: true,
        files: [{ path: "src/b.js", insertions: 20, deletions: 0 }],
      },
    ];
    const fileChurn = [
      { path: "src/a.js", insertions: 15, deletions: 8, churn: 23, commits: 2 },
      { path: "src/b.js", insertions: 20, deletions: 0, churn: 20, commits: 1 },
    ];
    const directoryChurn = [
      { path: "src", insertions: 35, deletions: 8, churn: 43, commits: 3, fileCount: 2 },
    ];
    const window = { since: 0, until: 4000000 };

    const hotspots = computeHotspots({ commits, fileChurn, directoryChurn, window });
    assert.ok(hotspots.length >= 2);
    // Both file and directory hotspots should be present
    const fileHotspots = hotspots.filter(h => !h.path.includes("/") || h.path === "src");
    assert.ok(fileHotspots.length > 0);
    // All hotspots should have required fields
    for (const h of hotspots) {
      assert.ok(typeof h.path === "string");
      assert.ok(typeof h.score === "number");
      assert.ok(typeof h.rank === "number");
      assert.ok(typeof h.confidence === "string");
      assert.ok(h.formulaVersion === HOTSPOT_FORMULA_VERSION);
    }
  });

  test("returns empty array for no churn", () => {
    const hotspots = computeHotspots({
      commits: [],
      fileChurn: [],
      directoryChurn: [],
      window: { since: 0, until: 1000000 },
    });
    assert.strictEqual(hotspots.length, 0);
  });

  test("sorts by score descending, then commits, then churn, then path", () => {
    // Use same timestamp to make recency equal, same churn, same commits -> tie on score
    const commits = [
      { authorTimestamp: 1000000, isBugFix: false, files: [{ path: "a.js", insertions: 10, deletions: 0 }] },
      { authorTimestamp: 1000000, isBugFix: false, files: [{ path: "b.js", insertions: 10, deletions: 0 }] },
    ];
    const fileChurn = [
      { path: "a.js", insertions: 10, deletions: 0, churn: 10, commits: 1 },
      { path: "b.js", insertions: 10, deletions: 0, churn: 10, commits: 1 },
    ];
    const hotspots = computeHotspots({
      commits,
      fileChurn,
      directoryChurn: [],
      window: { since: 0, until: 3000000 },
    });
    // Same score, same commits, same churn -> sorted by path
    assert.strictEqual(hotspots[0].path, "a.js");
    assert.strictEqual(hotspots[1].path, "b.js");
  });

  test("assigns competition ranks", () => {
    // Use same timestamp for b.js and c.js to get same score
    const commits = [
      { authorTimestamp: 1000000, isBugFix: false, files: [{ path: "a.js", insertions: 20, deletions: 0 }] },
      { authorTimestamp: 2000000, isBugFix: false, files: [{ path: "b.js", insertions: 10, deletions: 0 }] },
      { authorTimestamp: 2000000, isBugFix: false, files: [{ path: "c.js", insertions: 10, deletions: 0 }] },
    ];
    const fileChurn = [
      { path: "a.js", insertions: 20, deletions: 0, churn: 20, commits: 1 },
      { path: "b.js", insertions: 10, deletions: 0, churn: 10, commits: 1 },
      { path: "c.js", insertions: 10, deletions: 0, churn: 10, commits: 1 },
    ];
    const hotspots = computeHotspots({
      commits,
      fileChurn,
      directoryChurn: [],
      window: { since: 0, until: 4000000 },
    });
    // a.js should be rank 1, b.js and c.js tied at rank 2
    const a = hotspots.find(h => h.path === "a.js");
    const b = hotspots.find(h => h.path === "b.js");
    const c = hotspots.find(h => h.path === "c.js");
    assert.strictEqual(a.rank, 1);
    assert.strictEqual(b.rank, 2);
    assert.strictEqual(c.rank, 2);
  });

  test("confidence labels based on commit count", () => {
    const commits = [];
    for (let i = 0; i < 25; i++) {
      commits.push({
        authorTimestamp: 1000000 + i * 1000,
        isBugFix: false,
        files: [{ path: "high.js", insertions: 1, deletions: 0 }],
      });
    }
    for (let i = 0; i < 10; i++) {
      commits.push({
        authorTimestamp: 1000000 + i * 1000,
        isBugFix: false,
        files: [{ path: "medium.js", insertions: 1, deletions: 0 }],
      });
    }
    for (let i = 0; i < 3; i++) {
      commits.push({
        authorTimestamp: 1000000 + i * 1000,
        isBugFix: false,
        files: [{ path: "low.js", insertions: 1, deletions: 0 }],
      });
    }
    const fileChurn = [
      { path: "high.js", insertions: 25, deletions: 0, churn: 25, commits: 25 },
      { path: "medium.js", insertions: 10, deletions: 0, churn: 10, commits: 10 },
      { path: "low.js", insertions: 3, deletions: 0, churn: 3, commits: 3 },
    ];
    const hotspots = computeHotspots({
      commits,
      fileChurn,
      directoryChurn: [],
      window: { since: 0, until: 2000000 },
    });
    const high = hotspots.find(h => h.path === "high.js");
    const medium = hotspots.find(h => h.path === "medium.js");
    const low = hotspots.find(h => h.path === "low.js");
    assert.strictEqual(high.confidence, "high");
    assert.strictEqual(medium.confidence, "medium");
    assert.strictEqual(low.confidence, "low");
  });
});

describe("rankWithTies", () => {
  test("assigns competition ranks", () => {
    const items = [
      { id: "a", value: 100 },
      { id: "b", value: 90 },
      { id: "c", value: 90 },
      { id: "d", value: 80 },
    ];
    const ranked = rankWithTies(items, x => x.value);
    assert.strictEqual(ranked[0].rank, 1); // a: 100
    assert.strictEqual(ranked[1].rank, 2); // b: 90
    assert.strictEqual(ranked[2].rank, 2); // c: 90 (tie)
    assert.strictEqual(ranked[3].rank, 4); // d: 80 (skips 3)
  });

  test("handles empty array", () => {
    assert.deepStrictEqual(rankWithTies([], x => x.value), []);
  });

  test("handles single item", () => {
    const ranked = rankWithTies([{ id: "a", value: 10 }], x => x.value);
    assert.strictEqual(ranked[0].rank, 1);
  });

  test("handles all same values", () => {
    const items = [
      { id: "a", value: 10 },
      { id: "b", value: 10 },
      { id: "c", value: 10 },
    ];
    const ranked = rankWithTies(items, x => x.value);
    assert.strictEqual(ranked[0].rank, 1);
    assert.strictEqual(ranked[1].rank, 1);
    assert.strictEqual(ranked[2].rank, 1);
  });
});