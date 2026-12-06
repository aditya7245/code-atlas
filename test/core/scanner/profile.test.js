import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import {
  PROFILE_DIAGNOSTIC_CODES,
  PROFILE_SCHEMA_VERSION,
  countLines,
  profileRepositoryLines,
} from "../../../src/core/scanner/profile.js";
import { discoverRepository } from "../../../src/core/scanner/discovery.js";
import { buildFileTree } from "../../../src/core/scanner/tree.js";
import { REPOSITORY_ERROR_CODES, RepositoryError } from "../../../src/core/scanner/errors.js";
import { createMemoryFs, memoryError } from "./memory-fs.js";

const HASH = "a".repeat(40);

function repo({ files = {}, ...options } = {}) {
  return createMemoryFs({
    ...options,
    files: {
      ".git/HEAD": "ref: refs/heads/main\n",
      ".git/refs/heads/main": `${HASH}\n`,
      ...files,
    },
  });
}

function record(path, overrides = {}) {
  return {
    path,
    extension: "",
    language: "unknown",
    sizeBytes: 0,
    isBinary: false,
    isOversized: false,
    lines: null,
    complexity: null,
    contentHash: null,
    diagnostics: [],
    ...overrides,
  };
}

function childByPath(node, path) {
  if (node.path === path) return node;
  for (const child of node.children) {
    const found = childByPath(child, path);
    if (found !== null) return found;
  }
  return null;
}

async function expectRepositoryError(promise, code) {
  await assert.rejects(promise, (error) => {
    assert.ok(error instanceof RepositoryError);
    assert.equal(error.code, code);
    return true;
  });
}

function sha256(value) {
  return createHash("sha256").update(value).digest("hex");
}

test("countLines handles empty input, trailing newlines, and CRLF", () => {
  assert.deepEqual(countLines("", "javascript"), {
    total: 0,
    source: 0,
    blank: 0,
    comment: 0,
    unterminatedBlock: false,
  });
  assert.deepEqual(countLines("const x = 1;\n", "javascript"), {
    total: 1,
    source: 1,
    blank: 0,
    comment: 0,
    unterminatedBlock: false,
  });
  assert.deepEqual(countLines("const x = 1;", "javascript"), {
    total: 1,
    source: 1,
    blank: 0,
    comment: 0,
    unterminatedBlock: false,
  });
  assert.deepEqual(countLines("a\r\nb\r\n", "javascript"), {
    total: 2,
    source: 2,
    blank: 0,
    comment: 0,
    unterminatedBlock: false,
  });
  assert.deepEqual(countLines("\n\n", "javascript"), {
    total: 2,
    source: 0,
    blank: 2,
    comment: 0,
    unterminatedBlock: false,
  });
  assert.deepEqual(countLines("a\n\n// c\n", "javascript"), {
    total: 3,
    source: 1,
    blank: 1,
    comment: 1,
    unterminatedBlock: false,
  });
});

test("countLines recognizes language-specific line comments", () => {
  assert.deepEqual(countLines("// comment\n", "javascript"), {
    total: 1,
    source: 0,
    blank: 0,
    comment: 1,
    unterminatedBlock: false,
  });
  assert.deepEqual(countLines("# comment\n", "python"), {
    total: 1,
    source: 0,
    blank: 0,
    comment: 1,
    unterminatedBlock: false,
  });
  assert.deepEqual(countLines("-- comment\n", "sql"), {
    total: 1,
    source: 0,
    blank: 0,
    comment: 1,
    unterminatedBlock: false,
  });
  assert.deepEqual(countLines("; comment\n", "clojure"), {
    total: 1,
    source: 0,
    blank: 0,
    comment: 1,
    unterminatedBlock: false,
  });
  assert.equal(countLines("# not a comment\n", "javascript").source, 1);
  assert.equal(countLines("// not a comment\n", "python").source, 1);
});

test("countLines does not treat comment markers inside strings as comments", () => {
  assert.equal(
    countLines('const url = "http://example.com";\n', "javascript").source,
    1,
  );
  assert.equal(countLines("x = '# not comment'\n", "python").source, 1);
  assert.equal(countLines('"hello"\n', "javascript").source, 1);
  assert.equal(countLines("/* c */ \"hello\"\n", "javascript").source, 1);
});

test("countLines handles inline and multiline block comments", () => {
  assert.deepEqual(countLines("/* block */\n", "javascript"), {
    total: 1,
    source: 0,
    blank: 0,
    comment: 1,
    unterminatedBlock: false,
  });
  assert.equal(countLines("code(); /* block */\n", "javascript").source, 1);
  assert.deepEqual(countLines("/* start\nmiddle\nend */\n", "javascript"), {
    total: 3,
    source: 0,
    blank: 0,
    comment: 3,
    unterminatedBlock: false,
  });
  assert.deepEqual(countLines("/* start\ncode();\nend */\n", "javascript"), {
    total: 3,
    source: 0,
    blank: 0,
    comment: 3,
    unterminatedBlock: false,
  });
  assert.equal(countLines("/* start */ code();\n", "javascript").source, 1);
  assert.deepEqual(countLines("/*\n\n*/\n", "javascript"), {
    total: 3,
    source: 0,
    blank: 0,
    comment: 3,
    unterminatedBlock: false,
  });
});

test("countLines handles Lua, Haskell, Markdown, and JSON comment rules", () => {
  assert.deepEqual(countLines("--[[ block\ncomment ]]\n", "lua"), {
    total: 2,
    source: 0,
    blank: 0,
    comment: 2,
    unterminatedBlock: false,
  });
  assert.equal(countLines("--[[ block ]] code()\n", "lua").source, 1);
  assert.equal(
    countLines("{- outer {- inner -} still -}\n", "haskell").comment,
    1,
  );
  assert.equal(countLines("<!-- comment -->\n", "markdown").comment, 1);
  assert.equal(countLines("<!-- comment --> text\n", "markdown").source, 1);
  assert.equal(countLines('{"a": 1}\n', "json").source, 1);
  assert.equal(countLines("plain text\n", "unknown").source, 1);
});

test("countLines strips a UTF-8 BOM and reports unterminated blocks", () => {
  assert.equal(countLines("\uFEFF// comment\n", "javascript").comment, 1);
  const result = countLines("/* unterminated\n", "javascript");
  assert.equal(result.comment, 1);
  assert.equal(result.unterminatedBlock, true);
});

test("countLines maintains the total invariant and is deterministic", () => {
  const text = "a\n\n// c\n/* b\nc */\n";
  const first = countLines(text, "javascript");
  const second = countLines(text, "javascript");
  assert.deepEqual(first, second);
  assert.equal(first.total, first.source + first.blank + first.comment);
  assert.equal(first.total, 5);
});

test("countLines rejects invalid arguments", () => {
  assert.throws(() => countLines(null, "javascript"), TypeError);
  assert.throws(() => countLines("x", ""), TypeError);
  assert.throws(() => countLines("x", null), TypeError);
});

test("profiling enriches records with lines and content hashes without mutation", async () => {
  const fs = repo({
    files: {
      "src/a.js": "const a = 1;\n// comment\n\n",
      "README.md": "# Title\n\ntext\n",
      "empty.txt": "",
    },
  });
  const { discovery } = await discoverRepository({ root: "/repo", fs });
  const before = JSON.stringify(discovery.files);

  const result = await profileRepositoryLines({
    root: "/repo",
    files: discovery.files,
    fs,
  });

  assert.equal(result.schemaVersion, PROFILE_SCHEMA_VERSION);
  assert.deepEqual(result.configuration, { maxFileBytes: 1024 * 1024 });
  assert.deepEqual(result.counters, {
    files: 3,
    profiled: 3,
    failed: 0,
    total: 6,
    source: 3,
    blank: 2,
    comment: 1,
  });
  assert.deepEqual(result.diagnostics, []);
  assert.deepEqual(
    result.files.map((file) => file.path),
    ["README.md", "empty.txt", "src/a.js"],
  );

  const a = result.files.find((file) => file.path === "src/a.js");
  assert.deepEqual(a.lines, {
    total: 3,
    source: 1,
    blank: 1,
    comment: 1,
  });
  assert.equal(a.contentHash, sha256(Buffer.from("const a = 1;\n// comment\n\n")));
  assert.equal(a.complexity, null);

  const readme = result.files.find((file) => file.path === "README.md");
  assert.deepEqual(readme.lines, {
    total: 3,
    source: 2,
    blank: 1,
    comment: 0,
  });

  const empty = result.files.find((file) => file.path === "empty.txt");
  assert.deepEqual(empty.lines, {
    total: 0,
    source: 0,
    blank: 0,
    comment: 0,
  });

  assert.equal(JSON.stringify(discovery.files), before);
  assert.ok(!JSON.stringify(result).includes("/repo"));
});

test("directory rollups use the enriched records", async () => {
  const fs = repo({
    files: {
      "src/a.js": "const a = 1;\n// comment\n\n",
      "README.md": "# Title\n\ntext\n",
      "empty.txt": "",
    },
  });
  const { discovery } = await discoverRepository({ root: "/repo", fs });
  const result = await profileRepositoryLines({
    root: "/repo",
    files: discovery.files,
    fs,
  });
  const tree = buildFileTree(result.files);

  assert.deepEqual(childByPath(tree.root, "src").aggregate.lines, {
    total: 3,
    source: 1,
    blank: 1,
    comment: 1,
  });
  assert.deepEqual(tree.root.aggregate.lines, {
    total: 6,
    source: 3,
    blank: 2,
    comment: 1,
  });
});

test("a missing file is a diagnostic and leaves line counts null", async () => {
  const base = repo({ files: { "gone.js": "x\n" } });
  const { discovery } = await discoverRepository({ root: "/repo", fs: base });
  const fs = {
    ...base,
    async lstat(path) {
      if (String(path).endsWith("gone.js")) throw memoryError("ENOENT");
      return base.lstat(path);
    },
  };

  const result = await profileRepositoryLines({
    root: "/repo",
    files: discovery.files,
    fs,
  });

  assert.equal(result.counters.profiled, 0);
  assert.equal(result.counters.failed, 1);
  const file = result.files[0];
  assert.equal(file.lines, null);
  assert.equal(file.contentHash, null);
  assert.ok(
    file.diagnostics.some(
      (entry) => entry.code === PROFILE_DIAGNOSTIC_CODES.FILE_MISSING,
    ),
  );
  assert.ok(!JSON.stringify(result).includes("/repo"));
});

test("a symbolic link is never followed", async () => {
  const base = repo({ files: { "link.js": "x\n" } });
  const { discovery } = await discoverRepository({ root: "/repo", fs: base });
  const fs = {
    ...base,
    async lstat(path) {
      if (String(path).endsWith("link.js")) {
        return {
          size: 1,
          isFile: () => false,
          isDirectory: () => false,
          isSymbolicLink: () => true,
        };
      }
      return base.lstat(path);
    },
    async readFile() {
      throw new Error("readFile must not be called for a symbolic link");
    },
  };

  const result = await profileRepositoryLines({
    root: "/repo",
    files: discovery.files,
    fs,
  });

  assert.equal(result.counters.failed, 1);
  assert.ok(
    result.files[0].diagnostics.some(
      (entry) => entry.code === PROFILE_DIAGNOSTIC_CODES.NOT_REGULAR_FILE,
    ),
  );
});

test("an unreadable file is a diagnostic and the scan result remains usable", async () => {
  const base = repo({
    files: { "secret.js": "x\n", "ok.js": "y\n" },
  });
  const { discovery } = await discoverRepository({ root: "/repo", fs: base });
  const fs = {
    ...base,
    async readFile(path, encoding) {
      if (String(path).endsWith("secret.js")) throw memoryError("EACCES");
      return base.readFile(path, encoding);
    },
  };
  const result = await profileRepositoryLines({
    root: "/repo",
    files: discovery.files,
    fs,
  });

  assert.equal(result.counters.profiled, 1);
  assert.equal(result.counters.failed, 1);
  const failed = result.files.find((file) => file.path === "secret.js");
  assert.equal(failed.lines, null);
  assert.ok(
    failed.diagnostics.some(
      (entry) => entry.code === PROFILE_DIAGNOSTIC_CODES.READ_FAILED,
    ),
  );
  const ok = result.files.find((file) => file.path === "ok.js");
  assert.deepEqual(ok.lines, {
    total: 1,
    source: 1,
    blank: 0,
    comment: 0,
  });
});

test("binary and oversized discovery flags are respected without reading", async () => {
  const fs = repo({
    files: { "unused.txt": "x\n" },
    unreadableReads: ["binary.dat", "large.dat", "unused.txt"],
  });
  const result = await profileRepositoryLines({
    root: "/repo",
    files: [
      record("binary.dat", { isBinary: true, language: "text" }),
      record("large.dat", { isOversized: true, language: "text" }),
    ],
    fs,
  });

  assert.equal(result.counters.failed, 2);
  assert.ok(
    result.files
      .find((file) => file.path === "binary.dat")
      .diagnostics.some(
        (entry) => entry.code === PROFILE_DIAGNOSTIC_CODES.SKIPPED_BINARY,
      ),
  );
  assert.ok(
    result.files
      .find((file) => file.path === "large.dat")
      .diagnostics.some(
        (entry) =>
          entry.code === PROFILE_DIAGNOSTIC_CODES.SKIPPED_OVERSIZED,
      ),
  );
});

test("a file that exceeds the profiling limit is reported", async () => {
  const fs = repo({ files: { "large.js": "0123456789\n" } });
  const { discovery } = await discoverRepository({ root: "/repo", fs });
  const result = await profileRepositoryLines({
    root: "/repo",
    files: discovery.files,
    fs,
    maxFileBytes: 5,
  });

  assert.equal(result.counters.failed, 1);
  assert.ok(
    result.files[0].diagnostics.some(
      (entry) => entry.code === PROFILE_DIAGNOSTIC_CODES.FILE_TOO_LARGE,
    ),
  );
});

test("NUL bytes are treated as binary content", async () => {
  const fs = repo({
    files: { "nul.dat": Buffer.from([0x61, 0x00, 0x62]) },
  });
  const result = await profileRepositoryLines({
    root: "/repo",
    files: [record("nul.dat", { language: "text", sizeBytes: 3 })],
    fs,
  });

  assert.equal(result.counters.failed, 1);
  assert.ok(
    result.files[0].diagnostics.some(
      (entry) => entry.code === PROFILE_DIAGNOSTIC_CODES.BINARY_CONTENT,
    ),
  );
});

test("invalid paths and records are data, not crashes", async () => {
  const fs = repo({ files: { "ok.js": "x\n" } });
  const result = await profileRepositoryLines({
    root: "/repo",
    files: [
      null,
      record(""),
      record("/etc/passwd"),
      record("C:\\repo\\secret.js"),
      record("../outside.js"),
      record("src/../escape.js"),
      record("src/"),
      record(`${"a".repeat(5000)}.js`),
      record("ok.js", { language: "javascript" }),
    ],
    fs,
  });

  assert.equal(result.counters.files, 9);
  assert.equal(result.counters.profiled, 1);
  assert.equal(result.counters.failed, 8);
  assert.deepEqual(
    result.files.map((file) => file.path),
    ["ok.js"],
  );
  const serialized = JSON.stringify(result);
  assert.ok(!serialized.includes("/etc/passwd"));
  assert.ok(!serialized.includes("C:\\repo"));
  assert.ok(!serialized.includes("../outside.js"));
  assert.ok(!serialized.includes("src/../escape.js"));
  assert.ok(!serialized.includes("/repo"));
  assert.deepEqual(
    result.diagnostics.map((entry) => entry.code),
    [
      PROFILE_DIAGNOSTIC_CODES.INVALID_FILE_RECORD,
      PROFILE_DIAGNOSTIC_CODES.INVALID_PATH,
      PROFILE_DIAGNOSTIC_CODES.INVALID_PATH,
      PROFILE_DIAGNOSTIC_CODES.INVALID_PATH,
      PROFILE_DIAGNOSTIC_CODES.INVALID_PATH,
      PROFILE_DIAGNOSTIC_CODES.INVALID_PATH,
      PROFILE_DIAGNOSTIC_CODES.INVALID_PATH,
      PROFILE_DIAGNOSTIC_CODES.PATH_TOO_LONG,
    ].sort(),
  );
});

test("file diagnostics are copied and sorted", async () => {
  const fs = repo({ files: {} });
  const result = await profileRepositoryLines({
    root: "/repo",
    files: [
      record("a.js", {
        language: "javascript",
        diagnostics: [
          {
            code: "Z_DIAGNOSTIC",
            severity: "warning",
            message: "z",
            file: "a.js",
            line: null,
          },
          {
            code: "A_DIAGNOSTIC",
            severity: "info",
            message: "a",
            file: "a.js",
            line: null,
          },
        ],
      }),
    ],
    fs,
  });

  assert.deepEqual(
    result.files[0].diagnostics.map((entry) => entry.code),
    ["A_DIAGNOSTIC", "PROFILE_FILE_MISSING", "Z_DIAGNOSTIC"],
  );
});

test("profiling is deterministic across runs and input orders", async () => {
  const fs = repo({
    files: {
      "src/a.js": "const a = 1;\n// comment\n",
      "src/b.py": "# comment\nx = 1\n",
      "README.md": "# Title\n",
    },
  });
  const { discovery } = await discoverRepository({ root: "/repo", fs });
  const first = await profileRepositoryLines({
    root: "/repo",
    files: discovery.files,
    fs,
  });
  const second = await profileRepositoryLines({
    root: "/repo",
    files: discovery.files,
    fs,
  });
  const shuffled = await profileRepositoryLines({
    root: "/repo",
    files: [...discovery.files].reverse(),
    fs,
  });

  assert.deepEqual(first, second);
  assert.deepEqual(first, shuffled);
});

test("a directory rollup is null when any descendant lacks line counts", async () => {
  const base = repo({ files: { "src/a.js": "x\n", "src/b.js": "y\n" } });
  const { discovery } = await discoverRepository({ root: "/repo", fs: base });
  const fs = {
    ...base,
    async lstat(path) {
      if (String(path).endsWith("b.js")) throw memoryError("ENOENT");
      return base.lstat(path);
    },
  };
  const result = await profileRepositoryLines({
    root: "/repo",
    files: discovery.files,
    fs,
  });
  const tree = buildFileTree(result.files);

  assert.equal(result.counters.profiled, 1);
  assert.equal(result.counters.failed, 1);
  assert.equal(childByPath(tree.root, "src").aggregate.lines, null);
  assert.equal(tree.root.aggregate.lines, null);
});

test("BOM, CRLF, and unterminated block comments are handled end to end", async () => {
  const fs = repo({
    files: {
      "bom.js": "\uFEFF// comment\n",
      "crlf.js": "a\r\nb\r\n",
      "unterminated.js": "/* never closed\n",
    },
  });
  const { discovery } = await discoverRepository({ root: "/repo", fs });
  const result = await profileRepositoryLines({
    root: "/repo",
    files: discovery.files,
    fs,
  });

  const bom = result.files.find((file) => file.path === "bom.js");
  assert.deepEqual(bom.lines, {
    total: 1,
    source: 0,
    blank: 0,
    comment: 1,
  });
  const crlf = result.files.find((file) => file.path === "crlf.js");
  assert.deepEqual(crlf.lines, {
    total: 2,
    source: 2,
    blank: 0,
    comment: 0,
  });
  const unterminated = result.files.find(
    (file) => file.path === "unterminated.js",
  );
  assert.deepEqual(unterminated.lines, {
    total: 1,
    source: 0,
    blank: 0,
    comment: 1,
  });
  assert.ok(
    unterminated.diagnostics.some(
      (entry) =>
        entry.code ===
        PROFILE_DIAGNOSTIC_CODES.UNTERMINATED_BLOCK_COMMENT,
    ),
  );
});

test("invalid options fail with stable repository errors", async () => {
  await expectRepositoryError(
    profileRepositoryLines(null),
    REPOSITORY_ERROR_CODES.INVALID_CONFIGURATION,
  );
  await expectRepositoryError(
    profileRepositoryLines({ files: [] }),
    REPOSITORY_ERROR_CODES.INVALID_REPOSITORY,
  );
  await expectRepositoryError(
    profileRepositoryLines({ root: "/repo" }),
    REPOSITORY_ERROR_CODES.INVALID_CONFIGURATION,
  );
  await expectRepositoryError(
    profileRepositoryLines({ root: "/repo", files: [], maxFileBytes: 0 }),
    REPOSITORY_ERROR_CODES.INVALID_CONFIGURATION,
  );
  await expectRepositoryError(
    profileRepositoryLines({ root: "/repo", files: [], fs: {} }),
    REPOSITORY_ERROR_CODES.INVALID_CONFIGURATION,
  );
});