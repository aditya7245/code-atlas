/**
 * Shared repository analysis pipeline used by both the CLI and the local
 * HTTP server.
 *
 * This module is thin orchestration: it calls the scanner, LOC profiler,
 * complexity profiler, parser, graph builder, git history miner, and
 * metrics aggregator in sequence and returns the resulting `MetricsReport`.
 * It performs no command-line parsing, no printing, and no networking.
 *
 * The same repository state must produce a byte-identical report on every
 * run; operational metadata such as timing is not part of the returned
 * report.
 */

import { createNodeFs } from "../core/scanner/node-fs.js";
import { discoverRepository } from "../core/scanner/discovery.js";
import { profileRepositoryLines } from "../core/scanner/profile.js";
import { profileRepositoryComplexity } from "../core/scanner/complexity.js";
import { parseRepository } from "../core/parser/index.js";
import { buildGraph, resolveImports } from "../core/graph/index.js";
import { mineHistory, GitError } from "../core/git-miner/index.js";
import { aggregateMetrics } from "../core/metrics/metrics.js";

/**
 * Run the full analysis pipeline for a repository and return the report.
 *
 * @param {object} options
 * @param {string} options.root absolute repository root used for filesystem access
 * @param {object} [options.filesystem] injected filesystem adapter; defaults to the real Node.js adapter
 * @param {object} [options.resolutionOptions] options for module resolution
 * @returns {Promise<{
 *   report: import("../core/metrics/metrics.js").MetricsReport,
 *   discovery: object,
 *   profiled: object,
 *   complexity: object,
 *   parser: object,
 *   graph: object,
 *   history: object
 * }>}
 */
export async function analyzeRepository({ root, filesystem, resolutionOptions } = {}) {
  if (typeof root !== "string" || root.length === 0) {
    throw new TypeError("analyzeRepository requires a non-empty root path");
  }

  const fs = filesystem ?? createNodeFs();

  const discovery = await discoverRepository({ root, fs });
  const resolvedRoot = discovery.root;
  const profiled = await profileRepositoryLines({
    root: resolvedRoot,
    files: discovery.discovery.files,
    fs,
  });
  const complexity = await profileRepositoryComplexity({
    root: resolvedRoot,
    files: profiled.files,
    fs,
  });

  // Parse files for symbols and imports
  const parser = await parseRepository({
    files: complexity.files,
    fs,
    root: resolvedRoot,
  });

  // Resolve imports to repository files
  const resolved = resolveImports(parser.imports, complexity.files, resolutionOptions);

  // Build dependency graph
  const graph = buildGraph(complexity.files, resolved.imports, parser.symbols);

  // Mine Git history
  let history;
  try {
    history = await mineHistory({ root: resolvedRoot, fs });
  } catch (error) {
    if (error instanceof GitError) {
      // Mining failed but continue with empty history
      history = {
        schemaVersion: "1.0.0",
        commits: [],
        window: { since: null, until: null, paths: [] },
        churn: { file: [], directory: [] },
        hotspots: [],
        coupling: [],
        busFactor: [],
        contributors: [],
        diagnostics: [{
          code: error.code,
          severity: "error",
          message: error.message,
          file: null,
          line: null,
        }],
        formulaVersions: { hotspot: "1.0.0", coupling: "1.0.0", busFactor: "1.0.0" },
      };
    } else {
      throw error;
    }
  }

  const allDiagnostics = [
    ...discovery.discovery.diagnostics,
    ...profiled.diagnostics,
    ...complexity.diagnostics,
    ...parser.diagnostics,
    ...resolved.unresolved,
    ...history.diagnostics,
  ];

  const report = aggregateMetrics({
    repository: discovery.discovery.repository,
    counters: discovery.discovery.counters,
    languages: discovery.discovery.languages,
    profile: profiled,
    complexity: complexity,
    parser: {
      symbols: parser.symbols,
      imports: resolved.imports,
    },
    graph: graph,
    history: history,
    diagnostics: allDiagnostics,
    formulaVersions: {
      complexity:
        complexity.files.length > 0
          ? complexity.files[0].complexity?.formulaVersion ?? ""
          : "",
      hotspot: history.formulaVersions?.hotspot ?? "",
      coupling: history.formulaVersions?.coupling ?? "",
      busFactor: history.formulaVersions?.busFactor ?? "",
    },
  });

  return Object.freeze({
    report,
    discovery,
    profiled,
    complexity,
    parser,
    graph,
    history,
  });
}