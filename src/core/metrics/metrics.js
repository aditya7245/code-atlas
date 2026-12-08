/**
 * Deterministic metrics aggregation.
 *
 * Combines scanner, LOC profiler, and complexity profiler output (and, in
 * later phases, parser, graph, and history output) into a single labeled,
 * sourced, and normalized `MetricsReport`. Every metric carries an id,
 * label, value, unit, source, and explanation so its provenance can be
 * traced back to a rule. All output collections are sorted with explicit,
 * documented comparators, so the same input produces byte-identical
 * reports.
 *
 * This module is pure: it accepts plain data and returns plain data. It
 * performs no file I/O, reads no wall clock, never mutates its inputs, and
 * never touches the network.
 *
 * Metric value contract:
 *   - value is a finite number, a string, a boolean, or null.
 *   - null means "unavailable or not applicable"; it is never coerced to 0.
 *   - every metric has a unit and an explanation, even when its value is null.
 *
 * Formula contract:
 *   - every derived value is rounded to a fixed precision before
 *     serialization, so floating-point noise cannot differ between runs.
 *   - every formula in use is recorded in `formulaVersions` with a version
 *     string; reports never mix formula versions.
 *
 * Ordering contract:
 *   - sections appear in a fixed canonical order (never key insertion order).
 *   - metrics within a section and in the flattened `metrics` array are
 *     sorted by `compareMetrics` (id, then label, then source, then value).
 *   - ranks are assigned within each section by value descending with an id
 *     tie-break; ties share a rank (competition ranking).
 *   - object keys are emitted in a fixed insertion order so JSON
 *     serialization is stable.
 */

import { compareStrings } from "../scanner/paths.js";

export const METRICS_SCHEMA_VERSION = "1.0.0";
export const METRICS_FORMULA_VERSION = "1.0.0";

export const METRIC_DIAGNOSTIC_CODES = Object.freeze({
  INVALID_METRIC: "METRICS_INVALID_METRIC",
  DIVISION_BY_ZERO: "METRICS_DIVISION_BY_ZERO",
  MISSING_SECTION: "METRICS_MISSING_SECTION",
});

/** Canonical section order. New sections append here; position never depends
 * on object key insertion order. */
const SECTION_ORDER = Object.freeze([
  "scanner",
  "profile",
  "complexity",
  "parser",
  "graph",
  "history",
  "aggregate",
]);

const SECTION_LABELS = Object.freeze({
  scanner: "Scanner and discovery metrics",
  profile: "Line profiling metrics",
  complexity: "Complexity proxy metrics",
  parser: "Parser and symbol metrics",
  graph: "Dependency graph metrics",
  history: "Git history metrics",
  aggregate: "Cross-section derived metrics",
});

const DEFAULT_PRECISION = 4;
const MAX_PRECISION = 10;

const SEVERITY_RANK = Object.freeze({ error: 0, warning: 1, info: 2 });
const VALUE_TYPE_RANK = Object.freeze({ number: 0, string: 1, boolean: 2 });

function diagnostic(code, severity, message, file = null, line = null) {
  return { code, severity, message, file, line };
}

function compareDiagnostics(a, b) {
  return (
    compareStrings(a.code, b.code) ||
    compareStrings(a.file ?? "", b.file ?? "") ||
    (a.line ?? 0) - (b.line ?? 0) ||
    SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity] ||
    compareStrings(a.message, b.message)
  );
}

/** Round a finite number to a fixed precision. Deterministic for the same
 * input, independent of locale and host. Not exact decimal arithmetic; the
 * precision is part of the formula contract. */
export function roundValue(value, precision = DEFAULT_PRECISION) {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    return value;
  }
  if (!Number.isInteger(precision) || precision < 0 || precision > MAX_PRECISION) {
    throw new TypeError(
      "precision must be an integer between 0 and 10",
    );
  }
  const factor = 10 ** precision;
  return Math.round(value * factor) / factor;
}

/**
 * Divide without rounding; callers round the emitted value with
 * roundValue so rounding happens exactly once.
 */
function safeDivide(numerator, denominator) {
  if (typeof numerator !== "number" || typeof denominator !== "number") {
    return { value: null };
  }
  if (denominator === 0 || !Number.isFinite(numerator) || !Number.isFinite(denominator)) {
    return { value: null, diagnostic: true };
  }
  return { value: numerator / denominator, diagnostic: false };
}

function isMetricValue(value) {
  return (
    value === null ||
    typeof value === "boolean" ||
    typeof value === "number" ||
    typeof value === "string"
  );
}

function validateMetric(metric) {
  const problems = [];
  if (metric === null || typeof metric !== "object" || Array.isArray(metric)) {
    return [
      diagnostic(
        METRIC_DIAGNOSTIC_CODES.INVALID_METRIC,
        "error",
        "metric must be an object",
      ),
    ];
  }

  const { id, label, value, unit, source, explanation } = metric;

  if (typeof id !== "string" || id.length === 0 || id.includes("\u0000")) {
    problems.push(
      diagnostic(
        METRIC_DIAGNOSTIC_CODES.INVALID_METRIC,
        "error",
        "metric id must be a non-empty string without null bytes",
      ),
    );
  }
  if (typeof label !== "string" || label.length === 0) {
    problems.push(
      diagnostic(
        METRIC_DIAGNOSTIC_CODES.INVALID_METRIC,
        "error",
        "metric label must be a non-empty string",
      ),
    );
  }
  if (!isMetricValue(value)) {
    problems.push(
      diagnostic(
        METRIC_DIAGNOSTIC_CODES.INVALID_METRIC,
        "error",
        "metric value must be a number, string, boolean, or null",
      ),
    );
  }
  if (typeof value === "number" && !Number.isFinite(value)) {
    problems.push(
      diagnostic(
        METRIC_DIAGNOSTIC_CODES.INVALID_METRIC,
        "error",
        "metric value must be a finite number",
      ),
    );
  }
  if (typeof unit !== "string" || unit.length === 0) {
    problems.push(
      diagnostic(
        METRIC_DIAGNOSTIC_CODES.INVALID_METRIC,
        "error",
        "metric unit must be a non-empty string",
      ),
    );
  }
  if (typeof source !== "string" || source.length === 0) {
    problems.push(
      diagnostic(
        METRIC_DIAGNOSTIC_CODES.INVALID_METRIC,
        "error",
        "metric source must be a non-empty string",
      ),
    );
  }
  if (typeof explanation !== "string" || explanation.length === 0) {
    problems.push(
      diagnostic(
        METRIC_DIAGNOSTIC_CODES.INVALID_METRIC,
        "error",
        "metric explanation must be a non-empty string",
      ),
    );
  }

  return problems;
}

function metric(id, label, value, unit, source, explanation) {
  return {
    id,
    label,
    value,
    unit,
    source,
    explanation,
  };
}

function compareValues(a, b) {
  // null is unavailable and sorts after every real value.
  if (a === null && b === null) return 0;
  if (a === null) return 1;
  if (b === null) return -1;

  const aType = typeof a;
  const bType = typeof b;
  const typeRank =
    VALUE_TYPE_RANK[aType] ?? VALUE_TYPE_RANK[bType] ?? 3;

  if (VALUE_TYPE_RANK[aType] !== VALUE_TYPE_RANK[bType]) {
    return VALUE_TYPE_RANK[aType] - VALUE_TYPE_RANK[bType];
  }

  if (aType === "number") return a - b;
  if (aType === "string") return compareStrings(a, b);
  // boolean: false < true
  return (a === b) ? 0 : (a ? 1 : -1);
}

/**
 * Compare two metrics for stable ordering. Primary key is the metric id
 * (code-unit order), then label, source, and value. This is a total order:
 * two distinct metrics never compare equal, so sorting is deterministic
 * regardless of input order.
 *
 * @param {object} a
 * @param {object} b
 * @returns {number}
 */
export function compareMetrics(a, b) {
  return (
    compareStrings(a.id, b.id) ||
    compareStrings(a.label, b.label) ||
    compareStrings(a.source, b.source) ||
    compareValues(a.value, b.value) ||
    compareStrings(String(a.explanation ?? ""), String(b.explanation ?? ""))
  );
}

function sectionIndex(name) {
  const index = SECTION_ORDER.indexOf(name);
  return index === -1 ? SECTION_ORDER.length : index;
}

/**
 * Compare two section entries for stable ordering. Canonical sections come
 * first in `SECTION_ORDER`; unknown sections append after them, sorted by
 * name.
 *
 * @param {{ name: string, label?: string }} a
 * @param {{ name: string, label?: string }} b
 * @returns {number}
 */
export function compareSections(a, b) {
  return (
    sectionIndex(a.name) - sectionIndex(b.name) ||
    compareStrings(a.label ?? "", b.label ?? "") ||
    compareStrings(a.name, b.name)
  );
}

/** Assign competition ranks within one section: metrics with equal numeric
 * values share a rank, ordered by value descending then id ascending.
 * Non-numeric values are not ranked. Returns a map from metric id to rank. */
function assignSectionRanks(sectionMetrics) {
  const ranks = new Map();
  const numeric = sectionMetrics.filter(
    (entry) => typeof entry.value === "number",
  );
  numeric.sort((a, b) => b.value - a.value || compareStrings(a.id, b.id));

  // Competition ranking: equal values share the rank of the first metric at
  // that value (position = index + 1). Ties are broken by id for ordering
  // only; the rank itself is shared.
  for (let index = 0; index < numeric.length; index += 1) {
    const entry = numeric[index];
    if (index > 0 && entry.value === numeric[index - 1].value) {
      ranks.set(entry.id, ranks.get(numeric[index - 1].id));
    } else {
      ranks.set(entry.id, index + 1);
    }
  }
  return ranks;
}

function buildScannerMetrics(input, diagnostics) {
  const { counters, languages } = input;
  const metrics = [];

  const counterMetrics = [
    ["scanner.entries.discovered", counters.discovered, "files", "entries inspected during the repository walk"],
    ["scanner.files.included", counters.included, "files", "analyzable text files after ignore, secret, binary, and size filters"],
    ["scanner.files.ignored", counters.ignored, "files", "entries excluded by ignore rules"],
    ["scanner.files.binary", counters.binary, "files", "files skipped because they contain binary data"],
    ["scanner.files.oversized", counters.oversized, "files", "files skipped because they exceed the byte limit"],
    ["scanner.files.errors", counters.errors, "files", "entries that errored during discovery"],
    ["scanner.secrets.skipped", counters.skippedSecrets ?? 0, "files", "secret-like files skipped by name policy; contents were not read"],
    ["scanner.symlinks.skipped", counters.skippedSymlinks ?? 0, "files", "symbolic links skipped; links are never followed"],
    ["scanner.directories.visited", counters.directories ?? 0, "directories", "directories visited during the walk"],
  ];

  for (const [id, value, unit, explanation] of counterMetrics) {
    metrics.push(metric(id, id.split(".").pop(), value, unit, "scanner", explanation));
  }

  metrics.push(
    metric(
      "scanner.languages.distinct",
      "distinct languages",
      Object.keys(languages ?? {}).length,
      "languages",
      "scanner",
      "distinct language identifiers among included files",
    ),
  );

  if (languages) {
    for (const language of Object.keys(languages).sort(compareStrings)) {
      metrics.push(
        metric(
          `scanner.language.${language}`,
          `files in ${language}`,
          languages[language],
          "files",
          "scanner",
          `included files classified as ${language}`,
        ),
      );
    }
  }

  return metrics;
}

function buildProfileMetrics(input, diagnostics) {
  const { counters } = input;
  const total = counters.total ?? 0;
  const source = counters.source ?? 0;
  const blank = counters.blank ?? 0;
  const comment = counters.comment ?? 0;
  const invariant = total === source + blank + comment;

  return [
    metric(
      "profile.files.profiled",
      "files profiled",
      counters.profiled ?? 0,
      "files",
      "profile",
      "files for which line counts were successfully computed",
    ),
    metric(
      "profile.files.failed",
      "files failing profile",
      counters.failed ?? 0,
      "files",
      "profile",
      "files whose line counts could not be computed",
    ),
    metric("profile.lines.total", "total lines", total, "lines", "profile", "total lines across profiled files"),
    metric("profile.lines.source", "source lines", source, "lines", "profile", "lines containing code outside comments"),
    metric("profile.lines.blank", "blank lines", blank, "lines", "profile", "lines containing only whitespace outside comments"),
    metric("profile.lines.comment", "comment lines", comment, "lines", "profile", "comment-only lines, including lines inside block comments"),
    metric(
      "profile.lines.invariant",
      "total equals source plus blank plus comment",
      invariant,
      "boolean",
      "profile",
      "the line-count invariant total = source + blank + comment holds for every profiled file",
    ),
  ];
}

function buildComplexityMetrics(input, diagnostics) {
  const { counters, files } = input;
  const scored = (files ?? []).filter((file) => file.complexity !== null);
  const branchTotal = scored.reduce((sum, file) => sum + (file.complexity.branchCount ?? 0), 0);
  const maxDepth = scored.reduce(
    (max, file) => Math.max(max, file.complexity.maxNestingDepth ?? 0),
    0,
  );
  const meanScore =
    scored.length === 0
      ? null
      : roundValue(
          scored.reduce((sum, file) => sum + (file.complexity.score ?? 0), 0) /
            scored.length,
        );
  const zeroScoreFiles = scored.filter(
    (file) => (file.complexity.score ?? 0) === 0,
  ).length;

  return [
    metric(
      "complexity.files.scored",
      "files scored",
      scored.length,
      "files",
      "complexity",
      "files for which the complexity proxy was computed",
    ),
    metric(
      "complexity.files.failed",
      "files failing complexity",
      counters.failed ?? 0,
      "files",
      "complexity",
      "files whose complexity could not be computed",
    ),
    metric(
      "complexity.branchCount.total",
      "total branch keywords",
      branchTotal,
      "keywords",
      "complexity",
      "branch keywords counted across all scored files",
    ),
    metric(
      "complexity.maxNestingDepth.max",
      "maximum nesting depth",
      maxDepth,
      "levels",
      "complexity",
      "maximum brace or indentation nesting depth observed across scored files",
    ),
    metric(
      "complexity.score.mean",
      "mean complexity score",
      meanScore,
      "score",
      "complexity",
      "mean complexity proxy score across scored files, rounded to fixed precision",
    ),
    metric(
      "complexity.files.zeroScore",
      "files with zero complexity",
      zeroScoreFiles,
      "files",
      "complexity",
      "scored files with a complexity proxy score of zero",
    ),
  ];
}

function buildParserMetrics(input, diagnostics) {
  const { symbols, imports } = input;
  const symbolCount = symbols?.length ?? 0;
  const importCount = imports?.length ?? 0;
  const resolvedImports = imports?.filter((i) => i.resolved).length ?? 0;
  const externalImports = imports?.filter((i) => i.external).length ?? 0;
  const unresolvedImports = imports?.filter((i) => !i.resolved && !i.external).length ?? 0;

  const byLanguage = {};
  for (const symbol of symbols ?? []) {
    byLanguage[symbol.language] = (byLanguage[symbol.language] ?? 0) + 1;
  }

  const metrics = [
    metric(
      "parser.symbols.total",
      "total symbols",
      symbolCount,
      "symbols",
      "parser",
      "symbols extracted across all parsed files",
    ),
    metric(
      "parser.imports.total",
      "total imports",
      importCount,
      "imports",
      "parser",
      "import statements extracted across all parsed files",
    ),
    metric(
      "parser.imports.resolved",
      "resolved imports",
      resolvedImports,
      "imports",
      "parser",
      "imports resolved to a repository file",
    ),
    metric(
      "parser.imports.external",
      "external imports",
      externalImports,
      "imports",
      "parser",
      "imports classified as external packages or system includes",
    ),
    metric(
      "parser.imports.unresolved",
      "unresolved imports",
      unresolvedImports,
      "imports",
      "parser",
      "imports that could not be resolved to a repository file or external",
    ),
  ];

  for (const [language, count] of Object.entries(byLanguage).sort()) {
    metrics.push(
      metric(
        `parser.symbols.byLanguage.${language}`,
        `symbols in ${language}`,
        count,
        "symbols",
        "parser",
        `symbols extracted from ${language} files`,
      ),
    );
  }

  return metrics;
}

function buildGraphMetrics(input, diagnostics) {
  const { nodes, edges, sccs, cycles, metrics: nodeMetrics } = input;
  const fileNodes = nodes?.filter((n) => n.kind === "file").length ?? 0;
  const symbolNodes = nodes?.filter((n) => n.kind === "symbol").length ?? 0;
  const externalNodes = nodes?.filter((n) => n.kind === "external").length ?? 0;
  const edgeCount = edges?.length ?? 0;
  const internalEdges = edges?.filter((e) => !e.external && e.resolved).length ?? 0;
  const externalEdges = edges?.filter((e) => e.external).length ?? 0;
  const unresolvedEdges = edges?.filter((e) => !e.resolved && !e.external).length ?? 0;
  const cycleCount = cycles?.length ?? 0;
  const sccCount = sccs?.length ?? 0;
  const multiNodeSccs = sccs?.filter((s) => s.length > 1).length ?? 0;
  const selfLoops = cycles?.filter((c) => c.kind === "self-loop").length ?? 0;

  // Fan-in/fan-out stats across file nodes
  let maxFanIn = 0;
  let maxFanOut = 0;
  let maxDegree = 0;
  let totalFanIn = 0;
  let totalFanOut = 0;

  for (const [nodeId, metric] of Object.entries(nodeMetrics ?? {})) {
    const node = nodes?.find((n) => n.id === nodeId);
    if (!node || node.kind !== "file") continue;
    totalFanIn += metric.fanIn ?? 0;
    totalFanOut += metric.fanOut ?? 0;
    maxFanIn = Math.max(maxFanIn, metric.fanIn ?? 0);
    maxFanOut = Math.max(maxFanOut, metric.fanOut ?? 0);
    maxDegree = Math.max(maxDegree, metric.degree ?? 0);
  }

  const meanFanIn = fileNodes > 0 ? roundValue(totalFanIn / fileNodes) : null;
  const meanFanOut = fileNodes > 0 ? roundValue(totalFanOut / fileNodes) : null;

  return [
    metric(
      "graph.nodes.files",
      "file nodes",
      fileNodes,
      "nodes",
      "graph",
      "file-level nodes in the dependency graph",
    ),
    metric(
      "graph.nodes.symbols",
      "symbol nodes",
      symbolNodes,
      "nodes",
      "graph",
      "symbol-level nodes in the dependency graph",
    ),
    metric(
      "graph.nodes.external",
      "external nodes",
      externalNodes,
      "nodes",
      "graph",
      "external and unresolved dependency nodes",
    ),
    metric(
      "graph.edges.total",
      "total edges",
      edgeCount,
      "edges",
      "graph",
      "directed dependency edges in the graph",
    ),
    metric(
      "graph.edges.internal",
      "internal edges",
      internalEdges,
      "edges",
      "graph",
      "edges between repository files",
    ),
    metric(
      "graph.edges.external",
      "external edges",
      externalEdges,
      "edges",
      "graph",
      "edges to external packages or system includes",
    ),
    metric(
      "graph.edges.unresolved",
      "unresolved edges",
      unresolvedEdges,
      "edges",
      "graph",
      "edges with unresolved import specifiers",
    ),
    metric(
      "graph.cycles.total",
      "total cycles",
      cycleCount,
      "cycles",
      "graph",
      "canonical cycles detected in the graph",
    ),
    metric(
      "graph.cycles.multiNode",
      "multi-node cycles",
      multiNodeSccs,
      "cycles",
      "graph",
      "cycles involving more than one file",
    ),
    metric(
      "graph.cycles.selfLoops",
      "self-loop cycles",
      selfLoops,
      "cycles",
      "graph",
      "files that import themselves",
    ),
    metric(
      "graph.sccs.total",
      "strongly connected components",
      sccCount,
      "components",
      "graph",
      "strongly connected components (SCCs) in the graph",
    ),
    metric(
      "graph.fanIn.max",
      "maximum fan-in",
      maxFanIn,
      "edges",
      "graph",
      "maximum incoming edges for any file node",
    ),
    metric(
      "graph.fanOut.max",
      "maximum fan-out",
      maxFanOut,
      "edges",
      "graph",
      "maximum outgoing edges for any file node",
    ),
    metric(
      "graph.degree.max",
      "maximum degree",
      maxDegree,
      "edges",
      "graph",
      "maximum sum of fan-in and fan-out for any file node",
    ),
    metric(
      "graph.fanIn.mean",
      "mean fan-in",
      meanFanIn,
      "edges",
      "graph",
      "mean incoming edges per file node",
    ),
    metric(
      "graph.fanOut.mean",
      "mean fan-out",
      meanFanOut,
      "edges",
      "graph",
      "mean outgoing edges per file node",
    ),
  ];
}

function buildHistoryMetrics(input, diagnostics) {
  const { commits, churn, hotspots, coupling, busFactor, contributors } = input;
  const commitCount = commits?.length ?? 0;
  const fileChurnCount = churn?.file?.length ?? 0;
  const dirChurnCount = churn?.directory?.length ?? 0;
  const hotspotCount = hotspots?.length ?? 0;
  const couplingCount = coupling?.length ?? 0;
  const busFactorCount = busFactor?.length ?? 0;
  const contributorCount = contributors?.length ?? 0;

  // Bug-fix commit stats
  const bugFixCommits = commits?.filter((c) => c.isBugFix).length ?? 0;
  const mergeCommits = commits?.filter((c) => c.isMerge).length ?? 0;

  // Churn totals
  const totalInsertions = churn?.file?.reduce((sum, fc) => sum + (fc.insertions ?? 0), 0) ?? 0;
  const totalDeletions = churn?.file?.reduce((sum, fc) => sum + (fc.deletions ?? 0), 0) ?? 0;
  const totalChurn = totalInsertions + totalDeletions;

  // Top hotspot
  const topHotspot = hotspots?.[0];

  // Top coupling pair
  const topCoupling = coupling?.[0];

  // Lowest bus factor (highest risk)
  const lowestBusFactor = busFactor?.[0];

  return [
    metric(
      "history.commits.total",
      "total commits",
      commitCount,
      "commits",
      "history",
      "commits in the selected time window",
    ),
    metric(
      "history.commits.bugFix",
      "bug-fix commits",
      bugFixCommits,
      "commits",
      "history",
      "commits classified as bug fixes by keyword matching",
    ),
    metric(
      "history.commits.merge",
      "merge commits",
      mergeCommits,
      "commits",
      "history",
      "merge commits (excluded by default from history analysis)",
    ),
    metric(
      "history.churn.files",
      "files with churn",
      fileChurnCount,
      "files",
      "history",
      "distinct files that changed in the window",
    ),
    metric(
      "history.churn.directories",
      "directories with churn",
      dirChurnCount,
      "directories",
      "history",
      "distinct directories that changed in the window",
    ),
    metric(
      "history.churn.insertions",
      "total insertions",
      totalInsertions,
      "lines",
      "history",
      "lines inserted across all commits",
    ),
    metric(
      "history.churn.deletions",
      "total deletions",
      totalDeletions,
      "lines",
      "history",
      "lines deleted across all commits",
    ),
    metric(
      "history.churn.total",
      "total churn",
      totalChurn,
      "lines",
      "history",
      "insertions plus deletions across all commits",
    ),
    metric(
      "history.hotspots.count",
      "hotspot count",
      hotspotCount,
      "hotspots",
      "history",
      "files and directories with a computed hotspot score",
    ),
    metric(
      "history.hotspots.topScore",
      "top hotspot score",
      topHotspot?.score ?? null,
      "score",
      "history",
      "highest hotspot score in the window",
    ),
    metric(
      "history.hotspots.topPath",
      "top hotspot path",
      topHotspot?.path ?? null,
      "path",
      "history",
      "path of the highest-scoring hotspot",
    ),
    metric(
      "history.coupling.pairs",
      "coupling pairs",
      couplingCount,
      "pairs",
      "history",
      "file pairs exceeding the support and confidence thresholds",
    ),
    metric(
      "history.coupling.topSupport",
      "top coupling support",
      topCoupling?.support ?? null,
      "commits",
      "history",
      "co-change count of the strongest coupling pair",
    ),
    metric(
      "history.coupling.topConfidence",
      "top coupling confidence",
      topCoupling?.confidence ?? null,
      "ratio",
      "history",
      "confidence ratio of the strongest coupling pair",
    ),
    metric(
      "history.busFactor.count",
      "bus factor records",
      busFactorCount,
      "records",
      "history",
      "scopes (file, directory, module) with a computed bus factor",
    ),
    metric(
      "history.busFactor.lowestFactor",
      "lowest bus factor",
      lowestBusFactor?.factor ?? null,
      "contributors",
      "history",
      "minimum number of contributors covering the threshold (lower = higher risk)",
    ),
    metric(
      "history.busFactor.lowestScope",
      "lowest bus factor scope",
      lowestBusFactor?.scope?.type + ":" + lowestBusFactor?.scope?.path ?? null,
      "scope",
      "history",
      "scope type and path with the lowest bus factor",
    ),
    metric(
      "history.contributors.total",
      "total contributors",
      contributorCount,
      "contributors",
      "history",
      "distinct authors in the selected window",
    ),
  ];
}

function buildAggregateMetrics(input, diagnostics) {
  const { profile, complexity } = input;
  const total = (profile?.counters.total ?? 0);
  const source = (profile?.counters.source ?? 0);
  const profiled = (profile?.counters.profiled ?? 0);
  const files = (profile?.counters.files ?? 0);

  const metrics = [];

  const coverage = safeDivide(profiled, files);
  if (coverage.diagnostic) {
    diagnostics.push(
      diagnostic(
        METRIC_DIAGNOSTIC_CODES.DIVISION_BY_ZERO,
        "warning",
        "profiled file percentage is unavailable because no files were discovered",
      ),
    );
  } else {
    coverage.value = roundValue(coverage.value * 100);
  }
  metrics.push(
    metric(
      "aggregate.coverage.profiledPercent",
      "profiled file percentage",
      coverage.value,
      "percent",
      "aggregate",
      "profiled files divided by discovered files, expressed as a percentage",
    ),
  );

  const sourcePercent = safeDivide(source, total);
  if (sourcePercent.diagnostic) {
    diagnostics.push(
      diagnostic(
        METRIC_DIAGNOSTIC_CODES.DIVISION_BY_ZERO,
        "warning",
        "source line percentage is unavailable because total lines is zero",
      ),
    );
  } else {
    sourcePercent.value = roundValue(sourcePercent.value * 100);
  }
  metrics.push(
    metric(
      "aggregate.lines.sourcePercent",
      "source line percentage",
      sourcePercent.value,
      "percent",
      "aggregate",
      "source lines divided by total lines, expressed as a percentage",
    ),
  );

  return metrics;
}

/**
 * Aggregate analysis output into a deterministic `MetricsReport`.
 *
 * @param {object} options
 * @param {object} [options.repository] repository summary from discovery.
 * @param {object} [options.languages] included file counts per language.
 * @param {object} [options.counters] discovery counters.
 * @param {object} [options.profile] LOC profiler result.
 * @param {object} [options.complexity] complexity profiler result.
 * @param {object[]} [options.diagnostics] diagnostics collected upstream.
 * @param {object} [options.formulaVersions] formula versions from other stages.
 * @returns {{
 *   schemaVersion: string,
 *   snapshotId: string,
 *   sections: object,
 *   metrics: object[],
 *   counters: object,
 *   diagnostics: object[],
 *   formulaVersions: object
 * }}
 */
export function aggregateMetrics(options = {}) {
  if (options === null || typeof options !== "object") {
    throw new TypeError("options must be an object");
  }

  const {
    repository,
    languages,
    counters,
    profile,
    complexity,
    diagnostics: upstreamDiagnostics = [],
    formulaVersions = {},
  } = options;

  if (!Array.isArray(upstreamDiagnostics)) {
    throw new TypeError("diagnostics must be an array");
  }

  const diagnostics = [];
  const sections = {};
  const allMetrics = [];

  const snapshotId =
    repository && typeof repository.rootFingerprint === "string"
      ? repository.rootFingerprint
      : "";

  // Scanner section.
  if (counters !== undefined && languages !== undefined) {
    const sectionMetrics = buildScannerMetrics({ counters, languages }, diagnostics);
    applyRanks(sectionMetrics);
    sections.scanner = sectionMetrics;
    allMetrics.push(...sectionMetrics);
  } else {
    const unavailable = [
      metric(
        "scanner.available",
        "scanner metrics available",
        null,
        "boolean",
        "metrics",
        "scanner input was not provided; metrics are unavailable, not zero",
      ),
    ];
    sections.scanner = unavailable;
    allMetrics.push(...unavailable);
    diagnostics.push(
      diagnostic(
        METRIC_DIAGNOSTIC_CODES.MISSING_SECTION,
        "warning",
        "scanner input was not provided; scanner metrics are unavailable",
      ),
    );
  }

  // Profile section.
  if (profile !== undefined) {
    const sectionMetrics = buildProfileMetrics(profile, diagnostics);
    applyRanks(sectionMetrics);
    sections.profile = sectionMetrics;
    allMetrics.push(...sectionMetrics);
  } else {
    const unavailable = [
      metric(
        "profile.available",
        "profile metrics available",
        null,
        "boolean",
        "metrics",
        "profile input was not provided; metrics are unavailable, not zero",
      ),
    ];
    sections.profile = unavailable;
    allMetrics.push(...unavailable);
    diagnostics.push(
      diagnostic(
        METRIC_DIAGNOSTIC_CODES.MISSING_SECTION,
        "warning",
        "profile input was not provided; profile metrics are unavailable",
      ),
    );
  }

  // Complexity section.
  if (complexity !== undefined) {
    const sectionMetrics = buildComplexityMetrics(complexity, diagnostics);
    applyRanks(sectionMetrics);
    sections.complexity = sectionMetrics;
    allMetrics.push(...sectionMetrics);
  } else {
    const unavailable = [
      metric(
        "complexity.available",
        "complexity metrics available",
        null,
        "boolean",
        "metrics",
        "complexity input was not provided; metrics are unavailable, not zero",
      ),
    ];
    sections.complexity = unavailable;
    allMetrics.push(...unavailable);
    diagnostics.push(
      diagnostic(
        METRIC_DIAGNOSTIC_CODES.MISSING_SECTION,
        "warning",
        "complexity input was not provided; complexity metrics are unavailable",
      ),
    );
  }

  // Parser section.
  if (options.parser !== undefined) {
    const sectionMetrics = buildParserMetrics(options.parser, diagnostics);
    applyRanks(sectionMetrics);
    sections.parser = sectionMetrics;
    allMetrics.push(...sectionMetrics);
  } else {
    const unavailable = [
      metric(
        "parser.available",
        "parser metrics available",
        null,
        "boolean",
        "metrics",
        "parser input was not provided; metrics are unavailable, not zero",
      ),
    ];
    sections.parser = unavailable;
    allMetrics.push(...unavailable);
    diagnostics.push(
      diagnostic(
        METRIC_DIAGNOSTIC_CODES.MISSING_SECTION,
        "warning",
        "parser input was not provided; parser metrics are unavailable",
      ),
    );
  }

  // Graph section.
  if (options.graph !== undefined) {
    const sectionMetrics = buildGraphMetrics(options.graph, diagnostics);
    applyRanks(sectionMetrics);
    sections.graph = sectionMetrics;
    allMetrics.push(...sectionMetrics);
  } else {
    const unavailable = [
      metric(
        "graph.available",
        "graph metrics available",
        null,
        "boolean",
        "metrics",
        "graph input was not provided; metrics are unavailable, not zero",
      ),
    ];
    sections.graph = unavailable;
    allMetrics.push(...unavailable);
    diagnostics.push(
      diagnostic(
        METRIC_DIAGNOSTIC_CODES.MISSING_SECTION,
        "warning",
        "graph input was not provided; graph metrics are unavailable",
      ),
    );
  }

  // History section.
  if (options.history !== undefined) {
    const sectionMetrics = buildHistoryMetrics(options.history, diagnostics);
    applyRanks(sectionMetrics);
    sections.history = sectionMetrics;
    allMetrics.push(...sectionMetrics);
  } else {
    const unavailable = [
      metric(
        "history.available",
        "history metrics available",
        null,
        "boolean",
        "metrics",
        "history input was not provided; metrics are unavailable, not zero",
      ),
    ];
    sections.history = unavailable;
    allMetrics.push(...unavailable);
    diagnostics.push(
      diagnostic(
        METRIC_DIAGNOSTIC_CODES.MISSING_SECTION,
        "warning",
        "history input was not provided; history metrics are unavailable",
      ),
    );
  }

  // Aggregate section (derived; always present once profile exists).
  if (profile !== undefined) {
    const sectionMetrics = buildAggregateMetrics({ profile, complexity }, diagnostics);
    applyRanks(sectionMetrics);
    sections.aggregate = sectionMetrics;
    allMetrics.push(...sectionMetrics);
  }

  // Validate every emitted metric; invalid entries are reported as
  // diagnostics rather than fabricating values.
  const validMetrics = [];
  for (const entry of allMetrics) {
    const problems = validateMetric(entry);
    if (problems.length > 0) {
      diagnostics.push(...problems);
    } else {
      validMetrics.push(entry);
    }
  }

  validMetrics.sort(compareMetrics);

  const reportCounters = {};
  if (counters) {
    for (const key of Object.keys(counters).sort(compareStrings)) {
      reportCounters[key] = counters[key];
    }
  }

  return {
    schemaVersion: METRICS_SCHEMA_VERSION,
    snapshotId,
    sections,
    metrics: validMetrics,
    counters: reportCounters,
    diagnostics: diagnostics.concat(upstreamDiagnostics).sort(compareDiagnostics),
    formulaVersions: {
      metrics: METRICS_FORMULA_VERSION,
      ...formulaVersions,
    },
  };
}

function applyRanks(sectionMetrics) {
  const ranks = assignSectionRanks(sectionMetrics);
  for (const entry of sectionMetrics) {
    if (ranks.has(entry.id)) {
      entry.rank = ranks.get(entry.id);
    }
  }
}

function formatValue(value) {
  if (value === null) return "null";
  if (typeof value === "boolean") return value ? "true" : "false";
  return String(value);
}

/**
 * Render a `MetricsReport` as a compact, fixed-width text table suitable for
 * the CLI. Columns are id, value, unit, source, rank, and explanation.
 * Numeric values are right-aligned within the value column; text is
 * left-aligned. Output is deterministic and contains no ANSI escapes.
 *
 * @param {object} report
 * @returns {string}
 */
export function formatMetricTable(report) {
  if (report === null || typeof report !== "object" || !Array.isArray(report.metrics)) {
    throw new TypeError("formatMetricTable expects a MetricsReport");
  }

  const lines = [];
  lines.push(`CodeAtlas metrics (schema ${report.schemaVersion})`);
  if (report.snapshotId) {
    lines.push(`snapshot: ${report.snapshotId}`);
  }
  lines.push("");

  const orderedSections = [];
  for (const name of SECTION_ORDER) {
    if (report.sections && Object.prototype.hasOwnProperty.call(report.sections, name)) {
      orderedSections.push({ name, label: SECTION_LABELS[name], metrics: report.sections[name] });
    }
  }
  if (report.sections) {
    for (const name of Object.keys(report.sections).sort(compareStrings)) {
      if (!SECTION_ORDER.includes(name)) {
        orderedSections.push({ name, label: name, metrics: report.sections[name] });
      }
    }
  }

  for (const section of orderedSections) {
    lines.push(`## ${section.label}`);
    const rows = [...section.metrics].sort(compareMetrics);

    const columns = rows.map((entry) => [
      entry.id,
      formatValue(entry.value),
      entry.unit,
      entry.source,
      entry.rank === undefined ? "" : String(entry.rank),
      entry.explanation,
    ]);

    const widths = [2, 5, 4, 6, 4, 10].map((minimum, index) => {
      let width = minimum;
      for (const row of columns) {
        width = Math.max(width, String(row[index]).length);
      }
      return width;
    });

    const header = [
      "id",
      "value",
      "unit",
      "source",
      "rank",
      "explanation",
    ];
    lines.push(
      header
        .map((cell, index) => cell.padEnd(widths[index]))
        .join(" ")
        .trimEnd(),
    );
    lines.push(
      header
        .map((cell, index) => "-".repeat(widths[index]))
        .join(" ")
        .trimEnd(),
    );

    for (const row of columns) {
      lines.push(
        row
        .map((cell, index) => {
          if (index === 1 && !isNaN(Number(cell)) && cell !== "null") {
            return cell.padStart(widths[index]);
          }
          return cell.padEnd(widths[index]);
        })
        .join(" ")
        .trimEnd(),
      );
    }
    lines.push("");
  }

  if (lines.length === 0 || lines[lines.length - 1] !== "") {
    lines.push("");
  }

  return lines.join("\n");
}