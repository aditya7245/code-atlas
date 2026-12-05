import assert from "node:assert/strict";
import test from "node:test";
import {
  GIT_METADATA_CODES,
  readGitMetadata,
} from "../../../src/core/scanner/git-metadata.js";
import { createMemoryFs } from "./memory-fs.js";

const HASH = "0123456789abcdef0123456789abcdef01234567";
const HASH2 = "89abcdef0123456789abcdef0123456789abcdef";

function directoryFs({
  head = `ref: refs/heads/main\n`,
  ref = `${HASH}\n`,
  packed = null,
  extra = {},
} = {}) {
  const files = {
    ".git/HEAD": head,
    ...extra,
  };
  if (ref !== null) files[".git/refs/heads/main"] = ref;
  if (packed !== null) files[".git/packed-refs"] = packed;
  return createMemoryFs({ files });
}

test("a symbolic HEAD resolves through a loose ref", async () => {
  const fs = directoryFs();
  const result = await readGitMetadata({
    gitPath: "/repo/.git",
    kind: "directory",
    fs,
  });

  assert.deepEqual(result, {
    kind: "directory",
    head: HASH,
    branch: "main",
    diagnostics: [],
  });
});

test("a symbolic HEAD falls back to packed-refs", async () => {
  const fs = directoryFs({
    ref: null,
    packed: `# pack-refs with: peeled fully-peeled sorted \n${HASH2} refs/heads/main\n^${HASH}\n`,
  });
  const result = await readGitMetadata({
    gitPath: "/repo/.git",
    kind: "directory",
    fs,
  });

  assert.equal(result.head, HASH2);
  assert.equal(result.branch, "main");
  assert.deepEqual(result.diagnostics, []);
});

test("a detached HEAD reports a hash and no branch", async () => {
  const fs = directoryFs({ head: `${HASH}\n`, ref: null });
  const result = await readGitMetadata({
    gitPath: "/repo/.git",
    kind: "directory",
    fs,
  });

  assert.equal(result.head, HASH);
  assert.equal(result.branch, null);
  assert.deepEqual(result.diagnostics, []);
});

test("an unborn branch reports an unresolved ref as data", async () => {
  const fs = directoryFs({ ref: null });
  const result = await readGitMetadata({
    gitPath: "/repo/.git",
    kind: "directory",
    fs,
  });

  assert.equal(result.head, null);
  assert.equal(result.branch, "main");
  assert.equal(result.diagnostics.length, 1);
  assert.equal(result.diagnostics[0].code, GIT_METADATA_CODES.REF_UNRESOLVED);
});

test("a malformed HEAD is reported without throwing", async () => {
  const fs = directoryFs({ head: "not a ref\n", ref: null });
  const result = await readGitMetadata({
    gitPath: "/repo/.git",
    kind: "directory",
    fs,
  });

  assert.equal(result.head, null);
  assert.equal(result.branch, null);
  assert.equal(result.diagnostics[0].code, GIT_METADATA_CODES.INVALID);
});

test("a missing HEAD is reported without throwing", async () => {
  const fs = createMemoryFs({ files: {} });
  const result = await readGitMetadata({
    gitPath: "/repo/.git",
    kind: "directory",
    fs,
  });

  assert.equal(result.head, null);
  assert.equal(result.diagnostics[0].code, GIT_METADATA_CODES.INVALID);
});

test("an uppercase detached hash is normalized to lower case", async () => {
  const fs = directoryFs({
    head: `${HASH.toUpperCase()}\n`,
    ref: null,
  });
  const result = await readGitMetadata({
    gitPath: "/repo/.git",
    kind: "directory",
    fs,
  });

  assert.equal(result.head, HASH);
});

test("a 64-character commit hash is accepted", async () => {
  const longHash = "a".repeat(64);
  const fs = directoryFs({ head: `${longHash}\n`, ref: null });
  const result = await readGitMetadata({
    gitPath: "/repo/.git",
    kind: "directory",
    fs,
  });

  assert.equal(result.head, longHash);
});

test("a HEAD ref that escapes the Git directory is rejected", async () => {
  const fs = directoryFs({
    head: "ref: refs/heads/../../outside\n",
    ref: null,
    extra: { "/outside": `${HASH}\n` },
  });
  const result = await readGitMetadata({
    gitPath: "/repo/.git",
    kind: "directory",
    fs,
  });

  assert.equal(result.head, null);
  assert.equal(result.diagnostics[0].code, GIT_METADATA_CODES.INVALID);
});

test("a HEAD ref containing a backslash is rejected", async () => {
  const fs = directoryFs({
    head: "ref: refs/heads/..\\..\\outside\n",
    ref: null,
  });
  const result = await readGitMetadata({
    gitPath: "/repo/.git",
    kind: "directory",
    fs,
  });

  assert.equal(result.head, null);
  assert.equal(result.diagnostics[0].code, GIT_METADATA_CODES.INVALID);
});

test("a HEAD ref containing a dot segment is rejected", async () => {
  const fs = directoryFs({
    head: "ref: refs/heads/./main\n",
    ref: null,
  });
  const result = await readGitMetadata({
    gitPath: "/repo/.git",
    kind: "directory",
    fs,
  });

  assert.equal(result.head, null);
  assert.equal(result.diagnostics[0].code, GIT_METADATA_CODES.INVALID);
});

test("a worktree .git file resolves its gitdir pointer", async () => {
  const fs = createMemoryFs({
    files: {
      ".git": "gitdir: /git/worktrees/wt\n",
      "/git/worktrees/wt/HEAD": "ref: refs/heads/feature\n",
      "/git/worktrees/wt/refs/heads/feature": `${HASH2}\n`,
    },
  });
  const result = await readGitMetadata({
    gitPath: "/repo/.git",
    kind: "file",
    fs,
  });

  assert.deepEqual(result, {
    kind: "file",
    head: HASH2,
    branch: "feature",
    diagnostics: [],
  });
});

test("a worktree .git file without a gitdir pointer is reported", async () => {
  const fs = createMemoryFs({
    files: { ".git": "this is not a worktree pointer\n" },
  });
  const result = await readGitMetadata({
    gitPath: "/repo/.git",
    kind: "file",
    fs,
  });

  assert.equal(result.head, null);
  assert.equal(result.diagnostics[0].code, GIT_METADATA_CODES.INVALID);
});

test("a worktree gitdir that does not exist is reported", async () => {
  const fs = createMemoryFs({
    files: { ".git": "gitdir: /git/missing\n" },
  });
  const result = await readGitMetadata({
    gitPath: "/repo/.git",
    kind: "file",
    fs,
  });

  assert.equal(result.head, null);
  assert.equal(result.diagnostics[0].code, GIT_METADATA_CODES.INVALID);
});

test("a worktree gitdir that is not a directory is reported", async () => {
  const fs = createMemoryFs({
    files: {
      ".git": "gitdir: /git/not-a-dir\n",
      "/git/not-a-dir": "plain file\n",
    },
  });
  const result = await readGitMetadata({
    gitPath: "/repo/.git",
    kind: "file",
    fs,
  });

  assert.equal(result.head, null);
  assert.equal(result.diagnostics[0].code, GIT_METADATA_CODES.INVALID);
});