# Core Analysis Engine

Deterministic repository analysis. This layer must not import from `src/cli` or `src/web`.

Modules:

- `scanner/` - repository discovery, file tree, LOC and complexity profiling.
- `git-miner/` - commit churn, bug-fix hotspots, temporal coupling, contributor bus factor.
- `parser/` - multi-language AST/import and symbol extraction.
- `graph/` - dependency graph, cycles, blast radius, and graph metrics.
- `metrics/` - aggregation, normalization, scoring, and stable ordering.

Rules: explicit file I/O adapters, pure data transformations, deterministic ordering, no network, no wall-clock dependence, and deterministic tests before UI integration.