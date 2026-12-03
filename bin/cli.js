#!/usr/bin/env node

import { readFileSync } from "node:fs";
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

function main(argv, identity) {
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

  process.stderr.write(
    `${identity.name}: ${CLI_ERROR_CODES.NOT_IMPLEMENTED}: ` +
      "repository analysis is not available in this build yet.\n",
  );
  process.stderr.write(`Run \`${identity.name} --help\` for usage.\n`);
  return EXIT_CODES.NOT_IMPLEMENTED;
}

const packageJson = readPackageJson();

process.exitCode = main(process.argv.slice(2), {
  name: packageJson.name,
  version: packageJson.version,
});