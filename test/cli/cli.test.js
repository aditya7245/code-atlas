import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { formatHelp, formatVersion } from "../../src/cli/arguments.js";

const root = fileURLToPath(new URL("../../", import.meta.url));
const fixtureScanBasic = fileURLToPath(new URL("../../test/fixtures/scan-basic", import.meta.url));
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

test("valid options with a repository start the local server instead of reporting unimplemented", async () => {
  const { spawn } = await import("node:child_process");
  const port = 4199;

  const child = spawn(process.execPath, [cliPath, "--port", String(port), "--host", "127.0.0.1", "--no-open", fixtureScanBasic], {
    cwd: root,
    stdio: ["ignore", "pipe", "pipe"],
  });

  let stderr = "";
  child.stderr.on("data", (chunk) => (stderr += chunk.toString()));

  // Give the server time to bind, then terminate it.
  await new Promise((resolve) => setTimeout(resolve, 600));
  child.kill();

  await new Promise((resolve) => child.on("exit", resolve));

  assert.ok(!stderr.includes("NOT_IMPLEMENTED"), `server should be implemented, got: ${stderr}`);
  assert.ok(stderr.includes("server listening on"), `server should bind, got: ${stderr}`);
});

test("server options without a repository are a usage error", () => {
  const result = run("--port", "8080");

  assert.equal(result.status, 1);
  assert.equal(result.stdout, "");
  assert.match(result.stderr, /INVALID_REPOSITORY: a repository path is required/);
});

test("--no-open without a repository is a usage error", () => {
  const result = run("--no-open");

  assert.equal(result.status, 1);
  assert.equal(result.stdout, "");
  assert.match(result.stderr, /INVALID_REPOSITORY: a repository path is required/);
});

test("double dash treats the following token as the repository path", () => {
  const result = run("--", "--help");

  assert.equal(result.status, 1);
  assert.equal(result.stdout, "");
  assert.match(result.stderr, /INVALID_REPOSITORY: repository path does not exist/);
});

test("a repository argument with --json emits a JSON metrics report", () => {
  const result = run("--json", fixtureScanBasic);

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

test("the default run emits a compact metrics table", () => {
  const result = run(fixtureScanBasic);

  assert.equal(result.status, 0);
  assert.equal(result.stderr, "");

  assert.ok(
    result.stdout.startsWith("CodeAtlas metrics (schema 1.0.0)"),
    `unexpected table header: ${result.stdout.slice(0, 80)}`,
  );
  assert.ok(result.stdout.includes("## Scanner and discovery metrics"));
  assert.ok(result.stdout.includes("## Line profiling metrics"));
  assert.ok(result.stdout.includes("## Complexity proxy metrics"));
  assert.ok(result.stdout.includes("## Cross-section derived metrics"));
  assert.ok(result.stdout.includes("scanner.files.included"));
  assert.ok(result.stdout.includes("profile.lines.total"));

  // No absolute machine paths leak into terminal output.
  assert.ok(!result.stdout.includes(fixtureScanBasic));
  assert.ok(!result.stdout.includes("/Users"));
  assert.ok(!result.stdout.includes("C:\\"));

  // Default output is deterministic across runs.
  const second = run(fixtureScanBasic);
  assert.equal(second.status, 0);
  assert.equal(result.stdout, second.stdout);
});

test("--json output is deterministic across runs", () => {
  const first = run("--json", fixtureScanBasic);
  const second = run("--json", fixtureScanBasic);

  assert.equal(first.status, 0);
  assert.equal(second.status, 0);
  assert.equal(first.stdout, second.stdout);

  const report = JSON.parse(first.stdout);
  assert.equal(report.schemaVersion, "1.0.0");
  assert.ok(Array.isArray(report.metrics));
  assert.ok(report.metrics.length > 0);
});

function compareMetricIds(a, b) {
  if (a < b) return -1;
  if (a > b) return 1;
  return 0;
}

test("repository analysis output is deterministic across runs", () => {
  const first = run(fixtureScanBasic);
  const second = run(fixtureScanBasic);

  assert.equal(first.status, 0);
  assert.equal(second.status, 0);
  assert.equal(first.stdout, second.stdout);
  assert.equal(first.stderr, second.stderr);
});

test("server options without a repository are usage errors, not unimplemented", () => {
  for (const args of [["--port", "4173"], ["--host", "127.0.0.1"], ["--no-open"]]) {
    const result = run(...args);

    assert.equal(result.status, 1);
    assert.equal(result.stdout, "");
    assert.match(result.stderr, /INVALID_REPOSITORY: a repository path is required/);
  }
});

test("a missing repository fails with a stable error and non-zero exit", () => {
  const result = run("/nonexistent-code-atlas-repository");

  assert.equal(result.status, 1);
  assert.equal(result.stdout, "");
  assert.match(result.stderr, /INVALID_REPOSITORY/);
});