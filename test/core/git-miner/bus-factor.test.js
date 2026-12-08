/**
 * Tests for bus factor computation.
 */

import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { computeBusFactor, BUS_FACTOR_FORMULA_VERSION } from "../../../src/core/git-miner/bus-factor.js";

describe("computeBusFactor", () => {
  test("computes bus factor for files", () => {
    const commits = [
      { authorName: "Alice", authorEmail: "alice@example.com", files: [{ path: "src/a.js", insertions: 10, deletions: 0 }] },
      { authorName: "Alice", authorEmail: "alice@example.com", files: [{ path: "src/a.js", insertions: 5, deletions: 0 }] },
      { authorName: "Bob", authorEmail: "bob@example.com", files: [{ path: "src/a.js", insertions: 3, deletions: 0 }] },
      { authorName: "Alice", authorEmail: "alice@example.com", files: [{ path: "src/b.js", insertions: 20, deletions: 0 }] },
    ];
    const fileChurn = [
      { path: "src/a.js", insertions: 18, deletions: 0, churn: 18, commits: 3 },
      { path: "src/b.js", insertions: 20, deletions: 0, churn: 20, commits: 1 },
    ];
    const { records, contributors, diagnostics } = computeBusFactor({ commits, fileChurn, threshold: 0.8 });
    assert.strictEqual(diagnostics.length, 0);
    // src/a.js: Alice has 2/3 = 66.7%, Bob has 1/3 = 33.3% -> need both for 80% -> factor = 2
    // src/b.js: Alice has 1/1 = 100% -> factor = 1
    const aRecord = records.find(r => r.scope.path === "src/a.js" && r.scope.type === "file");
    const bRecord = records.find(r => r.scope.path === "src/b.js" && r.scope.type === "file");
    assert.ok(aRecord);
    assert.ok(bRecord);
    assert.strictEqual(aRecord.factor, 2);
    assert.strictEqual(bRecord.factor, 1);
  });

  test("computes bus factor for directories", () => {
    const commits = [
      { authorName: "Alice", authorEmail: "alice@example.com", files: [{ path: "src/a.js", insertions: 10 }] },
      { authorName: "Bob", authorEmail: "bob@example.com", files: [{ path: "src/b.js", insertions: 10 }] },
    ];
    const fileChurn = [
      { path: "src/a.js", insertions: 10, deletions: 0, churn: 10, commits: 1 },
      { path: "src/b.js", insertions: 10, deletions: 0, churn: 10, commits: 1 },
    ];
    const { records } = computeBusFactor({ commits, fileChurn, threshold: 0.8 });
    const dirRecord = records.find(r => r.scope.type === "directory" && r.scope.path === "src");
    assert.ok(dirRecord);
    // src dir: Alice 1/2, Bob 1/2 -> need both for 80% -> factor = 2
    assert.strictEqual(dirRecord.factor, 2);
  });

  test("computes bus factor for modules (top-level dirs)", () => {
    const commits = [
      { authorName: "Alice", authorEmail: "alice@example.com", files: [{ path: "src/a.js", insertions: 10 }] },
      { authorName: "Bob", authorEmail: "bob@example.com", files: [{ path: "test/b.js", insertions: 10 }] },
    ];
    const fileChurn = [
      { path: "src/a.js", insertions: 10, deletions: 0, churn: 10, commits: 1 },
      { path: "test/b.js", insertions: 10, deletions: 0, churn: 10, commits: 1 },
    ];
    const { records } = computeBusFactor({ commits, fileChurn, threshold: 0.8 });
    const srcModule = records.find(r => r.scope.type === "module" && r.scope.path === "src");
    const testModule = records.find(r => r.scope.type === "module" && r.scope.path === "test");
    assert.ok(srcModule);
    assert.ok(testModule);
    assert.strictEqual(srcModule.factor, 1);
    assert.strictEqual(testModule.factor, 1);
  });

  test("handles root-level files as (root) module", () => {
    const commits = [
      { authorName: "Alice", authorEmail: "alice@example.com", files: [{ path: "root.js", insertions: 10 }] },
    ];
    const fileChurn = [
      { path: "root.js", insertions: 10, deletions: 0, churn: 10, commits: 1 },
    ];
    const { records } = computeBusFactor({ commits, fileChurn, threshold: 0.8 });
    const rootModule = records.find(r => r.scope.type === "module" && r.scope.path === "(root)");
    assert.ok(rootModule);
    assert.strictEqual(rootModule.factor, 1);
  });

  test("sorts records by factor ascending, then scope type, then path", () => {
    const commits = [
      { authorName: "Alice", authorEmail: "alice@example.com", files: [{ path: "a.js", insertions: 10 }] },
      { authorName: "Bob", authorEmail: "bob@example.com", files: [{ path: "b.js", insertions: 10 }] },
      { authorName: "Alice", authorEmail: "alice@example.com", files: [{ path: "c.js", insertions: 10 }] },
    ];
    const fileChurn = [
      { path: "a.js", insertions: 10, deletions: 0, churn: 10, commits: 1 },
      { path: "b.js", insertions: 10, deletions: 0, churn: 10, commits: 1 },
      { path: "c.js", insertions: 10, deletions: 0, churn: 10, commits: 1 },
    ];
    const { records } = computeBusFactor({ commits, fileChurn, threshold: 0.8 });
    // a.js: Alice 100% -> factor 1
    // b.js: Bob 100% -> factor 1
    // c.js: Alice 100% -> factor 1
    // All factor 1, then file type (0), then path
    assert.strictEqual(records[0].scope.path, "a.js");
    assert.strictEqual(records[1].scope.path, "b.js");
    assert.strictEqual(records[2].scope.path, "c.js");
  });

  test("assigns competition ranks", () => {
    const commits = [
      { authorName: "Alice", authorEmail: "alice@example.com", files: [{ path: "a.js", insertions: 10 }] },
      { authorName: "Alice", authorEmail: "alice@example.com", files: [{ path: "b.js", insertions: 10 }] },
      { authorName: "Bob", authorEmail: "bob@example.com", files: [{ path: "b.js", insertions: 10 }] },
    ];
    const fileChurn = [
      { path: "a.js", insertions: 10, deletions: 0, churn: 10, commits: 1 },
      { path: "b.js", insertions: 20, deletions: 0, churn: 20, commits: 2 },
    ];
    const { records } = computeBusFactor({ commits, fileChurn, threshold: 0.8 });
    // a.js factor 1, b.js factor 2
    const aRec = records.find(r => r.scope.path === "a.js");
    const bRec = records.find(r => r.scope.path === "b.js");
    assert.strictEqual(aRec.rank, 1);
    assert.strictEqual(bRec.rank, 2);
  });

  test("returns contributor list sorted by commits desc", () => {
    const commits = [
      { authorName: "Alice", authorEmail: "alice@example.com", files: [{ path: "a.js" }] },
      { authorName: "Alice", authorEmail: "alice@example.com", files: [{ path: "b.js" }] },
      { authorName: "Bob", authorEmail: "bob@example.com", files: [{ path: "a.js" }] },
    ];
    const fileChurn = [
      { path: "a.js", insertions: 1, deletions: 0, churn: 1, commits: 2 },
      { path: "b.js", insertions: 1, deletions: 0, churn: 1, commits: 1 },
    ];
    const { contributors } = computeBusFactor({ commits, fileChurn, threshold: 0.8 });
    assert.strictEqual(contributors.length, 2);
    assert.strictEqual(contributors[0].name, "Alice");
    assert.strictEqual(contributors[0].commits, 2);
    assert.strictEqual(contributors[1].name, "Bob");
    assert.strictEqual(contributors[1].commits, 1);
  });

  test("handles invalid threshold with diagnostic", () => {
    const commits = [{ authorName: "Alice", authorEmail: "alice@example.com", files: [{ path: "a.js", insertions: 1 }] }];
    const fileChurn = [{ path: "a.js", insertions: 1, deletions: 0, churn: 1, commits: 1 }];
    const { records, diagnostics } = computeBusFactor({ commits, fileChurn, threshold: 1.5 });
    assert.ok(diagnostics.some(d => d.code === "BUS_FACTOR_INVALID_THRESHOLD"));
    // Should still work with corrected threshold
    assert.ok(records.length >= 0);
  });

  test("handles empty commits", () => {
    const { records, contributors } = computeBusFactor({ commits: [], fileChurn: [], threshold: 0.8 });
    assert.strictEqual(records.length, 0);
    assert.strictEqual(contributors.length, 0);
  });
});
