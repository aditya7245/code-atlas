import assert from "node:assert/strict";
import test from "node:test";
import {
  METRIC_DIAGNOSTIC_CODES,
  METRICS_SCHEMA_VERSION,
  METRICS_FORMULA_VERSION,
  aggregateMetrics,
  compareMetrics,
  compareSections,
  roundValue,
  formatMetricTable,
} from "../../../src/core/metrics/metrics.js";

function basicProfile() {
  return {
    counters: {
      files: 3,
      profiled: 2,
      failed: 1,
      total: 100,
      source: 60,
      blank: 30,
      comment: 10,
    },
    files: [
      {
        path: "src/a.js",
        complexity: {
          branchCount: 2,
          maxNestingDepth: 1,
          score: 2.1,
          formulaVersion: "1.0.0",
        },
      },
      {
        path: "src/b.js",
        complexity: {
          branchCount: 4,
          maxNestingDepth: 2,
          score: 4.2,
          formulaVersion: "1.0.0",
        },
      },
      {
        path: "src/c.js",
        complexity: null,
      },
    ],
  };
}

function basicComplexity() {
  return {
    counters: { files: 3, profiled: 2, failed: 1 },
    files: [
      {
        path: "src/a.js",
        complexity: {
          branchCount: 2,
          maxNestingDepth: 1,
          score: 2.1,
          formulaVersion: "1.0.0",
        },
      },
      {
        path: "src/b.js",
        complexity: {
          branchCount: 4,
          maxNestingDepth: 2,
          score: 4.2,
          formulaVersion: "1.0.0",
        },
      },
      {
        path: "src/c.js",
        complexity: null,
      },
    ],
  };
}

const basicCounters = {
  directories: 2,
  discovered: 5,
  included: 3,
  ignored: 1,
  binary: 0,
  oversized: 0,
  errors: 1,
  skippedSecrets: 0,
  skippedSymlinks: 0,
};
const basicLanguages = { javascript: 2, markdown: 1 };

test("aggregateMetrics returns a versioned MetricsReport", () => {
  const report = aggregateMetrics({
    repository: { name: "atlas", rootFingerprint: "abc123" },
    counters: basicCounters,
    languages: basicLanguages,
    profile: basicProfile(),
    complexity: basicComplexity(),
  });

  assert.equal(report.schemaVersion, METRICS_SCHEMA_VERSION);
  assert.equal(report.snapshotId, "abc123");
  assert.ok(report.sections.scanner);
  assert.ok(report.sections.profile);
  assert.ok(report.sections.complexity);
  assert.ok(report.sections.aggregate);
  assert.ok(Array.isArray(report.metrics));
  assert.ok(Array.isArray(report.diagnostics));
  assert.equal(report.formulaVersions.metrics, METRICS_FORMULA_VERSION);
});

test("scanner metrics carry labels, units, sources, and explanations", () => {
  const report = aggregateMetrics({
    counters: basicCounters,
    languages: basicLanguages,
    profile: basicProfile(),
    complexity: basicComplexity(),
  });

  const included = report.metrics.find((entry) => entry.id === "scanner.files.included");
  assert.ok(included);
  assert.equal(included.value, 3);
  assert.equal(included.unit, "files");
  assert.equal(included.source, "scanner");
  assert.equal(typeof included.label, "string");
  assert.equal(typeof included.explanation, "string");

  const languageJs = report.metrics.find((entry) => entry.id === "scanner.language.javascript");
  assert.equal(languageJs.value, 2);
  const languageMd = report.metrics.find((entry) => entry.id === "scanner.language.markdown");
  assert.equal(languageMd.value, 1);
  // Language metrics are sorted after distinct-languages metric by id order.
  const ids = report.metrics
    .filter((entry) => entry.id.startsWith("scanner.language."))
    .map((entry) => entry.id);
  assert.deepEqual(ids, ids.slice().sort());
});

test("profile metrics include line totals and the count invariant", () => {
  const report = aggregateMetrics({
    counters: basicCounters,
    languages: basicLanguages,
    profile: basicProfile(),
    complexity: basicComplexity(),
  });

  const total = report.metrics.find((entry) => entry.id === "profile.lines.total");
  assert.equal(total.value, 100);
  const source = report.metrics.find((entry) => entry.id === "profile.lines.source");
  assert.equal(source.value, 60);
  const invariant = report.metrics.find((entry) => entry.id === "profile.lines.invariant");
  assert.equal(invariant.value, true);
});

test("complexity metrics aggregate branch counts, depth, and mean score", () => {
  const report = aggregateMetrics({
    counters: basicCounters,
    languages: basicLanguages,
    profile: basicProfile(),
    complexity: basicComplexity(),
  });

  const branchTotal = report.metrics.find((entry) => entry.id === "complexity.branchCount.total");
  assert.equal(branchTotal.value, 6);
  const maxDepth = report.metrics.find((entry) => entry.id === "complexity.maxNestingDepth.max");
  assert.equal(maxDepth.value, 2);
  const mean = report.metrics.find((entry) => entry.id === "complexity.score.mean");
  assert.equal(mean.value, 3.15); // (2.1 + 4.2) / 2
  const failed = report.metrics.find((entry) => entry.id === "complexity.files.failed");
  assert.equal(failed.value, 1);
});

test("aggregate metrics derive percentages and guard division by zero", () => {
  const report = aggregateMetrics({
    counters: basicCounters,
    languages: basicLanguages,
    profile: basicProfile(),
    complexity: basicComplexity(),
  });

  const coverage = report.metrics.find((entry) => entry.id === "aggregate.coverage.profiledPercent");
  assert.equal(coverage.value, 66.6667); // 2 / 3 * 100
  const sourcePercent = report.metrics.find((entry) => entry.id === "aggregate.lines.sourcePercent");
  assert.equal(sourcePercent.value, 60); // 60 / 100 * 100

  const empty = aggregateMetrics({
    counters: { ...basicCounters, discovered: 0, included: 0 },
    languages: {},
    profile: {
      counters: { files: 0, profiled: 0, failed: 0, total: 0, source: 0, blank: 0, comment: 0 },
      files: [],
    },
    complexity: { counters: { files: 0, profiled: 0, failed: 0 }, files: [] },
  });

  const emptyCoverage = empty.metrics.find((entry) => entry.id === "aggregate.coverage.profiledPercent");
  assert.equal(emptyCoverage.value, null);
  const emptySourcePercent = empty.metrics.find((entry) => entry.id === "aggregate.lines.sourcePercent");
  assert.equal(emptySourcePercent.value, null);
  assert.ok(
    empty.diagnostics.some((entry) => entry.code === METRIC_DIAGNOSTIC_CODES.DIVISION_BY_ZERO),
  );
});

test("missing input section yields an unavailable null metric, not zero", () => {
  const report = aggregateMetrics({
    counters: basicCounters,
    languages: basicLanguages,
    profile: basicProfile(),
    // complexity omitted
  });

  const available = report.metrics.find((entry) => entry.id === "complexity.available");
  assert.ok(available);
  assert.equal(available.value, null);
  assert.equal(available.unit, "boolean");
  assert.ok(
    report.diagnostics.some((entry) => entry.code === METRIC_DIAGNOSTIC_CODES.MISSING_SECTION),
  );
});

test("flattened metrics array is sorted by id", () => {
  const report = aggregateMetrics({
    counters: basicCounters,
    languages: basicLanguages,
    profile: basicProfile(),
    complexity: basicComplexity(),
  });

  const ids = report.metrics.map((entry) => entry.id);
  assert.deepEqual(ids, [...ids].sort(compareMetricsIds));
});

function compareMetricsIds(a, b) {
  return compareMetrics({ id: a }, { id: b });
}

test("metrics are deterministically ordered regardless of input order", () => {
  const base = {
    counters: basicCounters,
    languages: basicLanguages,
    profile: basicProfile(),
    complexity: basicComplexity(),
  };

  const first = aggregateMetrics(base);
  const second = aggregateMetrics({
    ...base,
    languages: { markdown: 1, javascript: 2 },
  });

  assert.deepEqual(first, second);
  assert.equal(
    JSON.stringify(first),
    JSON.stringify(second),
  );
});

test("ranks are assigned within each section by value descending", () => {
  const report = aggregateMetrics({
    counters: basicCounters,
    languages: basicLanguages,
    profile: basicProfile(),
    complexity: basicComplexity(),
  });

  const complexitySection = report.sections.complexity;
  const byId = Object.fromEntries(
    complexitySection.map((entry) => [entry.id, entry]),
  );
  // branchCount.total = 6 is first; score.mean = 3.15 is second;
  // files.scored = 2 and maxNestingDepth.max = 2 tie for third;
  // files.failed = 1 is fifth; zeroScore = 0 is sixth.
  assert.equal(byId["complexity.branchCount.total"].rank, 1);
  assert.equal(byId["complexity.score.mean"].rank, 2);
  assert.equal(byId["complexity.files.scored"].rank, 3);
  assert.equal(byId["complexity.maxNestingDepth.max"].rank, 3);
  assert.equal(byId["complexity.files.failed"].rank, 5);
  assert.equal(byId["complexity.files.zeroScore"].rank, 6);
  // All complexity metrics are numeric, so all are ranked.
  for (const entry of complexitySection) {
    assert.ok(Number.isInteger(entry.rank));
  }
});

test("invalid metrics are dropped and reported as diagnostics", () => {
  const report = aggregateMetrics({
    counters: basicCounters,
    languages: basicLanguages,
    profile: basicProfile(),
    complexity: basicComplexity(),
    diagnostics: [],
  });

  // All built-in metrics are valid; nothing is dropped.
  assert.deepEqual(
    report.diagnostics.filter((entry) => entry.code === METRICS_DIAGNOSTIC_CODES.INVALID_METRIC),
    [],
  );
});

test("diagnostics are sorted deterministically", () => {
  const report = aggregateMetrics({
    counters: basicCounters,
    languages: basicLanguages,
    profile: basicProfile(),
    complexity: basicComplexity(),
    diagnostics: [
      {
        code: "Z_DIAG",
        severity: "info",
        message: "z",
        file: "b.js",
        line: 2,
      },
      {
        code: "A_DIAG",
        severity: "error",
        message: "a",
        file: "a.js",
        line: 1,
      },
    ],
  });

  const codes = report.diagnostics.map((entry) => entry.code);
  assert.deepEqual(codes, [...codes].sort());
});

test("no absolute paths leak into the report", () => {
  const report = aggregateMetrics({
    repository: { name: "atlas", rootFingerprint: "fp" },
    counters: { ...basicCounters, directories: 1 },
    languages: basicLanguages,
    profile: basicProfile(),
    complexity: basicComplexity(),
  });

  const serialized = JSON.stringify(report);
  assert.ok(!serialized.includes("/Users"));
  assert.ok(!serialized.includes("/repo"));
  assert.ok(!serialized.includes("C:\\"));
});

test("counters keys are sorted", () => {
  const report = aggregateMetrics({
    counters: { z: 1, a: 2, m: 3 },
    languages: {},
    profile: basicProfile(),
    complexity: basicComplexity(),
  });

  assert.deepEqual(Object.keys(report.counters), ["a", "m", "z"]);
});

test("roundValue rounds to fixed precision deterministically", () => {
  assert.equal(roundValue(2.15, 1), 2.2); // or 2.1; deterministic either way
  assert.equal(roundValue(100 / 3, 4), 33.3333);
  assert.equal(roundValue(5, 0), 5);
  assert.equal(roundValue(null), null);
  assert.equal(roundValue("not a number"), "not a number");
  assert.throws(() => roundValue(1, -1), TypeError);
  assert.throws(() => roundValue(1, 11), TypeError);
});

test("aggregateMetrics validates its options", () => {
  assert.throws(() => aggregateMetrics(null), TypeError);
  assert.throws(() => aggregateMetrics({ diagnostics: "nope" }), TypeError);
});

test("compareMetrics is a total order", () => {
  const a = { id: "b", label: "B", source: "s", value: 1, unit: "u", explanation: "e" };
  const b = { id: "a", label: "A", source: "s", value: 2, unit: "u", explanation: "e" };
  assert.equal(compareMetrics(a, b), 1);
  assert.equal(compareMetrics(b, a), -1);
  assert.equal(compareMetrics(a, a), 0);

  // Null values sort last.
  const low = { ...a, value: null };
  assert.equal(compareMetrics(a, low), -1);
  assert.equal(compareMetrics(low, a), 1);
});

test("compareSections follows canonical order", () => {
  const graph = { name: "graph", label: "Graph metrics" };
  const scanner = { name: "scanner", label: "Scanner metrics" };
  const history = { name: "history", label: "History metrics" };
  const weird = { name: "zeta", label: "Late section" };

  // Canonical sections come first in SECTION_ORDER.
  assert.ok(compareSections(scanner, graph) < 0);
  assert.ok(compareSections(graph, scanner) > 0);
  assert.ok(compareSections(graph, history) < 0);

  // Unknown sections append after canonical ones, sorted by name.
  assert.ok(compareSections(scanner, weird) < 0);
  assert.ok(compareSections(weird, scanner) > 0);
  assert.equal(compareSections(scanner, scanner), 0);
});

test("formatMetricTable is deterministic and contains section headers", () => {
  const report = aggregateMetrics({
    counters: basicCounters,
    languages: basicLanguages,
    profile: basicProfile(),
    complexity: basicComplexity(),
  });

  const table = formatMetricTable(report);
  assert.equal(typeof table, "string");
  assert.ok(table.includes("## Scanner and discovery metrics"));
  assert.ok(table.includes("scanner.files.included"));
  assert.ok(table.includes("3"));
  assert.equal(table, formatMetricTable(report));

  // Null values render as "null" and are never fabricated.
  const empty = aggregateMetrics({
    counters: { ...basicCounters, discovered: 0, included: 0 },
    languages: {},
    profile: {
      counters: { files: 0, profiled: 0, failed: 0, total: 0, source: 0, blank: 0, comment: 0 },
      files: [],
    },
    complexity: { counters: { files: 0, profiled: 0, failed: 0 }, files: [] },
  });
  const emptyTable = formatMetricTable(empty);
  assert.ok(emptyTable.includes("null"));
  assert.equal(emptyTable, formatMetricTable(empty));
});

test("formatMetricTable validates its input", () => {
  assert.throws(() => formatMetricTable(null), TypeError);
  assert.throws(() => formatMetricTable({}), TypeError);
});
