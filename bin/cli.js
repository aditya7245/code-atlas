#!/usr/bin/env node

import { readFileSync } from "node:fs";

const packageJson = JSON.parse(
  readFileSync(new URL("../package.json", import.meta.url), "utf8"),
);

const args = process.argv.slice(2);
const command = args[0];

function printVersion() {
  process.stdout.write(`${packageJson.name} ${packageJson.version}\n`);
}

function printHelp() {
  process.stdout.write(
    [
      `${packageJson.name} ${packageJson.version}`,
      "",
      "Usage: code-atlas <command> [options]",
      "",
      "Commands:",
      "  help       Show this help",
      "  version    Print the installed version",
      "",
      "Local-first Git codebase architecture, dependency, and hotspot visualizer.",
      "",
    ].join("\n"),
  );
}

if (args.length === 0 || command === "help" || args.includes("--help") || args.includes("-h")) {
  printHelp();
} else if (command === "version" || args.includes("--version") || args.includes("-v")) {
  printVersion();
} else {
  process.stderr.write(`Unknown command: ${command}\n\n`);
  printHelp();
  process.exitCode = 1;
}