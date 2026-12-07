import assert from "node:assert/strict";
import test from "node:test";
import {
  CLI_ERROR_CODES,
  CliUsageError,
  DEFAULT_HOST,
  DEFAULT_OPEN,
  DEFAULT_PORT,
  EXIT_CODES,
  formatHelp,
  formatVersion,
  parseArguments,
} from "../../src/cli/arguments.js";

const identity = { name: "code-atlas", version: "9.9.9" };

function expectUsageError(argv, code) {
  assert.throws(
    () => parseArguments(argv),
    (error) => {
      assert.ok(error instanceof CliUsageError);
      assert.equal(error.code, code);
      return true;
    },
  );
}

test("defaults are deterministic and bind to loopback", () => {
  assert.equal(DEFAULT_HOST, "127.0.0.1");
  assert.equal(DEFAULT_PORT, 4173);
  assert.equal(DEFAULT_OPEN, true);

  assert.deepEqual(parseArguments(["."]), {
    help: false,
    version: false,
    host: DEFAULT_HOST,
    port: DEFAULT_PORT,
    open: DEFAULT_OPEN,
    json: false,
    repository: ".",
  });
});

test("no arguments prints help", () => {
  assert.equal(parseArguments([]).help, true);
});

test("help flags short-circuit invalid trailing options", () => {
  for (const flag of ["--help", "-h"]) {
    assert.equal(parseArguments([flag, "--not-real"]).help, true);
    assert.equal(parseArguments(["--port", "nope", flag]).help, true);
  }
});

test("version flags short-circuit invalid trailing options", () => {
  for (const flag of ["--version", "-v"]) {
    assert.equal(parseArguments([flag, "--not-real"]).version, true);
  }
});

test("help wins over version regardless of order", () => {
  assert.equal(parseArguments(["--version", "--help"]).help, true);
  assert.equal(parseArguments(["--help", "--version"]).help, true);
});

test("help and version remain available as commands", () => {
  assert.equal(parseArguments(["help"]).help, true);
  assert.equal(parseArguments(["version"]).version, true);
});

test("double dash prevents help and version command aliases", () => {
  const helpRepository = parseArguments(["--", "help"]);
  assert.equal(helpRepository.help, false);
  assert.equal(helpRepository.repository, "help");

  const versionRepository = parseArguments(["--", "version"]);
  assert.equal(versionRepository.version, false);
  assert.equal(versionRepository.repository, "version");
});

test("port accepts space and equals forms", () => {
  assert.equal(parseArguments(["--port", "8080"]).port, 8080);
  assert.equal(parseArguments(["--port=8080"]).port, 8080);
  assert.equal(parseArguments(["--port", "0"]).port, 0);
  assert.equal(parseArguments(["--port", "65535"]).port, 65535);
});

test("host accepts space and equals forms", () => {
  assert.equal(parseArguments(["--host", "localhost"]).host, "localhost");
  assert.equal(parseArguments(["--host=localhost"]).host, "localhost");
  assert.equal(parseArguments(["--host", "127.0.0.1"]).host, "127.0.0.1");
  assert.equal(parseArguments(["--host=::1"]).host, "::1");
  assert.equal(parseArguments(["--host", "0.0.0.0"]).host, "0.0.0.0");
});

test("no-open disables browser launch", () => {
  assert.equal(parseArguments(["--no-open"]).open, false);
  assert.equal(parseArguments(["--no-open", "--no-open"]).open, false);
  assert.equal(parseArguments(["--no-open", "."]).open, false);
});

test("json selects machine-readable output", () => {
  assert.equal(parseArguments(["--json"]).json, true);
  assert.equal(parseArguments(["--json", "."]).json, true);
  assert.equal(parseArguments(["--no-open", "--json", "."]).json, true);
  assert.equal(parseArguments(["--json", "--no-open"]).open, false);
  assert.equal(parseArguments(["."]).json, false);
  assert.equal(parseArguments(["--no-open", "."]).json, false);
});

test("the last repeated option wins", () => {
  const options = parseArguments([
    "--port",
    "1",
    "--port=2",
    "--host",
    "localhost",
    "--host=127.0.0.1",
  ]);

  assert.equal(options.port, 2);
  assert.equal(options.host, "127.0.0.1");
});

test("options may follow the repository path", () => {
  const options = parseArguments(["repo", "--port", "3000", "--no-open"]);

  assert.equal(options.repository, "repo");
  assert.equal(options.port, 3000);
  assert.equal(options.open, false);
});

test("options without a repository leave the repository unset", () => {
  const options = parseArguments(["--port", "8080", "--no-open"]);

  assert.equal(options.repository, null);
  assert.equal(options.port, 8080);
  assert.equal(options.open, false);
});

test("double dash treats remaining tokens as the repository path", () => {
  assert.equal(parseArguments(["--", "--help"]).repository, "--help");
  assert.equal(parseArguments(["--", "-p"]).repository, "-p");
  assert.equal(parseArguments(["--", "--"]).repository, "--");
});

test("options before a terminator are still parsed", () => {
  const options = parseArguments(["--port", "1", "--", "./repo"]);

  assert.equal(options.repository, "./repo");
  assert.equal(options.port, 1);
});

test("missing option values are usage errors", () => {
  expectUsageError(["--port"], CLI_ERROR_CODES.MISSING_VALUE);
  expectUsageError(["--host"], CLI_ERROR_CODES.MISSING_VALUE);
});

test("invalid ports are rejected", () => {
  const invalidValues = [
    "",
    "abc",
    "-1",
    "1.5",
    "65536",
    "999999999999999999999",
    "08",
    "+80",
    " 80",
    "80 ",
  ];

  for (const value of invalidValues) {
    expectUsageError([`--port=${value}`], CLI_ERROR_CODES.INVALID_PORT);
    expectUsageError(["--port", value], CLI_ERROR_CODES.INVALID_PORT);
  }
});

test("invalid hosts are rejected", () => {
  const invalidValues = [
    "",
    "local host",
    "local\thost",
    "-bad",
    "a/b",
    "a\\b",
    "a\u0000b",
    "a".repeat(256),
  ];

  for (const value of invalidValues) {
    expectUsageError([`--host=${value}`], CLI_ERROR_CODES.INVALID_HOST);
    expectUsageError(["--host", value], CLI_ERROR_CODES.INVALID_HOST);
  }
});

test("unknown options are rejected", () => {
  expectUsageError(["--nope"], CLI_ERROR_CODES.UNKNOWN_OPTION);
  expectUsageError(["-x"], CLI_ERROR_CODES.UNKNOWN_OPTION);
  expectUsageError(["--no-open=true"], CLI_ERROR_CODES.UNKNOWN_OPTION);
  expectUsageError(["--help=1"], CLI_ERROR_CODES.UNKNOWN_OPTION);
  expectUsageError(["-"], CLI_ERROR_CODES.UNKNOWN_OPTION);
});

test("more than one repository is rejected", () => {
  expectUsageError(["one", "two"], CLI_ERROR_CODES.UNEXPECTED_ARGUMENT);
  expectUsageError(["--", "one", "two"], CLI_ERROR_CODES.UNEXPECTED_ARGUMENT);
});

test("empty repository paths are rejected", () => {
  expectUsageError([""], CLI_ERROR_CODES.INVALID_REPOSITORY);
  expectUsageError(["--", ""], CLI_ERROR_CODES.INVALID_REPOSITORY);
});

test("arguments must be an array of strings", () => {
  assert.throws(() => parseArguments("not-an-array"), TypeError);
  assert.throws(() => parseArguments([1]), TypeError);
  assert.throws(() => parseArguments([null]), TypeError);
});

test("help text is deterministic and documents every supported option", () => {
  const help = formatHelp(identity);

  assert.match(help, /^code-atlas 9\.9\.9\n/);
  assert.match(help, /Usage: code-atlas \[options\] \[repository\]/);
  assert.match(help, /-h, --help/);
  assert.match(help, /-v, --version/);
  assert.match(help, /--host <addr>/);
  assert.match(help, /--port <port>/);
  assert.match(help, /--no-open/);
  assert.match(help, /--\s+Treat the remaining arguments/);
  assert.match(help, /Exit codes:/);
  assert.ok(help.endsWith("\n"));
  assert.equal(formatHelp(identity), help);
});

test("version text is deterministic", () => {
  assert.equal(formatVersion(identity), "code-atlas 9.9.9\n");
  assert.equal(formatVersion(identity), formatVersion(identity));
});

test("exit codes and error codes are stable", () => {
  assert.deepEqual(EXIT_CODES, {
    SUCCESS: 0,
    USAGE: 1,
    RUNTIME: 2,
    NOT_IMPLEMENTED: 3,
  });

  assert.deepEqual(CLI_ERROR_CODES, {
    UNKNOWN_OPTION: "UNKNOWN_OPTION",
    MISSING_VALUE: "MISSING_VALUE",
    INVALID_PORT: "INVALID_PORT",
    INVALID_HOST: "INVALID_HOST",
    UNEXPECTED_ARGUMENT: "UNEXPECTED_ARGUMENT",
    INVALID_REPOSITORY: "INVALID_REPOSITORY",
    NOT_IMPLEMENTED: "NOT_IMPLEMENTED",
  });
});