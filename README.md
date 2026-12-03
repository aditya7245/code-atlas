# CodeAtlas

Local-first Git Codebase Architecture, Dependency & Hotspot Visualizer.

CodeAtlas scans a local Git repository and computes source structure, dependency relationships, and change-history hotspots. It runs as a Node.js CLI with a local web visualizer. No telemetry. No runtime dependencies.

## Status

Foundation scaffold. See `ROADMAP.md` for the six-phase execution plan and `AGENTS.md` for engineering and visual rules.

## Requirements

- Node.js 20 or newer
- Git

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