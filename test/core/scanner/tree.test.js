import assert from "node:assert/strict";
import test from "node:test";
import {
  FILE_TREE_SCHEMA_VERSION,
  TREE_DIAGNOSTIC_CODES,
  buildFileTree,
  fingerprintFileTree,
} from "../../../src/core/scanner/tree.js";
import { REPOSITORY_ERROR_CODES, RepositoryError } from "../../../src/core/scanner/errors.js";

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

function diagnosticCodes(tree) {
  return tree.diagnostics.map((entry) => entry.code);
}

test("a nested tree exposes sorted children and recursive directory aggregates", () => {
  const tree = buildFileTree([
    record("README.md", { extension: "md", language: "markdown", sizeBytes: 10 }),
    record("src/index.js", { extension: "js", language: "javascript", sizeBytes: 20 }),
    record("src/app.ts", { extension: "ts", language: "typescript", sizeBytes: 50 }),
    record("src/lib/util.js", {
      extension: "js",
      language: "javascript",
      sizeBytes: 30,
    }),
    record("src/lib/util.test.js", {
      extension: "js",
      language: "javascript",
      sizeBytes: 40,
    }),
  ]);

  assert.equal(tree.schemaVersion, FILE_TREE_SCHEMA_VERSION);
  assert.equal(tree.root.type, "directory");
  assert.equal(tree.root.path, "");
  assert.equal(tree.root.name, "");
  assert.equal(tree.root.depth, 0);
  assert.deepEqual(
    tree.root.children.map((child) => child.path),
    ["README.md", "src"],
  );

  const src = childByPath(tree.root, "src");
  assert.deepEqual(
    src.children.map((child) => child.path),
    ["src/app.ts", "src/index.js", "src/lib"],
  );

  const lib = childByPath(tree.root, "src/lib");
  assert.deepEqual(
    lib.children.map((child) => child.path),
    ["src/lib/util.js", "src/lib/util.test.js"],
  );

  assert.deepEqual(tree.root.aggregate, {
    fileCount: 5,
    directFileCount: 1,
    directoryCount: 2,
    directDirectoryCount: 1,
    sizeBytes: 150,
    languages: {
      javascript: 3,
      markdown: 1,
      typescript: 1,
    },
    extensions: {
      js: 3,
      md: 1,
      ts: 1,
    },
    lines: null,
  });

  assert.deepEqual(src.aggregate, {
    fileCount: 4,
    directFileCount: 2,
    directoryCount: 1,
    directDirectoryCount: 1,
    sizeBytes: 140,
    languages: {
      javascript: 3,
      typescript: 1,
    },
    extensions: {
      js: 3,
      ts: 1,
    },
    lines: null,
  });

  assert.deepEqual(lib.aggregate, {
    fileCount: 2,
    directFileCount: 2,
    directoryCount: 0,
    directDirectoryCount: 0,
    sizeBytes: 70,
    languages: { javascript: 2 },
    extensions: { js: 2 },
    lines: null,
  });

  assert.deepEqual(tree.counters, {
    files: 5,
    directories: 3,
    skipped: 0,
    totalSizeBytes: 150,
    maxDepth: 3,
  });
  assert.deepEqual(tree.diagnostics, []);

  const fileNode = childByPath(tree.root, "README.md");
  assert.equal(fileNode.type, "file");
  assert.equal(fileNode.name, "README.md");
  assert.equal(fileNode.depth, 1);
  assert.deepEqual(fileNode.children, []);
  assert.equal(fileNode.file.path, "README.md");
  assert.equal(fileNode.file.language, "markdown");
});

test("an empty input produces an explicit empty root", () => {
  const tree = buildFileTree([]);

  assert.equal(tree.schemaVersion, FILE_TREE_SCHEMA_VERSION);
  assert.equal(tree.root.type, "directory");
  assert.equal(tree.root.children.length, 0);
  assert.deepEqual(tree.root.aggregate, {
    fileCount: 0,
    directFileCount: 0,
    directoryCount: 0,
    directDirectoryCount: 0,
    sizeBytes: 0,
    languages: {},
    extensions: {},
    lines: { total: 0, source: 0, blank: 0, comment: 0 },
  });
  assert.deepEqual(tree.counters, {
    files: 0,
    directories: 1,
    skipped: 0,
    totalSizeBytes: 0,
    maxDepth: 0,
  });
  assert.deepEqual(tree.diagnostics, []);
});

test("a discovery-shaped object is accepted as input", () => {
  const tree = buildFileTree({
    files: [
      record("a.js", { extension: "js", language: "javascript", sizeBytes: 3 }),
    ],
  });

  assert.equal(tree.counters.files, 1);
  assert.equal(tree.root.aggregate.sizeBytes, 3);
});

test("paths are normalized and path-derived classification is canonical", () => {
  const tree = buildFileTree([
    record("src\\app.JS", {
      extension: "js",
      language: "javascript",
      sizeBytes: 1,
    }),
    record("./README", {
      extension: "",
      language: "unknown",
      sizeBytes: 2,
    }),
  ]);

  assert.deepEqual(
    tree.root.children.map((child) => child.path),
    ["README", "src"],
  );
  assert.equal(childByPath(tree.root, "src/app.JS").file.extension, "js");
  assert.equal(
    childByPath(tree.root, "src/app.JS").file.language,
    "javascript",
  );
  assert.equal(childByPath(tree.root, "README").file.extension, "");
  assert.equal(childByPath(tree.root, "README").file.language, "unknown");
  assert.ok(!JSON.stringify(tree).includes("\\"));
});

test("invalid paths are skipped as data without leaking absolute paths", () => {
  const tree = buildFileTree([
    record("a\u0000b.js"),
    record("/etc/passwd"),
    record("C:\\repo\\secret.js"),
    record("../outside.js"),
    record("src/../escape.js"),
    record(""),
    record("src/"),
    record(`${"a".repeat(5000)}.js`),
    record("valid.js", { extension: "js", language: "javascript" }),
  ]);

  assert.deepEqual(
    tree.root.children.map((child) => child.path),
    ["valid.js"],
  );
  assert.equal(tree.counters.skipped, 8);
  assert.deepEqual(
    diagnosticCodes(tree),
    [
      TREE_DIAGNOSTIC_CODES.INVALID_PATH,
      TREE_DIAGNOSTIC_CODES.INVALID_PATH,
      TREE_DIAGNOSTIC_CODES.INVALID_PATH,
      TREE_DIAGNOSTIC_CODES.INVALID_PATH,
      TREE_DIAGNOSTIC_CODES.INVALID_PATH,
      TREE_DIAGNOSTIC_CODES.INVALID_PATH,
      TREE_DIAGNOSTIC_CODES.INVALID_PATH,
      TREE_DIAGNOSTIC_CODES.PATH_TOO_LONG,
    ].sort(),
  );

  const serialized = JSON.stringify(tree);
  assert.ok(!serialized.includes("/etc/passwd"));
  assert.ok(!serialized.includes("C:\\repo"));
  assert.ok(!serialized.includes("../outside.js"));
  assert.ok(!serialized.includes("src/../escape.js"));
});

test("duplicate paths are resolved deterministically by canonical record order", () => {
  const tree = buildFileTree([
    record("a.js", { extension: "js", language: "javascript", sizeBytes: 20 }),
    record("a.js", { extension: "js", language: "javascript", sizeBytes: 10 }),
    record("a.js", { extension: "js", language: "javascript", sizeBytes: 10 }),
  ]);

  assert.equal(tree.counters.files, 1);
  assert.equal(childByPath(tree.root, "a.js").file.sizeBytes, 10);
  assert.equal(tree.counters.skipped, 2);
  assert.equal(
    tree.diagnostics.filter(
      (entry) => entry.code === TREE_DIAGNOSTIC_CODES.DUPLICATE_PATH,
    ).length,
    2,
  );
});

test("a file path that is also a directory prefix is skipped in favor of the directory", () => {
  const tree = buildFileTree([
    record("a", { extension: "", language: "unknown", sizeBytes: 1 }),
    record("a/b.js", { extension: "js", language: "javascript", sizeBytes: 2 }),
  ]);

  assert.equal(childByPath(tree.root, "a").type, "directory");
  assert.equal(childByPath(tree.root, "a/b.js").file.sizeBytes, 2);
  assert.equal(tree.counters.files, 1);
  assert.equal(tree.counters.skipped, 1);
  assert.deepEqual(diagnosticCodes(tree), [
    TREE_DIAGNOSTIC_CODES.FILE_DIRECTORY_CONFLICT,
  ]);
});

test("invalid sizes become explicit zero values with diagnostics", () => {
  const missing = record("missing.js");
  delete missing.sizeBytes;

  const tree = buildFileTree([
    missing,
    record("negative.js", { sizeBytes: -1 }),
    record("float.js", { sizeBytes: 1.5 }),
    record("string.js", { sizeBytes: "10" }),
    record("zero.js", { sizeBytes: 0 }),
  ]);

  assert.equal(tree.root.aggregate.sizeBytes, 0);
  assert.equal(
    tree.diagnostics.filter(
      (entry) => entry.code === TREE_DIAGNOSTIC_CODES.INVALID_SIZE,
    ).length,
    4,
  );
  for (const path of ["missing.js", "negative.js", "float.js", "string.js"]) {
    assert.equal(childByPath(tree.root, path).file.sizeBytes, 0);
  }
});

test("language and extension mismatches are reported and path values win", () => {
  const tree = buildFileTree([
    record("src/app.js", {
      extension: "ts",
      language: "typescript",
      sizeBytes: 1,
    }),
    record("src/no-meta.py", { extension: "py", language: "python", sizeBytes: 1 }),
    record("src/bad-lang.js", { extension: "js", language: "", sizeBytes: 1 }),
    record("src/bad-ext.js", { language: "javascript", sizeBytes: 1 }),
  ]);

  const app = childByPath(tree.root, "src/app.js").file;
  assert.equal(app.extension, "js");
  assert.equal(app.language, "javascript");

  const noMeta = childByPath(tree.root, "src/no-meta.py").file;
  assert.equal(noMeta.extension, "py");
  assert.equal(noMeta.language, "python");

  assert.equal(
    tree.diagnostics.filter(
      (entry) => entry.code === TREE_DIAGNOSTIC_CODES.EXTENSION_MISMATCH,
    ).length,
    2,
  );
  assert.equal(
    tree.diagnostics.filter(
      (entry) => entry.code === TREE_DIAGNOSTIC_CODES.LANGUAGE_MISMATCH,
    ).length,
    1,
  );
  assert.equal(
    tree.diagnostics.filter(
      (entry) => entry.code === TREE_DIAGNOSTIC_CODES.INVALID_LANGUAGE,
    ).length,
    1,
  );
  assert.equal(
    tree.diagnostics.filter(
      (entry) => entry.code === TREE_DIAGNOSTIC_CODES.INVALID_EXTENSION,
    ).length,
    0,
  );
});

test("valid line counts roll up and invalid line counts are data", () => {
  const valid = buildFileTree([
    record("a.js", {
      extension: "js",
      language: "javascript",
      lines: { total: 10, source: 6, blank: 2, comment: 2 },
    }),
    record("b.js", {
      extension: "js",
      language: "javascript",
      lines: { total: 5, source: 3, blank: 1, comment: 1 },
    }),
  ]);

  assert.deepEqual(valid.root.aggregate.lines, {
    total: 15,
    source: 9,
    blank: 3,
    comment: 3,
  });
  assert.deepEqual(valid.diagnostics, []);

  const invalid = buildFileTree([
    record("bad.js", {
      lines: { total: 3, source: 1, blank: 1, comment: 0 },
    }),
    record("invalid.js", {
      lines: { total: "3", source: 1, blank: 1, comment: 1 },
    }),
  ]);

  assert.equal(invalid.root.aggregate.lines, null);
  assert.deepEqual(
    childByPath(invalid.root, "bad.js").file.lines,
    { total: 3, source: 1, blank: 1, comment: 0 },
  );
  assert.equal(childByPath(invalid.root, "invalid.js").file.lines, null);
  assert.equal(
    invalid.diagnostics.filter(
      (entry) => entry.code === TREE_DIAGNOSTIC_CODES.LINES_MISMATCH,
    ).length,
    1,
  );
  assert.equal(
    invalid.diagnostics.filter(
      (entry) => entry.code === TREE_DIAGNOSTIC_CODES.INVALID_LINES,
    ).length,
    1,
  );
});

test("line aggregates are null when any descendant lacks line counts", () => {
  const tree = buildFileTree([
    record("known.js", {
      lines: { total: 2, source: 2, blank: 0, comment: 0 },
    }),
    record("unknown.js"),
  ]);

  assert.equal(tree.root.aggregate.lines, null);
  assert.deepEqual(
    childByPath(tree.root, "known.js").file.lines,
    { total: 2, source: 2, blank: 0, comment: 0 },
  );
});

test("complexity records are preserved and invalid complexity is null", () => {
  const tree = buildFileTree([
    record("good.js", {
      complexity: {
        score: 3.5,
        branchCount: 4,
        maxNestingDepth: 2,
        proxyVersion: "1.0.0",
      },
    }),
    record("bad.js", {
      complexity: {
        score: -1,
        branchCount: 4,
        maxNestingDepth: 2,
        proxyVersion: "1.0.0",
      },
    }),
  ]);

  assert.deepEqual(childByPath(tree.root, "good.js").file.complexity, {
    score: 3.5,
    branchCount: 4,
    maxNestingDepth: 2,
    proxyVersion: "1.0.0",
  });
  assert.equal(childByPath(tree.root, "bad.js").file.complexity, null);
  assert.equal(
    tree.diagnostics.filter(
      (entry) => entry.code === TREE_DIAGNOSTIC_CODES.INVALID_COMPLEXITY,
    ).length,
    1,
  );
});

test("the tree is byte-identical across runs and input orders", () => {
  const files = [
    record("src/b.js", { extension: "js", language: "javascript", sizeBytes: 2 }),
    record("README.md", { extension: "md", language: "markdown", sizeBytes: 1 }),
    record("src/a.js", { extension: "js", language: "javascript", sizeBytes: 3 }),
    record("src/nested/c.py", {
      extension: "py",
      language: "python",
      sizeBytes: 4,
    }),
  ];

  const first = buildFileTree(files);
  const second = buildFileTree(files);
  const reversed = buildFileTree([...files].reverse());
  const shuffled = buildFileTree([files[2], files[0], files[3], files[1]]);

  assert.equal(JSON.stringify(first), JSON.stringify(second));
  assert.equal(JSON.stringify(first), JSON.stringify(reversed));
  assert.equal(JSON.stringify(first), JSON.stringify(shuffled));
  assert.equal(
    fingerprintFileTree(first),
    fingerprintFileTree(reversed),
  );
  assert.deepEqual(first.diagnostics, []);
  assert.deepEqual(
    first.root.children.map((child) => child.name),
    [...first.root.children.map((child) => child.name)].sort(),
  );
});

test("building a tree does not mutate its input", () => {
  const files = [
    record("src/a.js", { extension: "js", language: "javascript", sizeBytes: 1 }),
    record("README.md", { extension: "md", language: "markdown", sizeBytes: 2 }),
  ];
  const before = JSON.stringify(files);

  buildFileTree(files);

  assert.equal(JSON.stringify(files), before);
});

test("file diagnostics are copied, not shared with the input", () => {
  const inputDiagnostic = {
    code: "PARSE_ERROR",
    severity: "warning",
    message: "example",
    file: "a.js",
    line: 1,
  };
  const tree = buildFileTree([
    record("a.js", { diagnostics: [inputDiagnostic] }),
  ]);

  const outputDiagnostic = childByPath(tree.root, "a.js").file.diagnostics[0];
  assert.deepEqual(outputDiagnostic, inputDiagnostic);
  assert.notEqual(outputDiagnostic, inputDiagnostic);
});

test("deeply nested paths do not overflow the call stack", () => {
  const depth = 200;
  const segments = [];
  for (let index = 0; index < depth; index += 1) {
    segments.push(`d${index}`);
  }
  const path = `${segments.join("/")}/leaf.js`;

  const tree = buildFileTree([
    record(path, { extension: "js", language: "javascript", sizeBytes: 1 }),
  ]);

  assert.equal(tree.counters.files, 1);
  assert.equal(tree.counters.directories, depth + 1);
  assert.equal(tree.counters.maxDepth, depth + 1);
  assert.equal(childByPath(tree.root, path).file.sizeBytes, 1);
});

test("size totals become null and report an overflow instead of wrapping", () => {
  const tree = buildFileTree([
    record("a.js", {
      extension: "js",
      language: "javascript",
      sizeBytes: Number.MAX_SAFE_INTEGER,
    }),
    record("b.js", {
      extension: "js",
      language: "javascript",
      sizeBytes: 1,
    }),
  ]);

  assert.equal(tree.root.aggregate.sizeBytes, null);
  assert.equal(tree.counters.totalSizeBytes, null);
  assert.deepEqual(diagnosticCodes(tree), [
    TREE_DIAGNOSTIC_CODES.SIZE_OVERFLOW,
  ]);
});

test("line totals become null and report an overflow instead of wrapping", () => {
  const tree = buildFileTree([
    record("a.js", {
      extension: "js",
      language: "javascript",
      lines: {
        total: Number.MAX_SAFE_INTEGER,
        source: Number.MAX_SAFE_INTEGER,
        blank: 0,
        comment: 0,
      },
    }),
    record("b.js", {
      extension: "js",
      language: "javascript",
      lines: { total: 1, source: 1, blank: 0, comment: 0 },
    }),
  ]);

  assert.equal(tree.root.aggregate.lines, null);
  assert.deepEqual(diagnosticCodes(tree), [
    TREE_DIAGNOSTIC_CODES.LINE_OVERFLOW,
  ]);
});

test("invalid input shapes fail with a stable configuration error", () => {
  for (const input of [null, 42, "files", {}, { files: "nope" }]) {
    assert.throws(
      () => buildFileTree(input),
      (error) => {
        assert.ok(error instanceof RepositoryError);
        assert.equal(error.code, REPOSITORY_ERROR_CODES.INVALID_CONFIGURATION);
        return true;
      },
    );
  }
});

test("non-object file records are skipped without aborting the tree", () => {
  const tree = buildFileTree([
    null,
    42,
    "a.js",
    [],
    record("ok.js", { extension: "js", language: "javascript" }),
  ]);

  assert.equal(tree.counters.files, 1);
  assert.equal(tree.counters.skipped, 4);
  assert.equal(
    tree.diagnostics.filter(
      (entry) => entry.code === TREE_DIAGNOSTIC_CODES.INVALID_FILE_RECORD,
    ).length,
    4,
  );
});