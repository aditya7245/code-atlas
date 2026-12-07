#!/usr/bin/env node

import { readFileSync } from "node:fs";
import { discoverRepository } from "../src/core/scanner/discovery.js";
import { createNodeFs } from "../src/core/scanner/node-fs.js";
import {
  REPOSITORY_ERROR_CODES,
  RepositoryError,
} from "../src/core/scanner/errors.js";
import { profileRepositoryLines } from "../src/core/scanner/profile.js";
import { profileRepositoryComplexity } from "../src/core/scanner/complexity.js";
import { aggregateMetrics } from "../src/core/metrics/metrics.js";
import {
  CLI_ERROR_CODES,
  CliUsageError,
  EXIT_CODES,
  formatHelp,
  formatVersion,
  parseArguments,
} from "../src/cli/arguments.js";

function readPackageJson() {
  return JSON.parse(
    readFileSync(new URL("../package.json", import.meta.url), "utf8"),
  );
}

/** Whether the caller asked for server mode. Server options are reserved for
 * the local HTTP server milestone; until then any server flag keeps the
 * command at the NOT_IMPLEMENTED boundary rather than running analysis. */
function isServerRequested(argv) {
  return argv.some(
    (token) =>
      token === "--no-open" ||
      token.startsWith("--port") ||
      token.startsWith("--host"),
  );
}

function exitCodeForRepositoryError(code) {
  switch (code) {
    case REPOSITORY_ERROR_CODES.INVALID_REPOSITORY:
    case REPOSITORY_ERROR_CODES.INVALID_CONFIGURATION:
      return EXIT_CODES.USAGE;
    case REPOSITORY_ERROR_CODES.NOT_A_GIT_REPOSITORY:
      return EXIT_CODES.RUNTIME;
    default:
      return EXIT_CODES.RUNTIME;
  }
}

async function runAnalysis(options, identity) {
  const repository = options.repository ?? process.cwd();

  let discovery;
  try {
    discovery = await discoverRepository({ root: repository, fs: createNodeFs() });
  } catch (error) {
    if (error instanceof RepositoryError) {
      process.stderr.write(
        `${identity.name}: ${error.code}: ${error.message}\n`,
      );
      process.stderr.write(`Run \`${identity.name} --help\` for usage.\n`);
      return exitCodeForRepositoryError(error.code);
    }
    throw error;
  }

  const profiled = await profileRepositoryLines({
    root: repository,
    files: discovery.discovery.files,
    fs: createNodeFs(),
  });

  const complexity = await profileRepositoryComplexity({
    root: repository,
    files: profiled.files,
    fs: createNodeFs(),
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
      complexity: complexity.files.length > 0
        ? complexity.files[0].complexity?.formulaVersion ?? ""
        : "",
    },
  });

  process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
  return EXIT_CODES.SUCCESS;
}

async function main(argv, identity) {
  let options;

  try {
    options = parseArguments(argv);
  } catch (error) {
    if (!(error instanceof CliUsageError)) {
      throw error;
    }

    process.stderr.write(`${identity.name}: ${error.code}: ${error.message}\n`);
    process.stderr.write(`Run \`${identity.name} --help\` for usage.\n`);
    return EXIT_CODES.USAGE;
  }

  if (options.help) {
    process.stdout.write(formatHelp(identity));
    return EXIT_CODES.SUCCESS;
  }

  if (options.version) {
    process.stdout.write(formatVersion(identity));
    return EXIT_CODES.SUCCESS;
  }

  if (options.repository === null || isServerRequested(argv)) {
    process.stderr.write(
      `${identity.name}: ${CLI_ERROR_CODES.NOT_IMPLEMENTED}: ` +
        "repository analysis is not available in this build yet.\n",
    );
    process.stderr.write(`Run \`${identity.name} --help\` for usage.\n`);
    return EXIT_CODES.NOT_IMPLEMENTED;
  }

  return runAnalysis(options, identity);
}

const packageJson = readPackageJson();

process.exitCode = await main(process.argv.slice(2), {
  name: packageJson.name,
  version: packageJson.version,
});
