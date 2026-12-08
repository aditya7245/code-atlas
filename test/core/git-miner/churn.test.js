/**
 * Tests for churn computation.
 */

import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { computeChurn, aggregateChurnByDirectory } from "../../../src/core/git-miner/churn.js";

describe("computeChurn", () => {
  test("computes churn from commits", () => {
    const commits = [
      {
        files: [
          { path: "src/a.js", insertions: 10, deletions: 5 },
          { path: "src/b.js", insertions: 3, deletions: 0 },
        ],
      },
      {
        files: [
          { path: "src/a.js", insertions: 2, deletions: 1 },
          { path: "src/c.js", insertions: 7, deletions: 2 },
        ],
      },
    ];
    const { fileChurn, diagnostics } = computeChurn(commits);
    assert.strictEqual(diagnostics.length, 0);
    assert.strictEqual(fileChurn.length, 3);
    // Sorted by churn descending
    assert.strictEqual(fileChurn[0].path, "src/a.js");
    assert.strictEqual(fileChurn[0].insertions, 12);
    assert.strictEqual(fileChurn[0].deletions, 6);
    assert.strictEqual(fileChurn[0].churn, 18);
    assert.strictEqual(fileChurn[0].commits, 2);
    assert.strictEqual(fileChurn[1].path, "src/c.js");
    assert.strictEqual(fileChurn[1].churn, 9);
    assert.strictEqual(fileChurn[2].path, "src/b.js");
    assert.strictEqual(fileChurn[2].churn, 3);
  });

  test("handles empty commits", () => {
    const { fileChurn, diagnostics } = computeChurn([]);
    assert.strictEqual(fileChurn.length, 0);
    assert.strictEqual(diagnostics.length, 0);
  });

  test("handles commits with no files", () => {
    const commits = [{ files: [] }];
    const { fileChurn } = computeChurn(commits);
    assert.strictEqual(fileChurn.length, 0);
  });

  test("ignores files with empty path", () => {
    const commits = [{ files: [{ path: "", insertions: 1, deletions: 0 }] }];
    const { fileChurn } = computeChurn(commits);
    assert.strictEqual(fileChurn.length, 0);
  });

  test("tie-breaks by commits then path", () => {
    const commits = [
      { files: [{ path: "b.js", insertions: 5, deletions: 0 }] },
      { files: [{ path: "a.js", insertions: 5, deletions: 0 }] },
    ];
    const { fileChurn } = computeChurn(commits);
    assert.strictEqual(fileChurn[0].path, "a.js");
    assert.strictEqual(fileChurn[1].path, "b.js");
  });
});

describe("aggregateChurnByDirectory", () => {
  test("aggregates file churn by directory", () => {
    const fileChurn = [
      { path: "src/a.js", insertions: 10, deletions: 5, churn: 15, commits: 2 },
      { path: "src/b.js", insertions: 3, deletions: 0, churn: 3, commits: 1 },
      { path: "test/a.test.js", insertions: 7, deletions: 2, churn: 9, commits: 1 },
      { path: "root.js", insertions: 1, deletions: 0, churn: 1, commits: 1 },
    ];
    const dirChurn = aggregateChurnByDirectory(fileChurn);
    assert.strictEqual(dirChurn.length, 3);
    // Sorted by churn descending
    assert.strictEqual(dirChurn[0].path, "src");
    assert.strictEqual(dirChurn[0].insertions, 13);
    assert.strictEqual(dirChurn[0].deletions, 5);
    assert.strictEqual(dirChurn[0].churn, 18);
    assert.strictEqual(dirChurn[0].commits, 3);
    assert.strictEqual(dirChurn[0].fileCount, 2);
    assert.strictEqual(dirChurn[1].path, "test");
    assert.strictEqual(dirChurn[1].churn, 9);
    assert.strictEqual(dirChurn[2].path, "(root)");
    assert.strictEqual(dirChurn[2].churn, 1);
  });

  test("handles empty file churn", () => {
    const dirChurn = aggregateChurnByDirectory([]);
    assert.strictEqual(dirChurn.length, 0);
  });
});
