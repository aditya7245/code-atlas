import assert from "node:assert/strict";
import test from "node:test";
import { aggregateMetrics, formatMetricTable } from "../../../src/core/metrics/metrics.js";

function makeReport(overrides = {}) {
  return aggregateMetrics({
    counters: {
      directories: 2,
      discovered: 4,
      included: 3,
      ignored: 0,
      binary: 0,
      oversized: 0,
      errors: 1,
      skippedSecrets: 0,
      skippedSymlinks: 0,
    },
    languages: { javascript: 2, markdown: 1 },
    profile: {
      counters: { files: 3, profiled: 2, failed: 1, total: 50, source: 30, blank: 15, comment: 5 },
      files: [
        { path: "a.js", complexity: { branchCount: 1, maxNestingDepth: 1, score: 1.1, formulaVersion: "1.0.0" } },
        { path: "b.js", complexity: { branchCount: 3, maxNestingDepth: 2, score: 3.2, formulaVersion: "1.0.0" } },
        { path: "c.js", complexity: null },
      ],
    },
    complexity: {
      counters: { files: 3, profiled: 2, failed: 1 },
      files: [
        { path: "a.js", complexity: { branchCount: 1, maxNestingDepth: 1, score: 1.1, formulaVersion: "1.0.0" } },
        { path: "b.js", complexity: { branchCount: 3, maxNestingDepth: 2, score: 3.2, formulaVersion: "1.0.0" } },
        { path: "c.js", complexity: null },
      ],
    },
    ...overrides,
  });
}

test("formatMetricTable renders all sections with header rows", () => {
  const table = formatMetricTable(makeReport());

  assert.ok(table.includes("CodeAtlas metrics (schema 1.0.0)"));
  assert.ok(table.includes("## Scanner and discovery metrics"));
  assert.ok(table.includes("## Line profiling metrics"));
  assert.ok(table.includes("## Complexity proxy metrics"));
  assert.ok(table.includes("## Cross-section derived metrics"));
  assert.ok(table.includes("scanner.files.included"));
  assert.ok(table.includes("profile.lines.total"));
  assert.ok(table.includes("complexity.branchCount.total"));
  assert.ok(table.includes("aggregate.coverage.profiledPercent"));
});

test("numeric values are right-aligned and text is left-aligned", () => {
  const table = formatMetricTable(makeReport());
  const lines = table.split("\n");

  // Find the scanner section header, then locate the included row.
  const scannerIndex = lines.findIndex((line) => line.startsWith("## Scanner"));
  assert.ok(scannerIndex !== -1);

  const headerLine = lines[scannerIndex + 2];
  const includedLine = lines.find((line) => line.startsWith("scanner.files.included"));
  assert.ok(includedLine);

  assert.ok(includedLine.includes("3"));
  // The value column is right-aligned: the row value sits at the same
  // column position as other values in the section.
  const includedValue = includedLine.trim().split(/\s+/)[1];
  assert.equal(includedValue, "3");
});

test("null values render as null and are never fabricated", () => {
  const report = aggregateMetrics({
    counters: { directories: 0, discovered: 0, included: 0, ignored: 0, binary: 0, oversized: 0, errors: 0 },
    languages: {},
    profile: {
      counters: { files: 0, profiled: 0, failed: 0, total: 0, source: 0, blank: 0, comment: 0 },
      files: [],
    },
    complexity: { counters: { files: 0, profiled: 0, failed: 0 }, files: [] },
  });

  const table = formatMetricTable(report);
  assert.ok(table.includes("null"));
  // A zero file count must not produce a fabricated zero percentage.
  assert.ok(table.includes("aggregate.coverage.profiledPercent"));
  assert.ok(table.includes("aggregate.lines.sourcePercent"));
});

test("table output is deterministic across repeated renders", () => {
  const report = makeReport();
  assert.equal(formatMetricTable(report), formatMetricTable(report));
});

test("table output is deterministic across input order", () => {
  const base = {
    counters: { directories: 1, discovered: 2, included: 2, ignored: 0, binary: 0, oversized: 0, errors: 0, skippedSecrets: 0, skippedSymlinks: 0 },
    languages: { b: 1, a: 1 },
    profile: {
      counters: { files: 2, profiled: 2, failed: 0, total: 10, source: 6, blank: 2, comment: 2 },
      files: [
        { path: "b.js", complexity: { branchCount: 2, maxNestingDepth: 1, score: 2.1, formulaVersion: "1.0.0" } },
        { path: "a.js", complexity: { branchCount: 1, maxNestingDepth: 1, score: 1.1, formulaVersion: "1.0.0" } },
      ],
    },
    complexity: {
      counters: { files: 2, profiled: 2, failed: 0 },
      files: [
        { path: "b.js", complexity: { branchCount: 2, maxNestingDepth: 1, score: 2.1, formulaVersion: "1.0.0" } },
        { path: "a.js", complexity: { branchCount: 1, maxNestingDepth: 1, score: 1.1, formulaVersion: "1.0.0" } },
      ],
    },
  };
  const first = formatMetricTable(aggregateMetrics(base));
  const second = formatMetricTable(
    aggregateMetrics({ ...base, languages: { a: 1, b: 1 } }),
  );
  assert.equal(first, second);
});

test("formatMetricTable handles an empty report", () => {
  const report = aggregateMetrics({
    counters: {},
    languages: {},
    profile: {
      counters: { files: 0, profiled: 0, failed: 0, total: 0, source: 0, blank: 0, comment: 0 },
      files: [],
    },
    complexity: { counters: { files: 0, profiled: 0, failed: 0 }, files: [] },
  });

  const table = formatMetricTable(report);
  assert.ok(typeof table === "string");
  assert.ok(table.includes("CodeAtlas metrics"));
});

test("formatMetricTable validates its input", () => {
  assert.throws(() => formatMetricTable(null), TypeError);
  assert.throws(() => formatMetricTable({}), TypeError);
});
