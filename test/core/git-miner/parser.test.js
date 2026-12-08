/**
 * Tests for git log and numstat parsing.
 */

import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { parseGitLog, parseNumStat } from "../../../src/core/git-miner/parser.js";

// Helper to create valid 40-char hex hashes
const h = (n) => n.toString(16).padStart(40, "0");

// Helper to create a commit block matching git log --numstat -z format
// Format: hash\0author\0email\0authorTs\0committerTs\0subject\0[numstat lines with \n]\n\0\0
function commitBlock(hash, author, email, authorTs, committerTs, subject, ...numstatLines) {
  const numstat = numstatLines.length > 0 ? "\n" + numstatLines.join("\n") + "\n" : "\n";
  return `${hash}\x00${author}\x00${email}\x00${authorTs}\x00${committerTs}\x00${subject}\x00${numstat}\x00\x00`;
}

describe("parseGitLog", () => {
  test("parses a simple commit with numstat", () => {
    const output = commitBlock(
      h(1), "Author Name", "author@example.com", "1000000", "1000000", "Fix bug",
      "1\t0\tsrc/main.js"
    );
    const { commits, diagnostics } = parseGitLog(output);
    assert.strictEqual(commits.length, 1);
    assert.strictEqual(commits[0].hash, h(1));
    assert.strictEqual(commits[0].authorName, "Author Name");
    assert.strictEqual(commits[0].authorEmail, "author@example.com");
    assert.strictEqual(commits[0].authorTimestamp, 1000000);
    assert.strictEqual(commits[0].committerTimestamp, 1000000);
    assert.strictEqual(commits[0].subject, "Fix bug");
    assert.strictEqual(commits[0].files.length, 1);
    assert.strictEqual(commits[0].files[0].path, "src/main.js");
    assert.strictEqual(commits[0].files[0].insertions, 1);
    assert.strictEqual(commits[0].files[0].deletions, 0);
    assert.strictEqual(commits[0].files[0].status, "added");
    assert.strictEqual(diagnostics.length, 0);
  });

  test("parses multiple commits", () => {
    const output = commitBlock(h(1), "A", "a@a.com", "100", "100", "First", "1\t0\ta.js") +
      commitBlock(h(2), "B", "b@b.com", "200", "200", "Second", "0\t1\tb.js");
    const { commits } = parseGitLog(output);
    assert.strictEqual(commits.length, 2);
    // Should be sorted by timestamp
    assert.strictEqual(commits[0].hash, h(1));
    assert.strictEqual(commits[1].hash, h(2));
  });

  test("handles binary files (numstat shows -)", () => {
    const output = commitBlock(h(1), "A", "a@a.com", "100", "100", "Add image", "-\t-\timage.png");
    const { commits } = parseGitLog(output);
    assert.strictEqual(commits[0].files[0].insertions, 0);
    assert.strictEqual(commits[0].files[0].deletions, 0);
  });

  test("handles rename detection in numstat", () => {
    const output = commitBlock(h(1), "A", "a@a.com", "100", "100", "Rename", "5\t3\tnew/path.js");
    const { commits } = parseGitLog(output);
    assert.strictEqual(commits[0].files[0].path, "new/path.js");
    assert.strictEqual(commits[0].files[0].insertions, 5);
    assert.strictEqual(commits[0].files[0].deletions, 3);
    assert.strictEqual(commits[0].files[0].status, "modified");
  });

  test("normalizes backslash paths", () => {
    const output = commitBlock(h(1), "A", "a@a.com", "100", "100", "Windows", "1\t0\tsrc\\main.js");
    const { commits } = parseGitLog(output);
    assert.strictEqual(commits[0].files[0].path, "src/main.js");
  });

  test("skips malformed blocks and reports diagnostic", () => {
    const output = "incomplete\x00\x00";
    const { commits, diagnostics } = parseGitLog(output);
    assert.strictEqual(commits.length, 0);
    assert.ok(diagnostics.some(d => d.code === "GIT_LOG_MALFORMED_BLOCK"));
  });

  test("skips invalid hash and reports diagnostic", () => {
    const output = "not-a-hash\x00A\x00a@a.com\x00100\x00100\x00Bad hash\x00\x00";
    const { commits, diagnostics } = parseGitLog(output);
    assert.strictEqual(commits.length, 0);
    assert.ok(diagnostics.some(d => d.code === "GIT_LOG_INVALID_HASH"));
  });

  test("skips invalid timestamp and reports diagnostic", () => {
    const output = commitBlock(h(1), "A", "a@a.com", "not-a-number", "100", "Bad time");
    const { commits, diagnostics } = parseGitLog(output);
    assert.strictEqual(commits.length, 0);
    assert.ok(diagnostics.some(d => d.code === "GIT_LOG_INVALID_TIMESTAMP"));
  });

  test("handles empty output", () => {
    const { commits, diagnostics } = parseGitLog("");
    assert.strictEqual(commits.length, 0);
    assert.strictEqual(diagnostics.length, 0);
  });

  test("sorts commits by timestamp then hash", () => {
    const output = commitBlock(h(3), "C", "c@c.com", "200", "200", "Later") +
      commitBlock(h(1), "A", "a@a.com", "100", "100", "First") +
      commitBlock(h(2), "B", "b@b.com", "100", "100", "Second");
    const { commits } = parseGitLog(output);
    assert.strictEqual(commits[0].hash, h(1));
    assert.strictEqual(commits[1].hash, h(2));
    assert.strictEqual(commits[2].hash, h(3));
  });
});

describe("parseNumStat", () => {
  test("parses basic numstat lines", () => {
    const output = "1\t0\tsrc/a.js\n0\t1\tsrc/b.js\n5\t3\tsrc/c.js";
    const result = parseNumStat(output);
    assert.strictEqual(result.length, 3);
    assert.strictEqual(result[0].insertions, 1);
    assert.strictEqual(result[0].deletions, 0);
    assert.strictEqual(result[0].path, "src/a.js");
    assert.strictEqual(result[1].insertions, 0);
    assert.strictEqual(result[1].deletions, 1);
    assert.strictEqual(result[2].insertions, 5);
    assert.strictEqual(result[2].deletions, 3);
  });

  test("handles binary files", () => {
    const output = "-\t-\timage.png";
    const result = parseNumStat(output);
    assert.strictEqual(result[0].insertions, 0);
    assert.strictEqual(result[0].deletions, 0);
  });

  test("normalizes paths", () => {
    const output = "1\t0\tsrc\\main.js";
    const result = parseNumStat(output);
    assert.strictEqual(result[0].path, "src/main.js");
  });

  test("handles empty output", () => {
    const result = parseNumStat("");
    assert.strictEqual(result.length, 0);
  });
});