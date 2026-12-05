import assert from "node:assert/strict";
import test from "node:test";
import {
  DEFAULT_LIMITS,
  DISCOVERY_DIAGNOSTIC_CODES,
  SKIP_REASONS,
  discoverRepository,
} from "../../../src/core/scanner/discovery.js";
import { REPOSITORY_ERROR_CODES, RepositoryError } from "../../../src/core/scanner/errors.js";
import { createMemoryFs } from "./memory-fs.js";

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

function skipByReason(discovery, reason) {
  return discovery.skipped.filter((entry) => entry.reason === reason);
}

async function expectRepositoryError(promise, code) {
  await assert.rejects(promise, (error) => {
    assert.ok(error instanceof RepositoryError);
    assert.equal(error.code, code);
    return true;
  });
}

test("discovery returns metadata-only records with explicit null profiling fields", async () => {
  const fs = repo({ files: { "src/index.js": "export const x = 1;\n" } });
  const { root, discovery } = await discoverRepository({ root: "/repo", fs });

  assert.equal(root, "/repo");
  assert.equal(discovery.schemaVersion, "1.0.0");
  assert.equal(discovery.repository.name, "repo");
  assert.deepEqual(discovery.repository.git, {
    kind: "directory",
    head: HASH,
    branch: "main",
    dirty: null,
  });
  assert.match(discovery.repository.rootFingerprint, /^[0-9a-f]{64}$/);
  assert.deepEqual(discovery.configuration, {
    maxFileBytes: DEFAULT_LIMITS.maxFileBytes,
    sniffBytes: DEFAULT_LIMITS.sniffBytes,
    followSymlinks: false,
    ignoreCase: false,
  });

  assert.equal(discovery.files.length, 1);
  assert.deepEqual(discovery.files[0], {
    path: "src/index.js",
    extension: "js",
    language: "javascript",
    sizeBytes: "export const x = 1;\n".length,
    isBinary: false,
    isOversized: false,
    lines: null,
    complexity: null,
    contentHash: null,
    diagnostics: [],
  });
  assert.equal(discovery.root, undefined);
  assert.ok(!JSON.stringify(discovery).includes("/repo"));
});

test("a full repository scan reconciles counters, languages, and skip reasons", async () => {
  const fs = repo({
    files: {
      "src/index.js": "export const x = 1;\n",
      "src/app.ts": "export const y: number = 2;\n",
      "README.md": "# Demo\n",
      Makefile: "all:\n\techo hi\n",
      "data.bin": Buffer.from([0, 1, 2, 3]),
      "large.txt": "x".repeat(2000),
      ".env": "SECRET=1\n",
      "node_modules/pkg/index.js": "module.exports = {};\n",
      "build/ignored.js": "console.log(1);\n",
      ".gitignore": "build/\n*.log\n!keep.log\n",
      "keep.log": "keep\n",
      "drop.log": "drop\n",
      "sub/.gitignore": "local.txt\n",
      "sub/local.txt": "local\n",
      "sub/keep.txt": "keep\n",
    },
  });

  const { discovery } = await discoverRepository({
    root: "/repo",
    fs,
    limits: { maxFileBytes: 1000, sniffBytes: 8 },
  });

  assert.deepEqual(
    discovery.files.map((file) => file.path),
    [
      ".gitignore",
      "Makefile",
      "README.md",
      "keep.log",
      "src/app.ts",
      "src/index.js",
      "sub/.gitignore",
      "sub/keep.txt",
    ],
  );

  assert.deepEqual(discovery.counters, {
    directories: 3,
    discovered: 13,
    included: 8,
    ignored: 3,
    binary: 1,
    oversized: 1,
    errors: 0,
    ignoredDirectories: 3,
    ignoredByRule: 2,
    skippedSymlinks: 0,
    skippedSecrets: 1,
    skippedGitEntries: 1,
    unsupported: 0,
    directoryErrors: 0,
  });

  const { discovered, included, ignored, binary, oversized, errors } =
    discovery.counters;
  assert.equal(discovered, included + ignored + binary + oversized + errors);

  assert.deepEqual(discovery.languages, {
    javascript: 1,
    makefile: 1,
    markdown: 1,
    text: 1,
    typescript: 1,
    unknown: 3,
  });
  assert.deepEqual(Object.keys(discovery.languages), [
    "javascript",
    "makefile",
    "markdown",
    "text",
    "typescript",
    "unknown",
  ]);

  assert.deepEqual(
    discovery.skipped.map((entry) => [entry.path, entry.reason]),
    [
      [".env", SKIP_REASONS.SECRET],
      ["data.bin", SKIP_REASONS.BINARY],
      ["drop.log", SKIP_REASONS.IGNORED],
      ["large.txt", SKIP_REASONS.OVERSIZED],
      ["sub/local.txt", SKIP_REASONS.IGNORED],
    ],
  );
  assert.equal(skipByReason(discovery, SKIP_REASONS.SECRET).length, 1);
  assert.match(
    skipByReason(discovery, SKIP_REASONS.SECRET)[0].detail,
    /contents were not read/,
  );
  assert.match(
    skipByReason(discovery, SKIP_REASONS.OVERSIZED)[0].detail,
    /exceeds the configured limit of 1000 bytes/,
  );
  assert.match(
    skipByReason(discovery, SKIP_REASONS.BINARY)[0].detail,
    /NUL byte in the first 4 bytes/,
  );
  assert.match(
    skipByReason(discovery, SKIP_REASONS.IGNORED)[0].detail,
    /matched \.gitignore:2/,
  );
});

test("root detection walks upward from a nested directory", async () => {
  const fs = repo({ files: { "src/index.js": "x\n", "src/deep/a.js": "y\n" } });
  const { root, discovery } = await discoverRepository({
    root: "/repo/src/deep",
    fs,
  });

  assert.equal(root, "/repo");
  assert.equal(discovery.repository.name, "repo");
  assert.deepEqual(
    discovery.files.map((file) => file.path),
    ["src/deep/a.js", "src/index.js"],
  );
});

test("an empty repository is valid and has explicit zero counters", async () => {
  const { discovery } = await discoverRepository({
    root: "/repo",
    fs: repo(),
  });

  assert.deepEqual(discovery.files, []);
  assert.deepEqual(discovery.skipped, []);
  assert.deepEqual(discovery.languages, {});
  assert.deepEqual(discovery.diagnostics, []);
  assert.deepEqual(discovery.counters, {
    directories: 1,
    discovered: 0,
    included: 0,
    ignored: 0,
    binary: 0,
    oversized: 0,
    errors: 0,
    ignoredDirectories: 1,
    ignoredByRule: 0,
    skippedSymlinks: 0,
    skippedSecrets: 0,
    skippedGitEntries: 1,
    unsupported: 0,
    directoryErrors: 0,
  });
});

test("an empty file is included with size zero", async () => {
  const { discovery } = await discoverRepository({
    root: "/repo",
    fs: repo({ files: { "empty.txt": "" } }),
  });

  assert.equal(discovery.files.length, 1);
  assert.equal(discovery.files[0].sizeBytes, 0);
  assert.equal(discovery.files[0].language, "text");
});

test("invalid repository roots are rejected with stable codes", async () => {
  await expectRepositoryError(
    discoverRepository({ root: "/missing", fs: repo() }),
    REPOSITORY_ERROR_CODES.INVALID_REPOSITORY,
  );

  await expectRepositoryError(
    discoverRepository({ root: "/repo/src/index.js", fs: repo({ files: { "src/index.js": "x\n" } }) }),
    REPOSITORY_ERROR_CODES.INVALID_REPOSITORY,
  );

  await expectRepositoryError(
    discoverRepository({ root: "", fs: repo() }),
    REPOSITORY_ERROR_CODES.INVALID_REPOSITORY,
  );

  await expectRepositoryError(
    discoverRepository({ root: "/repo/\u0000", fs: repo() }),
    REPOSITORY_ERROR_CODES.INVALID_REPOSITORY,
  );
});

test("a repository root that cannot be inspected is rejected", async () => {
  const fs = repo({ files: { "a.js": "x\n" } });
  const unreadableRoot = {
    ...fs,
    async lstat(path) {
      if (String(path) === "/repo") {
        throw Object.assign(new Error("EACCES"), { code: "EACCES" });
      }
      return fs.lstat(path);
    },
  };

  await expectRepositoryError(
    discoverRepository({ root: "/repo", fs: unreadableRoot }),
    REPOSITORY_ERROR_CODES.INVALID_REPOSITORY,
  );
});

test("a directory without Git metadata is rejected", async () => {
  const fs = createMemoryFs({ files: { "a.js": "x\n" } });
  await expectRepositoryError(
    discoverRepository({ root: "/repo", fs }),
    REPOSITORY_ERROR_CODES.NOT_A_GIT_REPOSITORY,
  );
});

test("a .git symbolic link is not accepted as repository metadata", async () => {
  const fs = createMemoryFs({
    files: { "realgit/HEAD": "ref: refs/heads/main\n" },
    symlinks: { ".git": "realgit" },
  });

  await expectRepositoryError(
    discoverRepository({ root: "/repo", fs }),
    REPOSITORY_ERROR_CODES.NOT_A_GIT_REPOSITORY,
  );
});

test("symlinks are skipped, never followed, and escapes are explicit", async () => {
  const fs = repo({
    files: {
      "src/index.js": "x\n",
      "/outside/secret.txt": "outside\n",
    },
    symlinks: {
      "link.js": "src/index.js",
      linkdir: "src",
      escape: "/outside/secret.txt",
      broken: "missing.txt",
      loop: "loop",
    },
  });

  const { discovery } = await discoverRepository({ root: "/repo", fs });

  assert.deepEqual(
    discovery.files.map((file) => file.path),
    ["src/index.js"],
  );
  assert.deepEqual(
    discovery.skipped
      .filter((entry) => entry.reason.startsWith("symlink") || entry.reason.startsWith("broken"))
      .map((entry) => [entry.path, entry.reason]),
    [
      ["broken", SKIP_REASONS.SYMBOLIC_LINK_BROKEN],
      ["escape", SKIP_REASONS.SYMBOLIC_LINK_ESCAPE],
      ["link.js", SKIP_REASONS.SYMBOLIC_LINK],
      ["linkdir", SKIP_REASONS.SYMBOLIC_LINK],
      ["loop", SKIP_REASONS.SYMBOLIC_LINK_LOOP],
    ],
  );

  assert.equal(discovery.counters.skippedSymlinks, 5);
  assert.equal(discovery.counters.ignored, 5);

  const codes = new Set(discovery.diagnostics.map((entry) => entry.code));
  assert.ok(codes.has(DISCOVERY_DIAGNOSTIC_CODES.SYMBOLIC_LINK_SKIPPED));
  assert.ok(codes.has(DISCOVERY_DIAGNOSTIC_CODES.SYMBOLIC_LINK_ESCAPE));
  assert.ok(codes.has(DISCOVERY_DIAGNOSTIC_CODES.SYMBOLIC_LINK_BROKEN));
  assert.ok(codes.has(DISCOVERY_DIAGNOSTIC_CODES.SYMBOLIC_LINK_LOOP));
});

test("a symlinked ignore file is not read", async () => {
  const fs = repo({
    files: {
      "a.log": "x\n",
      "/outside/ignore": "*.log\n",
    },
    symlinks: { ".gitignore": "/outside/ignore" },
  });

  const { discovery } = await discoverRepository({ root: "/repo", fs });

  assert.ok(discovery.files.some((file) => file.path === "a.log"));
  assert.ok(
    discovery.diagnostics.some(
      (entry) =>
        entry.code === DISCOVERY_DIAGNOSTIC_CODES.SYMBOLIC_LINK_SKIPPED &&
        entry.file === ".gitignore",
    ),
  );
});

test("a symlinked info/exclude is not read", async () => {
  const fs = repo({
    files: {
      "excluded.txt": "x\n",
      "/outside/exclude": "excluded.txt\n",
    },
    symlinks: { ".git/info/exclude": "/outside/exclude" },
  });

  const { discovery } = await discoverRepository({ root: "/repo", fs });

  assert.ok(discovery.files.some((file) => file.path === "excluded.txt"));
  assert.ok(
    discovery.diagnostics.some(
      (entry) =>
        entry.code === DISCOVERY_DIAGNOSTIC_CODES.SYMBOLIC_LINK_SKIPPED &&
        entry.file === ".git/info/exclude",
    ),
  );
});

test("unreadable entries and directories degrade to diagnostics", async () => {
  const fs = repo({
    files: {
      "unreadable-read.txt": "x\n",
      "private/secret.txt": "x\n",
    },
    unreadableFiles: ["unreadable.txt"],
    unreadableReads: ["unreadable-read.txt"],
    unreadableDirectories: ["private"],
    specialFiles: ["fifo"],
  });

  const { discovery } = await discoverRepository({ root: "/repo", fs });

  assert.equal(discovery.counters.errors, 2);
  assert.equal(discovery.counters.directoryErrors, 1);
  assert.equal(discovery.counters.unsupported, 1);

  const errorCodes = discovery.diagnostics
    .filter((entry) => entry.severity === "error")
    .map((entry) => entry.code);
  assert.ok(errorCodes.includes(DISCOVERY_DIAGNOSTIC_CODES.STAT_FAILED));
  assert.ok(errorCodes.includes(DISCOVERY_DIAGNOSTIC_CODES.READ_FAILED));
  assert.ok(
    errorCodes.includes(DISCOVERY_DIAGNOSTIC_CODES.DIRECTORY_READ_FAILED),
  );
  assert.ok(
    discovery.diagnostics.some(
      (entry) =>
        entry.code === DISCOVERY_DIAGNOSTIC_CODES.UNSUPPORTED_FILE_TYPE,
    ),
  );

  assert.deepEqual(
    discovery.skipped
      .filter((entry) => entry.reason === SKIP_REASONS.ERROR)
      .map((entry) => entry.path),
    ["unreadable-read.txt", "unreadable.txt"],
  );
});

test("an unreadable ignore file is reported and the scan continues", async () => {
  const fs = repo({
    files: {
      ".gitignore": "*.log\n",
      "a.log": "x\n",
    },
    unreadableReads: [".gitignore"],
  });

  const { discovery } = await discoverRepository({ root: "/repo", fs });

  assert.ok(discovery.files.some((file) => file.path === "a.log"));
  assert.ok(
    discovery.diagnostics.some(
      (entry) =>
        entry.code === DISCOVERY_DIAGNOSTIC_CODES.IGNORE_READ_FAILED &&
        entry.file === ".gitignore",
    ),
  );
});

test("an ignore file that cannot be inspected is reported and the scan continues", async () => {
  const fs = repo({
    files: {
      ".gitignore": "*.log\n",
      "a.log": "x\n",
    },
    unreadableFiles: [".gitignore"],
  });

  const { discovery } = await discoverRepository({ root: "/repo", fs });

  assert.ok(discovery.files.some((file) => file.path === "a.log"));
  assert.ok(
    discovery.diagnostics.some(
      (entry) =>
        entry.code === DISCOVERY_DIAGNOSTIC_CODES.IGNORE_READ_FAILED &&
        entry.file === ".gitignore",
    ),
  );
});

test("an info/exclude file that cannot be inspected is reported and the scan continues", async () => {
  const fs = repo({
    files: {
      ".git/info/exclude": "excluded.txt\n",
      "excluded.txt": "x\n",
      "included.txt": "y\n",
    },
    unreadableFiles: [".git/info/exclude"],
  });

  const { discovery } = await discoverRepository({ root: "/repo", fs });

  assert.ok(discovery.files.some((file) => file.path === "included.txt"));
  assert.ok(
    discovery.diagnostics.some(
      (entry) =>
        entry.code === DISCOVERY_DIAGNOSTIC_CODES.IGNORE_READ_FAILED &&
        entry.file === ".git/info/exclude",
    ),
  );
});

test("an invalid ignore pattern is data, not a crash", async () => {
  const fs = repo({
    files: {
      ".gitignore": "[abc\n",
      "other.txt": "x\n",
    },
  });

  const { discovery } = await discoverRepository({ root: "/repo", fs });

  assert.ok(discovery.files.some((file) => file.path === "other.txt"));
  assert.ok(
    discovery.diagnostics.some(
      (entry) => entry.code === "INVALID_IGNORE_PATTERN",
    ),
  );
});

test("Git info/exclude is honored", async () => {
  const fs = repo({
    files: {
      ".git/info/exclude": "excluded.txt\n",
      "excluded.txt": "x\n",
      "included.txt": "y\n",
    },
  });

  const { discovery } = await discoverRepository({ root: "/repo", fs });

  assert.deepEqual(
    discovery.files.map((file) => file.path),
    ["included.txt"],
  );
  assert.match(
    discovery.skipped.find((entry) => entry.path === "excluded.txt").detail,
    /\.git\/info\/exclude:1/,
  );
});

test("nested ignore files are scoped and negations work", async () => {
  const fs = repo({
    files: {
      "local.txt": "root\n",
      "sub/.gitignore": "*.log\n!keep.log\nlocal.txt\n",
      "sub/a.log": "x\n",
      "sub/keep.log": "y\n",
      "sub/local.txt": "z\n",
      "sub/keep.txt": "keep\n",
    },
  });

  const { discovery } = await discoverRepository({ root: "/repo", fs });

  assert.deepEqual(
    discovery.files.map((file) => file.path),
    ["local.txt", "sub/.gitignore", "sub/keep.log", "sub/keep.txt"],
  );
});

test("Git metadata is never included even when built-in ignores are disabled", async () => {
  const { discovery } = await discoverRepository({
    root: "/repo",
    fs: repo({ files: { "src/index.js": "x\n" } }),
    builtinIgnores: [],
  });

  assert.ok(!discovery.files.some((file) => file.path.startsWith(".git/")));
  assert.equal(discovery.counters.skippedGitEntries, 1);
});

test("a worktree .git file is resolved without including Git metadata", async () => {
  const fs = createMemoryFs({
    files: {
      ".git": "gitdir: /git/worktrees/wt\n",
      "/git/worktrees/wt/HEAD": "ref: refs/heads/feature\n",
      "/git/worktrees/wt/refs/heads/feature": `${HASH}\n`,
      "src/index.js": "x\n",
    },
  });

  const { discovery } = await discoverRepository({ root: "/repo", fs });

  assert.equal(discovery.repository.git.kind, "file");
  assert.equal(discovery.repository.git.branch, "feature");
  assert.equal(discovery.repository.git.head, HASH);
  assert.ok(discovery.files.some((file) => file.path === "src/index.js"));
  assert.ok(!discovery.files.some((file) => file.path.startsWith(".git")));
});

test("an invalid worktree pointer is reported and static analysis continues", async () => {
  const fs = createMemoryFs({
    files: {
      ".git": "not a pointer\n",
      "src/index.js": "x\n",
    },
  });

  const { discovery } = await discoverRepository({ root: "/repo", fs });

  assert.equal(discovery.repository.git.head, null);
  assert.ok(
    discovery.diagnostics.some((entry) => entry.code === "GIT_METADATA_INVALID"),
  );
  assert.ok(discovery.files.some((file) => file.path === "src/index.js"));
});

test("binary detection is bounded by the configured sniff length", async () => {
  const nulAtStart = repo({
    files: { "nul.bin": Buffer.from([0x00, 0x61]) },
  });
  const nulAfterFirst = repo({
    files: { "nul.bin": Buffer.from([0x61, 0x00]) },
  });

  const first = await discoverRepository({
    root: "/repo",
    fs: nulAtStart,
    limits: { maxFileBytes: 100, sniffBytes: 1 },
  });
  const second = await discoverRepository({
    root: "/repo",
    fs: nulAfterFirst,
    limits: { maxFileBytes: 100, sniffBytes: 1 },
  });
  const third = await discoverRepository({
    root: "/repo",
    fs: nulAfterFirst,
    limits: { maxFileBytes: 100, sniffBytes: 2 },
  });

  assert.deepEqual(first.discovery.files, []);
  assert.equal(first.discovery.skipped[0].reason, SKIP_REASONS.BINARY);
  assert.deepEqual(
    second.discovery.files.map((file) => file.path),
    ["nul.bin"],
  );
  assert.deepEqual(third.discovery.files, []);
  assert.equal(
    third.discovery.skipped[0].reason,
    SKIP_REASONS.BINARY,
  );
});

test("a UTF-16 BOM is classified as binary by the NUL heuristic", async () => {
  const fs = repo({
    files: { "utf16.txt": Buffer.from([0xff, 0xfe, 0x41, 0x00]) },
  });
  const { discovery } = await discoverRepository({ root: "/repo", fs });

  assert.deepEqual(discovery.files, []);
  assert.equal(discovery.skipped[0].reason, SKIP_REASONS.BINARY);
});

test("a secret file is skipped before any content read", async () => {
  const fs = repo({
    files: { ".env": "SECRET=1\n" },
    unreadableReads: [".env"],
  });
  const { discovery } = await discoverRepository({ root: "/repo", fs });

  assert.equal(discovery.counters.errors, 0);
  assert.equal(discovery.counters.skippedSecrets, 1);
  assert.equal(discovery.skipped[0].reason, SKIP_REASONS.SECRET);
});

test("an overlong path is skipped with an explicit diagnostic", async () => {
  const longName = `${"a".repeat(5000)}.txt`;
  const fs = repo({ files: { [longName]: "x\n" } });
  const { discovery } = await discoverRepository({ root: "/repo", fs });

  assert.equal(discovery.files.length, 0);
  assert.equal(discovery.skipped[0].reason, SKIP_REASONS.PATH_TOO_LONG);
  assert.ok(
    discovery.diagnostics.some(
      (entry) => entry.code === DISCOVERY_DIAGNOSTIC_CODES.PATH_TOO_LONG,
    ),
  );
});

test("a file name containing a backslash is skipped explicitly", async () => {
  const base = repo({ files: { "a.js": "x\n" } });
  const fileStat = {
    size: 1,
    isDirectory: () => false,
    isFile: () => true,
    isSymbolicLink: () => false,
  };
  const fs = {
    ...base,
    async readdir(path) {
      const names = await base.readdir(path);
      return path === "/repo" ? [...names, "bad\\name.txt"] : names;
    },
    async lstat(path) {
      if (String(path).includes("bad")) return fileStat;
      return base.lstat(path);
    },
  };

  const { discovery } = await discoverRepository({ root: "/repo", fs });

  assert.ok(
    discovery.skipped.some(
      (entry) => entry.reason === SKIP_REASONS.UNSUPPORTED_NAME,
    ),
  );
  assert.ok(
    discovery.diagnostics.some(
      (entry) =>
        entry.code === DISCOVERY_DIAGNOSTIC_CODES.UNSUPPORTED_FILE_NAME,
    ),
  );
});

test("invalid configuration is rejected with stable codes", async () => {
  await expectRepositoryError(
    discoverRepository({
      root: "/repo",
      fs: repo(),
      limits: { maxFileBytes: 0 },
    }),
    REPOSITORY_ERROR_CODES.INVALID_CONFIGURATION,
  );

  await expectRepositoryError(
    discoverRepository({
      root: "/repo",
      fs: repo(),
      limits: { sniffBytes: -1 },
    }),
    REPOSITORY_ERROR_CODES.INVALID_CONFIGURATION,
  );

  await expectRepositoryError(
    discoverRepository({
      root: "/repo",
      fs: repo(),
      followSymlinks: true,
    }),
    REPOSITORY_ERROR_CODES.INVALID_CONFIGURATION,
  );

  await expectRepositoryError(
    discoverRepository({
      root: "/repo",
      fs: repo(),
      builtinIgnores: ["["],
    }),
    REPOSITORY_ERROR_CODES.INVALID_CONFIGURATION,
  );

  await expectRepositoryError(
    discoverRepository({
      root: "/repo",
      fs: repo(),
      secretPatterns: ["["],
    }),
    REPOSITORY_ERROR_CODES.INVALID_CONFIGURATION,
  );

  await expectRepositoryError(
    discoverRepository({
      root: "/repo",
      fs: {},
    }),
    REPOSITORY_ERROR_CODES.INVALID_CONFIGURATION,
  );

  await expectRepositoryError(
    discoverRepository(null),
    REPOSITORY_ERROR_CODES.INVALID_CONFIGURATION,
  );
});

test("discovery is byte-identical across runs and directory orders", async () => {
  const files = {
    "src/a.js": "a\n",
    "src/b.js": "b\n",
    "README.md": "# readme\n",
    ".gitignore": "ignored/\n",
    "ignored/c.js": "c\n",
  };

  const first = await discoverRepository({
    root: "/repo",
    fs: repo({ files }),
  });
  const second = await discoverRepository({
    root: "/repo",
    fs: repo({ files }),
  });
  const reversed = await discoverRepository({
    root: "/repo",
    fs: repo({ files, readdirOrder: "reverse" }),
  });

  assert.deepEqual(first.discovery, second.discovery);
  assert.deepEqual(first.discovery, reversed.discovery);
  assert.equal(
    JSON.stringify(first.discovery),
    JSON.stringify(second.discovery),
  );
});

test("the root fingerprint changes when the included file set changes", async () => {
  const first = await discoverRepository({
    root: "/repo",
    fs: repo({ files: { "a.js": "a\n" } }),
  });
  const second = await discoverRepository({
    root: "/repo",
    fs: repo({ files: { "a.js": "a\n", "b.js": "b\n" } }),
  });

  assert.notEqual(
    first.discovery.repository.rootFingerprint,
    second.discovery.repository.rootFingerprint,
  );
});

test("diagnostics and skipped records are deterministically ordered", async () => {
  const fs = repo({
    files: {
      "z.txt": "z\n",
      "a.log": "a\n",
      ".gitignore": "*.log\n[bad\n",
    },
  });
  const { discovery } = await discoverRepository({ root: "/repo", fs });
  const codes = discovery.diagnostics.map((entry) => entry.code);

  assert.deepEqual(codes, [...codes].sort());
  assert.deepEqual(
    discovery.skipped.map((entry) => entry.path),
    [...discovery.skipped.map((entry) => entry.path)].sort(),
  );
});