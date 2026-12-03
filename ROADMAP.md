# ROADMAP.md - CodeAtlas Execution Plan

Planning horizon: approximately 24 weeks of focused part-time work. Estimates are sequencing aids, not commitments. Each phase ends with a clean, reviewable milestone commit and a passing `npm test`.

Guiding rule: core analysis and tests land before UI integration. No screen ships with invented data.

## Phase 1 - CLI Runner, Repository Scanner, Profiler, Local Server

Goal: turn a local Git repository into deterministic file, size, and complexity metrics, then serve them locally.

- [x] Finalize zero-dependency `package.json` metadata, Node engine range, `bin` mapping, and scripts.
- [x] Implement `bin/cli.js` argument parsing with `--help`, `--version`, `--port`, `--host`, and `--no-open`.
- [ ] Implement repository discovery: root detection, `.git` validation, ignore handling, symlink policy, binary detection, and file-size limits.
- [ ] Build the file tree model with normalized paths, extensions, language classification, and directory aggregates.
- [ ] Implement LOC profiling: total lines, source lines, blank lines, comment lines, and per-file/per-directory rollups.
- [ ] Implement a documented complexity proxy (for example, branch/keyword density and nesting depth) with explicit limitations.
- [ ] Add deterministic metrics aggregation and stable sorting for CLI tables and JSON output.
- [ ] Implement the local Node.js HTTP server with static file serving and versioned JSON API endpoints.
- [ ] Add path-traversal, null-byte, and symlink-escape protections to static serving.
- [ ] Render a compact CLI summary using tabular numbers and the slate palette rules.
- [ ] Create deterministic fixture repositories under `test/fixtures` for scan, ignore, binary, and LOC cases.
- [ ] Add `node --test` coverage for argument parsing, scanner rules, profiler math, and server safety.
- [ ] Verify `npm test` and a clean `git status` before the milestone commit.
- [ ] Milestone: `feat: local repository scanner, profiler, and API server`.

Exit criteria: `code-atlas <repo>` produces real repository metrics and a working localhost API; all scanner and server tests pass deterministically.

## Phase 2 - Multi-Language Dependency Parser and Graph Engine

Goal: extract imports and symbols from JavaScript/TypeScript, Python, C/C++, Java, and Go, then compute dependency structure.

- [ ] Define the language adapter interface: file classification, import extraction, symbol extraction, and parse diagnostics.
- [ ] Implement JavaScript/TypeScript parsing, including ESM, CommonJS, dynamic imports where deterministic, and re-exports.
- [ ] Implement Python parsing, including absolute/relative imports and `__init__.py` package resolution.
- [ ] Implement C/C++ parsing, including `#include`, local/system include separation, and basic macro guards.
- [ ] Implement Java parsing, including package declarations and import resolution.
- [ ] Implement Go parsing, including package clauses, import blocks, aliases, and internal package rules.
- [ ] Resolve module specifiers to repository nodes with deterministic fallback and unresolved-edge reporting.
- [ ] Build the graph model: file/symbol nodes, directed dependency edges, external nodes, and metadata.
- [ ] Implement circular dependency detection with strongly connected components and deterministic cycle ordering.
- [ ] Implement blast-radius analysis via reverse reachability and direct/indirect impact counts.
- [ ] Add graph metrics: fan-in, fan-out, degree, and module-level rollups.
- [ ] Create per-language fixtures, including valid files, malformed files, and circular dependency cases.
- [ ] Add deterministic tests for every adapter, resolver, cycle detector, and blast-radius query.
- [ ] Ensure parser failures are reported per file without aborting the whole analysis.
- [ ] Milestone: `feat: multi-language dependency graph and cycle analysis`.

Exit criteria: all five language adapters parse committed fixtures; cycles and blast radius are reproducible; unresolved imports are explicit; tests pass.

## Phase 3 - Git History Miner and Hotspot Engine

Goal: mine commit history into churn, bug-fix hotspots, temporal coupling, and contributor bus factor.

- [ ] Implement a Git log adapter using local Git commands or a deterministic fixture reader.
- [ ] Extract commit metadata: hash, author, timestamp, subject, changed files, insertions, and deletions.
- [ ] Compute per-file and per-directory churn with configurable time windows.
- [ ] Implement bug-fix keyword scoring with a documented, configurable keyword set and case rules.
- [ ] Define and document the hotspot score formula, normalization, and confidence limits.
- [ ] Build the temporal coupling matrix from co-changed files with support and confidence thresholds.
- [ ] Implement contributor analysis and bus-factor calculation per file, directory, and module.
- [ ] Add deterministic ranking and tie-breaking for hotspots, coupling pairs, and contributors.
- [ ] Create a fixture repository with fixed authors, fixed timestamps, fixed messages, and known churn.
- [ ] Add tests for keyword matching, churn aggregation, coupling thresholds, and bus-factor math.
- [ ] Verify that mining never mutates the target repository.
- [ ] Milestone: `feat: git history mining, hotspots, and temporal coupling`.

Exit criteria: hotspot, coupling, and bus-factor outputs match hand-computed fixture expectations; no wall-clock dependence; tests pass.

## Phase 4 - Interactive Dependency Graph and Command Palette

Goal: render the analysis at interactive frame rates with a keyboard-first visualizer.

- [ ] Define the frontend API client and loading/error/empty states using only local endpoints.
- [ ] Implement design tokens, dark/light themes, 1px borders, and tabular numeric typography.
- [ ] Implement Canvas rendering with viewport culling and high-DPI support.
- [ ] Implement force-directed layout with deterministic seeding and stable iteration.
- [ ] Implement hierarchical layout for module/package views.
- [ ] Add zoom, pan, fit-to-view, minimap, and keyboard navigation.
- [ ] Implement the node inspector drawer with real metrics, provenance, and related files.
- [ ] Implement `Ctrl+K` / `Cmd+K` fuzzy search over files and symbols with keyboard selection.
- [ ] Add accessible labels, focus management, and reduced-motion behavior.
- [ ] Add graph interaction tests for layout determinism, search ranking, and selection state.
- [ ] Manually verify 60 fps interaction on a large fixture repository.
- [ ] Milestone: `feat: interactive graph visualizer and command palette`.

Exit criteria: graph interactions sustain target frame rate; every displayed metric is real; search and inspector are fully keyboard operable; tests pass.

## Phase 5 - Git Time-Travel and Diff Impact Preview

Goal: replay repository evolution and preview the impact of uncommitted work.

- [ ] Define commit/release snapshot identifiers and cache invalidation rules.
- [ ] Implement time-travel scrubber over commits and release tags.
- [ ] Replay codebase growth, dependency changes, and hotspot shifts at each snapshot.
- [ ] Add a diff impact preview for staged and unstaged changes.
- [ ] Map changed files to affected dependents, cycles, and hotspots.
- [ ] Add deterministic snapshot fixtures with known growth and hotspot transitions.
- [ ] Test scrubber ordering, cache behavior, and diff impact calculations.
- [ ] Verify time-travel does not modify the working tree.
- [ ] Milestone: `feat: git time-travel and diff impact preview`.

Exit criteria: scrubber replays deterministic fixtures correctly; diff impact is explainable and testable; working tree remains untouched; tests pass.

## Phase 6 - Static Export, Benchmarking, and npm Release Prep

Goal: ship a shareable, self-contained report and publish a trustworthy package.

- [ ] Implement one-command static HTML export with embedded data, styles, and scripts.
- [ ] Ensure export is self-contained, offline-capable, and free of repository secrets.
- [ ] Add export tests for determinism, size limits, and absence of absolute machine paths.
- [ ] Build reproducible benchmarks on repositories with 10,000+ files.
- [ ] Record performance results and enforce budgets in CI or a local check script.
- [ ] Finalize `README.md`, usage examples, license, and package metadata.
- [ ] Verify `npm pack` contents and clean-install behavior on supported Node versions.
- [ ] Add release checklist and changelog process.
- [ ] Milestone: `feat: static report export, benchmarks, and release readiness`.

Exit criteria: export opens offline and contains only real data; benchmarks meet documented budgets; package installs and runs from a clean directory; tests pass.

## Cross-Phase Rules

- [ ] Keep `AGENTS.md` and this roadmap current as decisions change.
- [ ] Run `npm test` before every milestone commit.
- [ ] Keep the working tree clean and commit each completed milestone.
- [ ] Do not start UI work before the corresponding core algorithms have deterministic tests.