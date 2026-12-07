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

test("double dash treats the following token as the repository path", () => {
  const result = run("--", "--help");

  assert.equal(result.status, 1);
  assert.equal(result.stdout, "");
  assert.match(result.stderr, /INVALID_REPOSITORY: repository path does not exist/);
});

test("a repository argument runs analysis and emits a JSON metrics report", () => {
  const result = run(root);

  assert.equal(result.status, 0);
  assert.equal(result.stderr, "");

  const report = JSON.parse(result.stdout);
  assert.equal(report.schemaVersion, "1.0.0");
  assert.equal(typeof report.snapshotId, "string");
  assert.ok(report.snapshotId.length > 0);
  assert.ok(Array.isArray(report.metrics));
  assert.ok(report.metrics.length > 0);
  assert.ok(report.counters);
  assert.ok(Array.isArray(report.diagnostics));
  assert.equal(report.formulaVersions.metrics, "1.0.0");

  for (const metric of report.metrics) {
    assert.ok(typeof metric.id === "string" && metric.id.length > 0);
    assert.ok(typeof metric.label === "string" && metric.label.length > 0);
    assert.ok(
      metric.value === null ||
        typeof metric.value === "boolean" ||
        typeof metric.value === "number" ||
        typeof metric.value === "string",
    );
    assert.ok(typeof metric.unit === "string" && metric.unit.length > 0);
    assert.ok(typeof metric.source === "string" && metric.source.length > 0);
    assert.ok(typeof metric.explanation === "string" && metric.explanation.length > 0);
  }

  const { counters } = report;
  assert.equal(
    counters.discovered,
    counters.included + counters.ignored + counters.binary + counters.oversized + counters.errors,
  );

  assert.ok(!result.stdout.includes(root));
  assert.ok(!result.stdout.includes("/Users"));
  assert.ok(!result.stdout.includes("C:\\"));

  const ids = report.metrics.map((entry) => entry.id);
  for (let index = 1; index < ids.length; index += 1) {
    assert.ok(
      compareMetricIds(ids[index - 1], ids[index]) <= 0,
      `metrics out of order: ${ids[index - 1]} before ${ids[index]}`,
    );
  }
});

function compareMetricIds(a, b) {
  if (a < b) return -1;
  if (a > b) return 1;
  return 0;
}

test("repository analysis output is deterministic across runs", () => {
  const first = run(root);
  const second = run(root);

  assert.equal(first.status, 0);
  assert.equal(second.status, 0);
  assert.equal(first.stdout, second.stdout);
  assert.equal(first.stderr, second.stderr);
});

test("server options remain unimplemented and do not run analysis", () => {
  for (const args of [["--port", "4173"], ["--host", "127.0.0.1"], ["--no-open"]]) {
    const result = run(...args);

    assert.equal(result.status, 3);
    assert.equal(result.stdout, "");
    assert.match(result.stderr, /NOT_IMPLEMENTED: repository analysis is not available/);
  }
});

test("a missing repository fails with a stable error and non-zero exit", () => {
  const result = run("/nonexistent-code-atlas-repository");

  assert.equal(result.status, 1);
  assert.equal(result.stdout, "");
  assert.match(result.stderr, /INVALID_REPOSITORY/);
});