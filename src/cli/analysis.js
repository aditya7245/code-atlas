/**
 * Shared repository analysis pipeline used by both the CLI and the local
 * HTTP server.
 *
 * This module is thin orchestration: it calls the scanner, LOC profiler,
 * complexity profiler, and metrics aggregator in sequence and returns the
 * resulting `MetricsReport`. It performs no command-line parsing, no
 * printing, and no networking.
 *
 * The same repository state must produce a byte-identical report on every
 * run; operational metadata such as timing is not part of the returned
 * report.
 */

import { createNodeFs } from "../core/scanner/node-fs.js";
import { discoverRepository } from "../core/scanner/discovery.js";
import { profileRepositoryLines } from "../core/scanner/profile.js";
import { profileRepositoryComplexity } from "../core/scanner/complexity.js";
import { aggregateMetrics } from "../core/metrics/metrics.js";

/**
 * Run the full analysis pipeline for a repository and return the report.
 *
 * @param {object} options
 * @param {string} options.root absolute repository root used for filesystem access
 * @param {object} [options.filesystem] injected filesystem adapter; defaults to the real Node.js adapter
 * @returns {Promise<{
 *   report: import("../core/metrics/metrics.js").MetricsReport,
 *   discovery: object,
 *   profiled: object,
 *   complexity: object
 * }>}
 */
export async function analyzeRepository({ root, filesystem } = {}) {
  if (typeof root !== "string" || root.length === 0) {
    throw new TypeError("analyzeRepository requires a non-empty root path");
  }

  const fs = filesystem ?? createNodeFs();

  const discovery = await discoverRepository({ root, fs });
  const profiled = await profileRepositoryLines({
    root,
    files: discovery.discovery.files,
    fs,
  });
  const complexity = await profileRepositoryComplexity({
    root,
    files: profiled.files,
    fs,
  });

  const report = aggregateMetrics({
    repository: discovery.discovery.repository,
    counters: discovery.discovery.counters,
    languages: discovery.discovery.languages,
    profile: profiled,
    complexity: complexity,
    diagnostics: [
      ...discovery.discovery.diagnostics,
      ...profiled.diagnostics,
      ...complexity.diagnostics,
    ],
    formulaVersions: {
      complexity:
        complexity.files.length > 0
          ? complexity.files[0].complexity?.formulaVersion ?? ""
          : "",
    },
  });

  return Object.freeze({ report, discovery, profiled, complexity });
}
