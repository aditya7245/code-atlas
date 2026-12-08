/**
 * Integration tests for the git history mining pipeline.
 */

import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { mineHistory, GIT_ERROR_CODES, GitError } from "../../../src/core/git-miner/index.js";
import { createMemoryFs } from "../../core/scanner/memory-fs.js";

// We can't easily test the full miner without a real git repo,
// but we can test the error handling and the empty history model.

describe("mineHistory error handling", () => {
  test("throws GitError for empty root", async () => {
    try {
      await mineHistory({ root: "" });
      assert.fail("should have thrown");
    } catch (error) {
      assert.ok(error instanceof GitError);
      assert.strictEqual(error.code, GIT_ERROR_CODES.INVALID_REPOSITORY);
    }
  });

  test("throws GitError for non-git directory", async () => {
    const fs = createMemoryFs({
      "/tmp/not-a-repo/file.txt": "content",
    });
    try {
      await mineHistory({ root: "/tmp/not-a-repo", fs });
      assert.fail("should have thrown");
    } catch (error) {
      assert.ok(error instanceof GitError);
      assert.strictEqual(error.code, GIT_ERROR_CODES.INVALID_REPOSITORY);
    }
  });

  test("throws GitError for non-existent directory", async () => {
    try {
      await mineHistory({ root: "/definitely/does/not/exist" });
      assert.fail("should have thrown");
    } catch (error) {
      assert.ok(error instanceof GitError);
      assert.strictEqual(error.code, GIT_ERROR_CODES.INVALID_REPOSITORY);
    }
  });
});

describe("GitError", () => {
  test("has correct properties", () => {
    const error = new GitError("TEST_CODE", "test message");
    assert.strictEqual(error.name, "GitError");
    assert.strictEqual(error.code, "TEST_CODE");
    assert.strictEqual(error.message, "test message");
  });
});

describe("GIT_ERROR_CODES", () => {
  test("contains expected codes", () => {
    assert.ok(GIT_ERROR_CODES.GIT_NOT_AVAILABLE);
    assert.ok(GIT_ERROR_CODES.GIT_COMMAND_FAILED);
    assert.ok(GIT_ERROR_CODES.INVALID_REPOSITORY);
    assert.ok(GIT_ERROR_CODES.EMPTY_HISTORY);
    assert.ok(GIT_ERROR_CODES.INVALID_CONFIGURATION);
  });
});