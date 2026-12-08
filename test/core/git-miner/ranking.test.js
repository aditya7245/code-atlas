/**
 * Tests for ranking utilities.
 */

import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { rankWithTies, canonicalizePair, sortCommits, sortPaths, sortContributors } from "../../../src/core/git-miner/ranking.js";

describe("rankWithTies", () => {
  test("assigns competition ranks", () => {
    const items = [
      { id: "a", score: 100 },
      { id: "b", score: 90 },
      { id: "c", score: 90 },
      { id: "d", score: 80 },
    ];
    const ranked = rankWithTies(items, x => x.score);
    assert.strictEqual(ranked[0].rank, 1);
    assert.strictEqual(ranked[1].rank, 2);
    assert.strictEqual(ranked[2].rank, 2);
    assert.strictEqual(ranked[3].rank, 4);
  });

  test("handles empty array", () => {
    assert.deepStrictEqual(rankWithTies([], x => x.score), []);
  });

  test("handles single item", () => {
    const ranked = rankWithTies([{ id: "a", score: 10 }], x => x.score);
    assert.strictEqual(ranked[0].rank, 1);
  });

  test("handles all same values", () => {
    const items = [
      { id: "a", score: 10 },
      { id: "b", score: 10 },
    ];
    const ranked = rankWithTies(items, x => x.score);
    assert.strictEqual(ranked[0].rank, 1);
    assert.strictEqual(ranked[1].rank, 1);
  });

  test("does not mutate input", () => {
    const items = [{ id: "a", score: 10 }];
    rankWithTies(items, x => x.score);
    assert.ok(!items[0].hasOwnProperty("rank"));
  });
});

describe("canonicalizePair", () => {
  test("orders pair lexicographically", () => {
    assert.deepStrictEqual(canonicalizePair("b", "a"), ["a", "b"]);
    assert.deepStrictEqual(canonicalizePair("a", "b"), ["a", "b"]);
    assert.deepStrictEqual(canonicalizePair("src/z.js", "src/a.js"), ["src/a.js", "src/z.js"]);
  });
});

describe("sortCommits", () => {
  test("sorts by authorTimestamp then hash", () => {
    const commits = [
      { hash: "ccc", authorTimestamp: 200 },
      { hash: "aaa", authorTimestamp: 100 },
      { hash: "bbb", authorTimestamp: 100 },
    ];
    const sorted = sortCommits(commits);
    assert.strictEqual(sorted[0].hash, "aaa");
    assert.strictEqual(sorted[1].hash, "bbb");
    assert.strictEqual(sorted[2].hash, "ccc");
  });

  test("handles empty array", () => {
    assert.deepStrictEqual(sortCommits([]), []);
  });

  test("does not mutate input", () => {
    const commits = [{ hash: "b", authorTimestamp: 200 }, { hash: "a", authorTimestamp: 100 }];
    sortCommits(commits);
    assert.strictEqual(commits[0].hash, "b");
  });
});

describe("sortPaths", () => {
  test("sorts paths lexicographically", () => {
    const paths = ["z.js", "a.js", "src/b.js"];
    const sorted = sortPaths(paths);
    assert.deepStrictEqual(sorted, ["a.js", "src/b.js", "z.js"]);
  });

  test("does not mutate input", () => {
    const paths = ["b", "a"];
    sortPaths(paths);
    assert.deepStrictEqual(paths, ["b", "a"]);
  });
});

describe("sortContributors", () => {
  test("sorts by commits desc, then name, then email", () => {
    const contributors = [
      { name: "Bob", email: "b@b.com", commits: 1 },
      { name: "Alice", email: "a@a.com", commits: 2 },
      { name: "Alice", email: "a2@a.com", commits: 2 },
    ];
    const sorted = sortContributors(contributors);
    assert.strictEqual(sorted[0].name, "Alice");
    assert.strictEqual(sorted[0].email, "a@a.com");
    assert.strictEqual(sorted[1].name, "Alice");
    assert.strictEqual(sorted[1].email, "a2@a.com");
    assert.strictEqual(sorted[2].name, "Bob");
  });

  test("does not mutate input", () => {
    const contributors = [{ name: "Bob", email: "b@b.com", commits: 1 }, { name: "Alice", email: "a@a.com", commits: 2 }];
    sortContributors(contributors);
    assert.strictEqual(contributors[0].name, "Bob");
  });
});