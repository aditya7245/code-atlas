# CodeAtlas

Local-first Git Codebase Architecture, Dependency & Hotspot Visualizer.

CodeAtlas scans a local Git repository and computes source structure, dependency relationships, and change-history hotspots. It runs as a Node.js CLI with a local web visualizer. No telemetry. No runtime dependencies.

## Status

Phase 1 in progress. Repository discovery is implemented in `src/core/scanner`; line profiling, parsing, graph analysis, Git mining, the local server, and the web visualizer are not implemented yet. See `ROADMAP.md` for the six-phase execution plan and `AGENTS.md` for engineering and visual rules.

## Requirements

- Node.js 20 or newer
- Git

## Usage

```sh
node bin/cli.js [options] [repository]
```

| Option | Description |
| --- | --- |
| `-h`, `--help` | Show help and exit. |
| `-v`, `--version` | Print the installed version and exit. |
| `--host <address>` | Address for the local server (default `127.0.0.1`). |
| `--port <number>` | Port for the local server, `0`-`65535` (default `4173`). |
| `--no-open` | Do not open the visualizer in a browser. |
| `--` | Treat the remaining arguments as the repository path. |

The repository defaults to the current directory when options are supplied without a path. Invalid arguments print a stable error code and exit with status `1`; `--help` and `--version` exit with status `0`.

The analysis engine is still being implemented. Until the Phase 1 milestone lands, valid invocations report `NOT_IMPLEMENTED` and exit with status `3`.

## Commands

```sh
npm test
node bin/cli.js --help
node bin/cli.js --version
```

## Layout

```text
bin/       CLI entry point
src/core/  deterministic analysis engine
src/cli/   local CLI and server
src/web/   frontend visualizer
test/      node:test suites and fixture repositories
```

## License

MIT