import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { formatHelp, formatVersion } from "../../src/cli/arguments.js";

const root = fileURLToPath(new URL("../../", import.meta.url));
const cliPath = fileURLToPath(new URL("../../bin/cli.js", import.meta.url));
const packageJson = JSON.parse(
  readFileSync(new URL("../../package.json", import.meta.url), "utf8"),
);

function run(...args) {
  return spawnSync(process.execPath, [cliPath, ...args], {
    cwd: root,
    encoding: "utf8",
  });
}

test("no arguments prints help and exits successfully", () => {
  const result = run();

  assert.equal(result.status, 0);
  assert.equal(result.stderr, "");
  assert.equal(result.stdout, formatHelp(packageJson));
});

test("--help and -h print help to stdout", () => {
  for (const flag of ["--help", "-h"]) {
    const result = run(flag);

    assert.equal(result.status, 0);
    assert.equal(result.stderr, "");
    assert.equal(result.stdout, formatHelp(packageJson));
  }
});

test("help short-circuits invalid options", () => {
  const result = run("--port", "nope", "--help");

  assert.equal(result.status, 0);
  assert.equal(result.stderr, "");
  assert.equal(result.stdout, formatHelp(packageJson));
});

test("--version, -v, and version print the installed version", () => {
  for (const flag of ["--version", "-v", "version"]) {
    const result = run(flag);

    assert.equal(result.status, 0);
    assert.equal(result.stderr, "");
    assert.equal(result.stdout, formatVersion(packageJson));
  }
});

test("unknown options fail with a usage error on stderr", () => {
  const result = run("--not-real");

  assert.equal(result.status, 1);
  assert.equal(result.stdout, "");
  assert.match(result.stderr, /UNKNOWN_OPTION: unknown option "--not-real"/);
  assert.match(result.stderr, /Run `code-atlas --help` for usage\./);
});

test("invalid ports fail with a stable usage code", () => {
  const result = run("--port=70000");

  assert.equal(result.status, 1);
  assert.equal(result.stdout, "");
  assert.match(result.stderr, /INVALID_PORT: invalid port "70000"/);
  assert.match(result.stderr, /expected an integer from 0 to 65535/);
});

test("invalid hosts fail with a stable usage code", () => {
  const result = run("--host", "bad host");

  assert.equal(result.status, 1);
  assert.equal(result.stdout, "");
  assert.match(result.stderr, /INVALID_HOST: invalid host "bad host"/);
});

test("a second repository is rejected", () => {
  const result = run("one", "two");

  assert.equal(result.status, 1);
  assert.equal(result.stdout, "");
  assert.match(result.stderr, /UNEXPECTED_ARGUMENT: unexpected argument "two"/);
});

test("valid options reach the command boundary without pretending to analyze", () => {
  const result = run("--port", "0", "--host", "127.0.0.1", "--no-open", ".");

  assert.equal(result.status, 3);
  assert.equal(result.stdout, "");
  assert.match(result.stderr, /NOT_IMPLEMENTED: repository analysis is not available/);
  assert.match(result.stderr, /Run `code-atlas --help` for usage\./);
});

test("double dash preserves option-looking repository paths", () => {
  const result = run("--", "--help");

  assert.equal(result.status, 3);
  assert.equal(result.stdout, "");
  assert.match(result.stderr, /NOT_IMPLEMENTED/);
});