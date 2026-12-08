/**
 * Tests for bug-fix keyword scoring.
 */

import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { scoreBugFix, BUG_FIX_KEYWORDS } from "../../../src/core/git-miner/bug-fix.js";

describe("scoreBugFix", () => {
  test("matches 'fix' as whole word", () => {
    assert.ok(scoreBugFix("fix: resolve issue"));
    assert.ok(scoreBugFix("Fix the bug"));
    assert.ok(scoreBugFix("FIX: critical"));
  });

  test("matches 'fixes' and 'fixed'", () => {
    assert.ok(scoreBugFix("fixes #123"));
    assert.ok(scoreBugFix("fixed the crash"));
  });

  test("matches 'bug' and 'bugs'", () => {
    assert.ok(scoreBugFix("bug in login"));
    assert.ok(scoreBugFix("fix bugs"));
  });

  test("matches 'defect' and 'patch'", () => {
    assert.ok(scoreBugFix("defect in parser"));
    assert.ok(scoreBugFix("patch for memory leak"));
  });

  test("matches 'hotfix'", () => {
    assert.ok(scoreBugFix("hotfix for production"));
  });

  test("matches 'resolve' and 'resolves'", () => {
    assert.ok(scoreBugFix("resolve conflict"));
    assert.ok(scoreBugFix("resolves #456"));
  });

  test("does not match partial words", () => {
    assert.ok(!scoreBugFix("prefix fixme suffix")); // "fix" not a whole word
    assert.ok(!scoreBugFix("fixing is hard")); // "fixing" not "fix"
    assert.ok(!scoreBugFix("buggy code")); // "buggy" not "bug"
    assert.ok(!scoreBugFix("defective")); // "defective" not "defect"
  });

  test("matches multi-word keywords", () => {
    assert.ok(scoreBugFix("off-by-one error"));
    assert.ok(scoreBugFix("off by one"));
    assert.ok(scoreBugFix("null pointer exception"));
    assert.ok(scoreBugFix("segfault in module"));
  });

  test("case insensitive", () => {
    assert.ok(scoreBugFix("FIX BUG"));
    assert.ok(scoreBugFix("Fix Bug"));
    assert.ok(scoreBugFix("fix bug"));
  });

  test("handles empty or null subject", () => {
    assert.ok(!scoreBugFix(""));
    assert.ok(!scoreBugFix(null));
    assert.ok(!scoreBugFix(undefined));
  });

  test("custom keywords override defaults", () => {
    const custom = ["custom-fix"];
    assert.ok(scoreBugFix("custom-fix applied", custom));
    assert.ok(!scoreBugFix("fix applied", custom));
  });

  test("handles special regex characters in keywords", () => {
    const custom = ["fix(v1)"];
    assert.ok(scoreBugFix("fix(v1) released", custom));
    assert.ok(!scoreBugFix("fix v1 released", custom));
  });

  test("BUG_FIX_KEYWORDS is non-empty and frozen", () => {
    assert.ok(Array.isArray(BUG_FIX_KEYWORDS));
    assert.ok(BUG_FIX_KEYWORDS.length > 0);
    assert.ok(Object.isFrozen(BUG_FIX_KEYWORDS));
  });
});
