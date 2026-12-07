import assert from "node:assert/strict";
import { readFileSync, statSync } from "node:fs";
import test from "node:test";
import { fileURLToPath } from "node:url";

const root = new URL("../", import.meta.url);
const read = (relativePath) =>
  readFileSync(fileURLToPath(new URL(relativePath, root)), "utf8");
const packageJson = JSON.parse(read("package.json"));

test("package identity and description are complete", () => {
  assert.equal(packageJson.name, "code-atlas");
  assert.equal(packageJson.version, "0.1.0");
  assert.equal(
    packageJson.description,
    "Local-first Git codebase architecture, dependency, and hotspot visualizer.",
  );
  assert.equal(packageJson.license, "MIT");
  assert.equal(packageJson.private, true);
});

test("package uses ESM and declares a supported Node range", () => {
  assert.equal(packageJson.type, "module");
  assert.equal(packageJson.engines.node, ">=20");
});

test("repository metadata points at origin", () => {
  assert.equal(packageJson.repository.type, "git");
  assert.equal(
    packageJson.repository.url,
    "git+https://github.com/aditya7245/code-atlas.git",
  );
  assert.equal(
    packageJson.bugs.url,
    "https://github.com/aditya7245/code-atlas/issues",
  );
  assert.equal(
    packageJson.homepage,
    "https://github.com/aditya7245/code-atlas#readme",
  );
});

test("bin mapping targets an executable CLI entry point", () => {
  assert.deepEqual(packageJson.bin, { "code-atlas": "./bin/cli.js" });

  const cliPath = fileURLToPath(new URL("bin/cli.js", root));
  assert.ok(statSync(cliPath).isFile());
  assert.match(readFileSync(cliPath, "utf8"), /^#!\/usr\/bin\/env node/);
});

test("published files are limited to runtime code and the README", () => {
  assert.deepEqual(packageJson.files, ["bin", "src", "README.md"]);
  assert.ok(!packageJson.files.includes("test"));
  assert.ok(!packageJson.files.includes("AGENTS.md"));
  assert.ok(!packageJson.files.includes("ROADMAP.md"));
});

test("scripts expose the required local workflows", () => {
  assert.equal(packageJson.scripts.start, "node bin/cli.js");
  assert.equal(packageJson.scripts.test, "node test/setup.js && node --test test/**/*.test.js");
  assert.equal(packageJson.scripts["test:watch"], "node --test --watch test/**/*.test.js");
});

test("package has no runtime or development dependencies", () => {
  assert.deepEqual(packageJson.dependencies, {});
  assert.deepEqual(packageJson.devDependencies, {});
});