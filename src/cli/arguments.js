/**
 * Deterministic command-line argument parsing for CodeAtlas.
 *
 * This module is pure: it accepts an array of strings and returns plain data.
 * It performs no file I/O, reads no clock, and never mutates its input.
 */

export const DEFAULT_HOST = "127.0.0.1";
export const DEFAULT_PORT = 4173;
export const DEFAULT_OPEN = true;

export const EXIT_CODES = Object.freeze({
  SUCCESS: 0,
  USAGE: 1,
  RUNTIME: 2,
  NOT_IMPLEMENTED: 3,
});

export const CLI_ERROR_CODES = Object.freeze({
  UNKNOWN_OPTION: "UNKNOWN_OPTION",
  MISSING_VALUE: "MISSING_VALUE",
  INVALID_PORT: "INVALID_PORT",
  INVALID_HOST: "INVALID_HOST",
  UNEXPECTED_ARGUMENT: "UNEXPECTED_ARGUMENT",
  INVALID_REPOSITORY: "INVALID_REPOSITORY",
  NOT_IMPLEMENTED: "NOT_IMPLEMENTED",
});

export class CliUsageError extends Error {
  constructor(code, message) {
    super(message);
    this.name = "CliUsageError";
    this.code = code;
  }
}

function quote(value) {
  const text = String(value);
  const escaped = text
    .replaceAll("\\", "\\\\")
    .replaceAll('"', '\\"')
    .replace(
      /[\u0000-\u001f\u007f]/g,
      (character) =>
        `\\u${character.charCodeAt(0).toString(16).padStart(4, "0")}`,
    );
  return `"${escaped}"`;
}

function parsePort(value) {
  if (typeof value !== "string" || !/^(0|[1-9]\d*)$/.test(value)) {
    throw new CliUsageError(
      CLI_ERROR_CODES.INVALID_PORT,
      `invalid port ${quote(value)}: expected an integer from 0 to 65535`,
    );
  }

  const port = Number(value);
  if (!Number.isSafeInteger(port) || port < 0 || port > 65535) {
    throw new CliUsageError(
      CLI_ERROR_CODES.INVALID_PORT,
      `invalid port ${quote(value)}: expected an integer from 0 to 65535`,
    );
  }

  return port;
}

function parseHost(value) {
  if (
    typeof value !== "string" ||
    value.length === 0 ||
    value.length > 255 ||
    /[\u0000-\u0020\u007f/\\]/.test(value) ||
    value.startsWith("-")
  ) {
    throw new CliUsageError(
      CLI_ERROR_CODES.INVALID_HOST,
      `invalid host ${quote(value)}: expected a non-empty address without whitespace`,
    );
  }

  return value;
}

function readOptionValue(tokens, index, optionName, token) {
  const prefix = `${optionName}=`;
  if (token.startsWith(prefix)) {
    return { value: token.slice(prefix.length), index };
  }

  if (index + 1 >= tokens.length) {
    throw new CliUsageError(
      CLI_ERROR_CODES.MISSING_VALUE,
      `option ${optionName} requires a value`,
    );
  }

  return { value: tokens[index + 1], index: index + 1 };
}

function createOptions(overrides) {
  return Object.freeze({
    help: false,
    version: false,
    host: DEFAULT_HOST,
    port: DEFAULT_PORT,
    open: DEFAULT_OPEN,
    json: false,
    repository: null,
    ...overrides,
  });
}

/**
 * Parse CodeAtlas command-line arguments.
 *
 * Supported forms:
 *   code-atlas [options] [repository]
 *   code-atlas -- [repository]
 *
 * Options:
 *   -h, --help
 *   -v, --version
 *   --host <address> | --host=<address>
 *   --port <number>  | --port=<number>
 *   --no-open
 *
 * Help and version short-circuit parsing, so `code-atlas --help --bad`
 * still prints help. A `--` terminator forces all later tokens to be
 * treated as the repository path.
 *
 * @param {string[]} argv
 * @returns {Readonly<{
 *   help: boolean,
 *   version: boolean,
 *   host: string,
 *   port: number,
 *   open: boolean,
 *   repository: string | null,
 * }>}
 */
export function parseArguments(argv) {
  if (!Array.isArray(argv)) {
    throw new TypeError("parseArguments expects an array of strings");
  }
  for (const token of argv) {
    if (typeof token !== "string") {
      throw new TypeError("parseArguments expects an array of strings");
    }
  }

  const terminatorIndex = argv.indexOf("--");
  const optionTokens =
    terminatorIndex === -1 ? argv : argv.slice(0, terminatorIndex);
  const positionalTokens =
    terminatorIndex === -1 ? [] : argv.slice(terminatorIndex + 1);

  if (argv.length === 0) {
    return createOptions({ help: true });
  }

  if (optionTokens.includes("--help") || optionTokens.includes("-h")) {
    return createOptions({ help: true });
  }
  if (optionTokens.includes("--version") || optionTokens.includes("-v")) {
    return createOptions({ version: true });
  }

  let host = DEFAULT_HOST;
  let port = DEFAULT_PORT;
  let open = DEFAULT_OPEN;
  let json = false;
  let repository = null;
  let repositoryAfterTerminator = false;

  for (let index = 0; index < optionTokens.length; index += 1) {
    const token = optionTokens[index];

    if (token === "--no-open") {
      open = false;
      continue;
    }

    if (token === "--json") {
      json = true;
      continue;
    }

    if (token === "--port" || token.startsWith("--port=")) {
      const option = readOptionValue(optionTokens, index, "--port", token);
      index = option.index;
      port = parsePort(option.value);
      continue;
    }

    if (token === "--host" || token.startsWith("--host=")) {
      const option = readOptionValue(optionTokens, index, "--host", token);
      index = option.index;
      host = parseHost(option.value);
      continue;
    }

    if (token.startsWith("-")) {
      throw new CliUsageError(
        CLI_ERROR_CODES.UNKNOWN_OPTION,
        `unknown option ${quote(token)}`,
      );
    }

    if (repository !== null) {
      throw new CliUsageError(
        CLI_ERROR_CODES.UNEXPECTED_ARGUMENT,
        `unexpected argument ${quote(token)}: only one repository may be specified`,
      );
    }

    repository = token;
  }

  for (const token of positionalTokens) {
    if (repository !== null) {
      throw new CliUsageError(
        CLI_ERROR_CODES.UNEXPECTED_ARGUMENT,
        `unexpected argument ${quote(token)}: only one repository may be specified`,
      );
    }
    repository = token;
    repositoryAfterTerminator = true;
  }

  if (repository === "") {
    throw new CliUsageError(
      CLI_ERROR_CODES.INVALID_REPOSITORY,
      "repository path must not be empty",
    );
  }

  if (!repositoryAfterTerminator && repository === "help") {
    return createOptions({ help: true });
  }
  if (!repositoryAfterTerminator && repository === "version") {
    return createOptions({ version: true });
  }

  return createOptions({ host, port, open, json, repository });
}

/**
 * Render deterministic help text.
 *
 * @param {{ name: string, version: string }} identity
 * @returns {string}
 */
export function formatHelp({ name, version }) {
  if (typeof name !== "string" || typeof version !== "string") {
    throw new TypeError("formatHelp expects a name and version");
  }

  return [
    `${name} ${version}`,
    "",
    `Usage: ${name} [options] [repository]`,
    "",
    "Local-first Git codebase architecture, dependency, and hotspot visualizer.",
    "",
    "Arguments:",
    "  repository          Path to a Git repository (default: current directory)",
    "",
    "Options:",
    "  -h, --help          Show this help and exit",
    "  -v, --version       Print the installed version and exit",
    `      --host <addr>   Address to bind the local server to (default: ${DEFAULT_HOST})`,
    `      --port <port>   Port to bind the local server to, 0-65535 (default: ${DEFAULT_PORT})`,
    "      --no-open       Do not open the visualizer in a browser",
    "      --json          Output JSON instead of a table",
    "      --              Treat the remaining arguments as the repository path",
    "",
    "Examples:",
    `  ${name} .`,
    `  ${name} ~/projects/example --port 8080`,
    `  ${name} --host ${DEFAULT_HOST} --no-open .`,
    "",
    "Exit codes:",
    `  ${EXIT_CODES.SUCCESS}  success`,
    `  ${EXIT_CODES.USAGE}  usage error`,
    `  ${EXIT_CODES.RUNTIME}  runtime error`,
    `  ${EXIT_CODES.NOT_IMPLEMENTED}  command not yet implemented`,
    "",
  ].join("\n");
}

/**
 * Render deterministic version text.
 *
 * @param {{ name: string, version: string }} identity
 * @returns {string}
 */
export function formatVersion({ name, version }) {
  if (typeof name !== "string" || typeof version !== "string") {
    throw new TypeError("formatVersion expects a name and version");
  }

  return `${name} ${version}\n`;
}