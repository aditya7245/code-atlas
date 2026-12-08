#!/usr/bin/env node

import { readFileSync } from "node:fs";
import {
  REPOSITORY_ERROR_CODES,
  RepositoryError,
} from "../src/core/scanner/errors.js";
import { analyzeRepository } from "../src/cli/analysis.js";
import { createServer as createHttpServer } from "../src/cli/server/server.js";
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

/** Whether the caller asked for the local HTTP server mode. */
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

/**
 * Run the analysis pipeline once and print a deterministic report.
 * This is the non-server command path.
 *
 * @param {object} options
 * @param {{ name: string, version: string }} identity
 * @returns {Promise<number>} a process exit code
 */
async function runAnalysis(options, identity) {
  const repository = options.repository ?? process.cwd();

  let analysis;
  try {
    analysis = await analyzeRepository({ root: repository });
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

  const { formatMetricTable } = await import("../src/core/metrics/metrics.js");
  if (options.json) {
    process.stdout.write(`${JSON.stringify(analysis.report, null, 2)}\n`);
  } else {
    process.stdout.write(`${formatMetricTable(analysis.report)}\n`);
  }
  return EXIT_CODES.SUCCESS;
}

/**
 * Run the analysis pipeline once, then start the local HTTP server that
 * serves the deterministic snapshot over a versioned JSON API and static
 * assets. The process stays alive serving requests until it is terminated.
 *
 * @param {object} options
 * @param {{ name: string, version: string }} identity
 * @returns {Promise<number>} a process exit code
 */
async function runServer(options, identity) {
  const repository = options.repository;

  let analysis;
  try {
    analysis = await analyzeRepository({ root: repository });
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

  return new Promise((resolve) => {
    const server = createHttpServer({
      report: analysis.report,
      graph: analysis.graph,
    });

    server.listen(options.port, options.host, () => {
      const address = server.address();
      const host =
        typeof address === "string" ? address : address?.address ?? options.host;
      const port =
        typeof address === "string" ? options.port : address?.port ?? options.port;
      process.stderr.write(
        `${identity.name}: server listening on http://${host}:${port}/\n`,
      );
      process.stderr.write(
        `Serving analysis for ${repository}. Use \`--no-open\` to skip browser launch.\n`,
      );
      resolve(EXIT_CODES.SUCCESS);
    });

    server.on("error", (error) => {
      process.stderr.write(
        `${identity.name}: unable to start server: ${error.message}\n`,
      );
      process.stderr.write(`Run \`${identity.name} --help\` for usage.\n`);
      resolve(EXIT_CODES.RUNTIME);
    });
  });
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

  if (options.repository === null) {
    process.stderr.write(
      `${identity.name}: ${CLI_ERROR_CODES.INVALID_REPOSITORY}: ` +
        "a repository path is required\n",
    );
    process.stderr.write(`Run \`${identity.name} --help\` for usage.\n`);
    return EXIT_CODES.USAGE;
  }

  if (isServerRequested(argv)) {
    return runServer(options, identity);
  }

  return runAnalysis(options, identity);
}

const packageJson = readPackageJson();

process.exitCode = await main(process.argv.slice(2), {
  name: packageJson.name,
  version: packageJson.version,
});
