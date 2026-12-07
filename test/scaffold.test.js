import assert from "node:assert/strict";
import { existsSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const root = new URL("../", import.meta.url);
const path = (relativePath) => fileURLToPath(new URL(relativePath, root));

const requiredFiles = [
  "AGENTS.md",
  "ROADMAP.md",
  "README.md",
  "package.json",
  "bin/cli.js",
  "src/core/README.md",
  "src/core/scanner/README.md",
  "src/core/git-miner/README.md",
  "src/core/parser/README.md",
  "src/core/graph/README.md",
  "src/core/metrics/README.md",
  "src/cli/README.md",
  "src/cli/server/README.md",
  "src/web/README.md",
  "src/web/src/README.md",
  "test/fixtures/README.md",
  "test/core/README.md",
];

test("foundation files and module folders exist", () => {
  for (const relativePath of requiredFiles) {
    assert.ok(existsSync(path(relativePath)), `missing ${relativePath}`);
  }
});

test("package metadata is honest and dependency-free", () => {
  const packageJson = JSON.parse(readFileSync(path("package.json"), "utf8"));

  assert.equal(packageJson.name, "code-atlas");
  assert.equal(packageJson.type, "module");
  assert.equal(packageJson.bin["code-atlas"], "./bin/cli.js");
  assert.equal(packageJson.engines.node, ">=20");
  assert.equal(packageJson.license, "MIT");
  assert.deepEqual(packageJson.dependencies, {});
  assert.deepEqual(packageJson.devDependencies, {});
  assert.equal(packageJson.scripts.test, "node test/setup.js && node --test test/**/*.test.js");
});

test("CLI entry point is present and executable", () => {
  const cliPath = path("bin/cli.js");
  assert.ok(statSync(cliPath).isFile());
  const source = readFileSync(cliPath, "utf8");
  assert.match(source, /^#!\/usr\/bin\/env node/);
});

test("roadmap contains six phases with open checkboxes", () => {
  const roadmap = readFileSync(path("ROADMAP.md"), "utf8");
  const phaseMatches = roadmap.match(/^## Phase [1-6] /gm) ?? [];

  assert.equal(phaseMatches.length, 6);
  assert.ok(roadmap.includes("[ ]"));
});