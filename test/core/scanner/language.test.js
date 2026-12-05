import assert from "node:assert/strict";
import test from "node:test";
import {
  EXTENSION_LANGUAGES,
  FILENAME_LANGUAGES,
  LANGUAGE_UNKNOWN,
  classifyFile,
} from "../../../src/core/scanner/language.js";

test("common extensions map to stable language identifiers", () => {
  const cases = [
    ["src/app.js", "javascript", "js"],
    ["src/app.mjs", "javascript", "mjs"],
    ["src/app.cjs", "javascript", "cjs"],
    ["src/App.tsx", "typescript", "tsx"],
    ["src/main.py", "python", "py"],
    ["src/main.c", "c", "c"],
    ["src/main.cpp", "cpp", "cpp"],
    ["src/Main.java", "java", "java"],
    ["src/main.go", "go", "go"],
    ["src/main.rs", "rust", "rs"],
    ["src/main.rb", "ruby", "rb"],
    ["src/index.php", "php", "php"],
    ["src/Program.cs", "csharp", "cs"],
    ["src/Main.kt", "kotlin", "kt"],
    ["src/main.swift", "swift", "swift"],
  ];

  for (const [path, language, extension] of cases) {
    assert.deepEqual(classifyFile(path), {
      path,
      extension,
      language,
    });
  }
});

test("uppercase extensions are lower-cased", () => {
  assert.equal(classifyFile("SRC/APP.JS").language, "javascript");
  assert.equal(classifyFile("SRC/APP.JS").extension, "js");
});

test("well-known filenames are classified before extensions", () => {
  assert.equal(classifyFile("Makefile").language, "makefile");
  assert.equal(classifyFile("makefile").language, "makefile");
  assert.equal(classifyFile("GNUmakefile").language, "makefile");
  assert.equal(classifyFile("Dockerfile").language, "dockerfile");
  assert.equal(classifyFile("CMakeLists.txt").language, "cmake");
  assert.equal(classifyFile("CMakeLists.txt").extension, "txt");
  assert.equal(classifyFile("Rakefile").language, "ruby");
});

test("dotfiles and extensionless names are unknown with an empty extension", () => {
  for (const path of [".gitignore", "README", "LICENSE", "Dockerfile.dev"]) {
    const result = classifyFile(path);
    assert.equal(result.language, LANGUAGE_UNKNOWN, path);
  }

  assert.equal(classifyFile(".gitignore").extension, "");
  assert.equal(classifyFile("README").extension, "");
  assert.equal(classifyFile("trailing.").extension, "");
});

test("multi-dot names use the final extension", () => {
  assert.equal(classifyFile("archive.tar.gz").extension, "gz");
  assert.equal(classifyFile("a.test.js").extension, "js");
  assert.equal(classifyFile("a.test.js").language, "javascript");
});

test("backslashes are normalized to POSIX separators", () => {
  assert.deepEqual(classifyFile("src\\app.js"), {
    path: "src/app.js",
    extension: "js",
    language: "javascript",
  });
});

test("invalid paths are rejected", () => {
  assert.throws(() => classifyFile("a/../b.js"), TypeError);
  assert.throws(() => classifyFile("a\u0000b.js"), TypeError);
  assert.throws(() => classifyFile(42), TypeError);
});

test("the language tables are immutable and non-empty", () => {
  assert.ok(Object.isFrozen(EXTENSION_LANGUAGES));
  assert.ok(Object.isFrozen(FILENAME_LANGUAGES));
  assert.ok(Object.keys(EXTENSION_LANGUAGES).length > 20);
});