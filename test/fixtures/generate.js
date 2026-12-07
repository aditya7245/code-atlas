/**
 * Deterministic fixture repository generator for CodeAtlas tests.
 *
 * Creates real Git repositories with fixed authors, timestamps, and messages.
 * Run with: node test/fixtures/generate.js
 *
 * This script is deterministic: same Node version produces byte-identical repos.
 */

import { mkdirSync, writeFileSync, rmSync, existsSync, cpSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { resolve, join } from "node:path";

const FIXTURE_ROOT = resolve("test/fixtures");
const FIXED_AUTHOR = "CodeAtlas Fixture <fixture@codeatlas.local>";
const FIXED_DATE = "2024-01-15T12:00:00+00:00";

function runGit(repoPath, args, env = {}) {
  const result = spawnSync("git", args, {
    cwd: repoPath,
    env: {
      ...process.env,
      GIT_AUTHOR_NAME: "CodeAtlas Fixture",
      GIT_AUTHOR_EMAIL: "fixture@codeatlas.local",
      GIT_COMMITTER_NAME: "CodeAtlas Fixture",
      GIT_COMMITTER_EMAIL: "fixture@codeatlas.local",
      GIT_AUTHOR_DATE: FIXED_DATE,
      GIT_COMMITTER_DATE: FIXED_DATE,
      ...env,
    },
    encoding: "utf8",
  });
  if (result.status !== 0) {
    throw new Error(`git ${args.join(" ")} failed: ${result.stderr}`);
  }
  return result;
}

function initRepo(name) {
  const repoPath = join(FIXTURE_ROOT, name);
  if (existsSync(repoPath)) {
    rmSync(repoPath, { recursive: true, force: true });
  }
  mkdirSync(repoPath, { recursive: true });
  runGit(repoPath, ["init"]);
  runGit(repoPath, ["config", "user.name", "CodeAtlas Fixture"]);
  runGit(repoPath, ["config", "user.email", "fixture@codeatlas.local"]);
  runGit(repoPath, ["commit", "--allow-empty", "-m", "Initial commit"]);
  return repoPath;
}

function writeFile(repoPath, relPath, content) {
  const fullPath = join(repoPath, relPath);
  mkdirSync(resolve(fullPath, ".."), { recursive: true });
  writeFileSync(fullPath, content);
}

function commitAll(repoPath, message) {
  runGit(repoPath, ["add", "-A"]);
  runGit(repoPath, ["commit", "-m", message]);
}

/**
 * Fixture 1: scan-basic
 * Basic repository with various file types and languages for scanner testing.
 */
function createScanBasic() {
  const repoPath = initRepo("scan-basic");

  writeFile(repoPath, "src/index.js", `export function greet(name) {
  return "Hello, " + name + "!";
}

export const VERSION = "1.0.0";
`);

  writeFile(repoPath, "src/utils.ts", `export function add(a: number, b: number): number {
  return a + b;
}

export interface User {
  id: string;
  name: string;
}
`);

  writeFile(repoPath, "src/helpers.py", `def multiply(x, y):
    """Multiply two numbers."""
    return x * y

class Calculator:
    def add(self, a, b):
        return a + b
`);

  writeFile(repoPath, "src/main.go", `package main

import "fmt"

func main() {
    fmt.Println("Hello, World!")
}

func Add(a, b int) int {
    return a + b
}
`);

  writeFile(repoPath, "src/Calculate.java", `public class Calculate {
    public static int add(int a, int b) {
        return a + b;
    }

    public static void main(String[] args) {
        System.out.println(add(1, 2));
    }
}
`);

  writeFile(repoPath, "include/calculate.h", `#ifndef CALCULATE_H
#define CALCULATE_H

int add(int a, int b);

#endif
`);

  writeFile(repoPath, "src/calculate.c", `#include "calculate.h"

int add(int a, int b) {
    return a + b;
}
`);

  writeFile(repoPath, "README.md", `# Scan Basic Fixture

A simple multi-language repository for scanner testing.
`);

  writeFile(repoPath, "Makefile", `all:
\techo "Building..."

test:
\techo "Testing..."
`);

  writeFile(repoPath, "package.json", `{
  "name": "scan-basic",
  "version": "1.0.0",
  "description": "Fixture for scanner tests",
  "main": "src/index.js"
}
`);

  writeFile(repoPath, "Cargo.toml", `[package]
name = "scan-basic"
version = "1.0.0"
edition = "2021"
`);

  writeFile(repoPath, ".gitignore", `node_modules/
dist/
*.log
.env
`);

  writeFile(repoPath, "src/.gitignore", `*.tmp
`);

  writeFile(repoPath, "src/config.env.example", `# Example config
API_KEY=example
`);

  commitAll(repoPath, "Add basic multi-language source files");
}

/**
 * Fixture 2: ignore-patterns
 * Repository with complex .gitignore patterns for ignore matcher testing.
 */
function createIgnorePatterns() {
  const repoPath = initRepo("ignore-patterns");

  writeFile(repoPath, "src/main.js", `console.log("main");`);
  writeFile(repoPath, "src/util.js", `export const x = 1;`);
  writeFile(repoPath, "tests/test_main.js", `import { x } from "../src/util.js";`);
  writeFile(repoPath, "tests/fixture.tmp", `temporary test data`);
  writeFile(repoPath, "build/output.js", `// compiled output`);
  writeFile(repoPath, "dist/bundle.js", `// distribution bundle`);
  writeFile(repoPath, "docs/guide.md", `# Guide`);
  writeFile(repoPath, "docs/draft.md", `# Draft`);
  writeFile(repoPath, "logs/app.log", `2024-01-01 INFO started`);
  writeFile(repoPath, "logs/debug.log", `2024-01-01 DEBUG detail`);
  writeFile(repoPath, "config/local.json", `{"debug": true}`);
  writeFile(repoPath, "config/production.json", `{"debug": false}`);
  writeFile(repoPath, ".env.local", `SECRET=local`);
  writeFile(repoPath, "vendor/library.js", `// third party`);
  writeFile(repoPath, "keep.me", `important`);
  writeFile(repoPath, "subdir/ignore.me", `should be ignored`);
  writeFile(repoPath, "subdir/keep.me", `should be kept`);
  writeFile(repoPath, "subdir/.gitignore", `ignore.me\n!keep.me\n`);
  writeFile(repoPath, "empty.txt", ``);

  // Root .gitignore with various patterns
  writeFile(repoPath, ".gitignore", `# Comments are ignored
*.log
build/
dist/
*.tmp
.env*
!config/production.json
vendor/
/keep.me
subdir/ignore.me
`);

  commitAll(repoPath, "Add files with complex ignore patterns");
}

/**
 * Fixture 3: binary-files
 * Repository with binary files, NUL bytes, UTF-16 BOM for binary detection testing.
 */
function createBinaryFiles() {
  const repoPath = initRepo("binary-files");

  // Text files (should be included)
  writeFile(repoPath, "src/main.js", `console.log("text file");`);
  writeFile(repoPath, "README.md", `# Binary Files Fixture`);
  writeFile(repoPath, "empty.txt", ``);

  // Binary file with NUL byte at start
  const nulAtStart = Buffer.from([0x00, 0x61, 0x62, 0x63]); // \0abc
  writeFile(repoPath, "binary/nul_at_start.bin", nulAtStart);

  // Binary file with NUL byte in middle
  const nulInMiddle = Buffer.from([0x61, 0x62, 0x00, 0x63, 0x64]); // ab\0cd
  writeFile(repoPath, "binary/nul_in_middle.bin", nulInMiddle);

  // Binary file with NUL byte at end
  const nulAtEnd = Buffer.from([0x61, 0x62, 0x63, 0x00]); // abc\0
  writeFile(repoPath, "binary/nul_at_end.bin", nulAtEnd);

  // UTF-16 LE with BOM (contains NUL bytes)
  const utf16le = Buffer.from([0xff, 0xfe, 0x41, 0x00, 0x42, 0x00]); // BOM + "AB"
  writeFile(repoPath, "binary/utf16le.txt", utf16le);

  // UTF-16 BE with BOM
  const utf16be = Buffer.from([0xfe, 0xff, 0x00, 0x41, 0x00, 0x42]); // BOM + "AB"
  writeFile(repoPath, "binary/utf16be.txt", utf16be);

  // PNG-like binary (magic bytes)
  const pngLike = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  writeFile(repoPath, "binary/image.png", pngLike);

  // JPEG-like binary
  const jpegLike = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46]);
  writeFile(repoPath, "binary/photo.jpg", jpegLike);

  // ELF-like binary
  const elfLike = Buffer.from([0x7f, 0x45, 0x4c, 0x46, 0x02, 0x01, 0x01, 0x00]);
  writeFile(repoPath, "binary/binary", elfLike);

  // Large text file (for oversized testing with small limit)
  const largeText = "x".repeat(10000);
  writeFile(repoPath, "large/big.txt", largeText);

  writeFile(repoPath, ".gitignore", `*.bin
large/
`);

  commitAll(repoPath, "Add binary and text files for detection testing");
}

/**
 * Fixture 4: loc-cases
 * Repository with various line counting scenarios for LOC profiler testing.
 */
function createLocCases() {
  const repoPath = initRepo("loc-cases");

  // JavaScript with various comment styles
  writeFile(repoPath, "src/js/comments.js", `// Single line comment
/* Block comment */
const x = 1; // Inline comment
const y = 2;
/*
 * Multi-line
 * block comment
 */
function foo() {
  // Comment inside function
  return "hello"; /* another comment */
}
`);

  // Python with # comments
  writeFile(repoPath, "src/py/comments.py", `# Single line comment
x = 1  # Inline comment
y = 2

"""
Multi-line string (docstring)
not a comment in Python
"""

def foo():
    # Comment inside function
    return "hello"
`);

  // C with /* */ comments
  writeFile(repoPath, "src/c/comments.c", `/* File header comment */
#include <stdio.h>

/* Function comment */
int add(int a, int b) {
    // C++ style comment (not standard C but common)
    return a + b; /* inline */
}

/*
 * Multi-line
 * block comment
 */
int main() {
    return 0;
}
`);

  // File with blank lines
  writeFile(repoPath, "src/blank.js", `const a = 1;


const b = 2;


const c = 3;
`);

  // Empty file
  writeFile(repoPath, "src/empty.js", ``);

  // File with only comments
  writeFile(repoPath, "src/only-comments.js", `// Comment 1
// Comment 2
/* Comment 3 */
`);

  // File with mixed line endings
  writeFileSync(join(repoPath, "src/crlf.js"), "const a = 1;\r\nconst b = 2;\r\n");
  writeFileSync(join(repoPath, "src/cr.js"), "const a = 1;\rconst b = 2;\r");

  // File with UTF-8 BOM
  const bomContent = Buffer.from([0xef, 0xbb, 0xbf]); // UTF-8 BOM
  writeFileSync(join(repoPath, "src/bom.js"), Buffer.concat([bomContent, Buffer.from("// BOM file\nconst x = 1;\n")]));

  // File with unterminated block comment
  writeFile(repoPath, "src/unterminated.js", `/* This block comment is never closed
const x = 1;
`);

  // File with strings containing comment-like content
  writeFile(repoPath, "src/strings.js", `const url = "http://example.com"; // not a comment
const regex = /\\/\\/.*$/; // not a comment
const template = \`// not a comment\`;
const json = '{"key": "// not comment"}';
`);

  // Large file for performance testing
  const largeJs = Array(1000).fill(0).map((_, i) => `const line${i} = ${i};`).join("\n");
  writeFile(repoPath, "src/large.js", largeJs);

  writeFile(repoPath, ".gitignore", `*.log
node_modules/
`);

  commitAll(repoPath, "Add LOC test cases for various languages and edge cases");
}

/**
 * Fixture 5: symlink-cases
 * Repository with various symlink scenarios for symlink policy testing.
 */
function createSymlinkCases() {
  const repoPath = initRepo("symlink-cases");

  writeFile(repoPath, "src/main.js", `console.log("real file");`);
  writeFile(repoPath, "src/util.js", `export const x = 1;`);
  writeFile(repoPath, "README.md", `# Symlink Cases`);

  // Create symlinks using git (portable)
  const symlinkDir = join(repoPath, "links");
  mkdirSync(symlinkDir, { recursive: true });

  // File symlink to existing file
  runGit(repoPath, ["config", "core.symlinks", "true"]);
  spawnSync("ln", ["-s", "../src/main.js", "links/main_link.js"], { cwd: repoPath });

  // Directory symlink
  spawnSync("ln", ["-s", "../src", "links/src_link"], { cwd: repoPath });

  // Broken symlink
  spawnSync("ln", ["-s", "nonexistent.js", "links/broken.js"], { cwd: repoPath });

  // Symlink to outside (escape attempt) - create outside file first
  const outsideDir = join(repoPath, "..", "outside_fixture");
  if (!existsSync(outsideDir)) {
    mkdirSync(outsideDir, { recursive: true });
  }
  writeFileSync(join(outsideDir, "secret.txt"), "outside secret");
  spawnSync("ln", ["-s", "../../outside_fixture/secret.txt", "links/escape.txt"], { cwd: repoPath });

  // Self-referential symlink (loop)
  spawnSync("ln", ["-s", "loop", "links/loop"], { cwd: repoPath });

  writeFile(repoPath, ".gitignore", ``);

  commitAll(repoPath, "Add symlink test cases");
}

/**
 * Fixture 6: secret-files
 * Repository with secret-like files that should be skipped by name policy.
 */
function createSecretFiles() {
  const repoPath = initRepo("secret-files");

  writeFile(repoPath, "src/main.js", `console.log("app");`);
  writeFile(repoPath, ".env", `SECRET=real-secret`);
  writeFile(repoPath, ".env.local", `LOCAL_SECRET=local`);
  writeFile(repoPath, ".env.production", `PROD_SECRET=prod`);
  writeFile(repoPath, "config/secrets.yaml", `api_key: "secret"`);
  writeFile(repoPath, "config/.secrets.json", `{"token": "secret"}`);
  writeFile(repoPath, "id_rsa", `-----BEGIN RSA PRIVATE KEY-----`);
  writeFile(repoPath, "id_rsa.pub", `ssh-rsa AAAA...`);
  writeFile(repoPath, ".aws/credentials", `[default]\naws_secret_access_key = secret`);
  writeFile(repoPath, ".npmrc", `//registry.npmjs.org/:_authToken=secret`);
  writeFile(repoPath, "docker-compose.yml", `services:\n  app:\n    environment:\n      - SECRET=value`);
  writeFile(repoPath, ".env.example", `SECRET=example`); // Should be skipped by default policy

  writeFile(repoPath, ".gitignore", ``);

  commitAll(repoPath, "Add secret-like files for name-based skipping");
}

/**
 * Fixture 7: git-metadata
 * Repository with various Git metadata scenarios (worktree, tags, etc.)
 */
function createGitMetadata() {
  const repoPath = initRepo("git-metadata");

  writeFile(repoPath, "src/main.js", `console.log("v1");`);
  commitAll(repoPath, "Initial version");

  writeFileSync(join(repoPath, "src/main.js"), `console.log("v2");`);
  commitAll(repoPath, "Update to v2");

  writeFileSync(join(repoPath, "src/main.js"), `console.log("v3");`);
  commitAll(repoPath, "Update to v3");

  // Create a tag
  runGit(repoPath, ["tag", "v1.0.0", "HEAD~2"]);
  runGit(repoPath, ["tag", "v2.0.0", "HEAD~1"]);
  runGit(repoPath, ["tag", "v3.0.0", "HEAD"]);

  // Create a branch
  runGit(repoPath, ["branch", "feature-branch"]);
  runGit(repoPath, ["checkout", "feature-branch"]);
  writeFileSync(join(repoPath, "src/feature.js"), `export const feature = true;`);
  commitAll(repoPath, "Add feature");
  runGit(repoPath, ["checkout", "main"]);

  writeFile(repoPath, ".gitignore", ``);

  commitAll(repoPath, "Final commit on main");
}

/**
 * Main: generate all fixtures
 */
function main() {
  console.log("Generating deterministic fixture repositories...");

  if (!existsSync(FIXTURE_ROOT)) {
    mkdirSync(FIXTURE_ROOT, { recursive: true });
  }

  createScanBasic();
  console.log("✓ scan-basic");

  createIgnorePatterns();
  console.log("✓ ignore-patterns");

  createBinaryFiles();
  console.log("✓ binary-files");

  createLocCases();
  console.log("✓ loc-cases");

  createSymlinkCases();
  console.log("✓ symlink-cases");

  createSecretFiles();
  console.log("✓ secret-files");

  createGitMetadata();
  console.log("✓ git-metadata");

  console.log("\nAll fixtures generated at:", FIXTURE_ROOT);
}

main();