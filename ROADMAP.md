# ROADMAP.md - CodeAtlas Execution Plan

Status: binding execution plan for the CodeAtlas flagship program.
Planning horizon: multi-year, roughly 18-30 months of focused part-time work. Phases 1-6 build the core product; E1-E5 are zero-cost extensions that harden, measure, and extend it. Estimates are sequencing aids, not commitments. Each phase and each extension ends with a clean, reviewable milestone commit and a passing `npm test`.

Guiding rule: core analysis and tests land before UI integration. No screen ships with invented data.

## How to use this roadmap

- Work one milestone at a time. Do not start the next phase while the current one has failing tests, an unexplained metric, or an undocumented trade-off.
- A checkbox is checked only when the item's acceptance criteria are demonstrably met, tests pass, documentation is updated, and the working tree is clean.
- Every phase produces a short defense note in `docs/DECISIONS.md` or `docs/ARCHITECTURE.md` covering the data model, algorithm, complexity, failure modes, and rejected alternatives.
- If an item grows beyond one focused sitting, split it into smaller items before starting. Large, vague items are how scope creep enters.
- Extensions are modular and independent. They consume versioned analysis output; they do not fork core algorithms.
- If an extension would require a paid service, redesign it or defer it with an ADR. The budget is zero rupees and zero dollars.

## Program-level quality gates

Every phase and extension must pass all six gates before its milestone commit:

1. Determinism gate: same input and configuration produce byte-identical output; no wall-clock, unseeded randomness, or network access in core analysis.
2. Test gate: deterministic unit tests plus fixture-based integration tests; `npm test` passes.
3. Documentation gate: `docs/ARCHITECTURE.md` and `docs/DECISIONS.md` reflect the change.
4. Performance gate: any performance claim has a reproducible benchmark and a recorded environment.
5. Cost gate: no runtime dependency, paid service, telemetry, or network requirement is introduced.
6. Explainability gate: the maintainer can explain the data structures, algorithms, edge cases, failure modes, and rejected alternatives without hand-waving.

## Phase 1 - CLI Runner, Repository Scanner, Profiler, Local Server

Goal: turn a local Git repository into deterministic file, size, and complexity metrics, then serve them locally.

- [x] Finalize zero-dependency `package.json` metadata, Node engine range, `bin` mapping, and scripts.
- [x] Implement `bin/cli.js` argument parsing with `--help`, `--version`, `--port`, `--host`, and `--no-open`.
- [x] Implement repository discovery: root detection, `.git` validation, ignore handling, symlink policy, binary detection, and file-size limits.
- [x] Build the file tree model with normalized paths, extensions, language classification, and directory aggregates.
- [x] Implement LOC profiling: total lines, source lines, blank lines, comment lines, and per-file/per-directory rollups.
- [x] Implement a documented complexity proxy (for example, branch/keyword density and nesting depth) with explicit limitations.
- [x] Add deterministic metrics aggregation and stable sorting for CLI tables and JSON output.
- [x] Implement the local Node.js HTTP server with static file serving and versioned JSON API endpoints.
- [x] Add path-traversal, null-byte, and symlink-escape protections to static serving.
- [x] Render a compact CLI summary using tabular numbers and the slate palette rules.
- [x] Create deterministic fixture repositories under `test/fixtures` for scan, ignore, binary, and LOC cases.
- [x] Add `node --test` coverage for argument parsing, scanner rules, profiler math, and server safety.
- [x] Verify `npm test` and a clean `git status` before the milestone commit.
- [x] Milestone: `feat: local repository scanner, profiler, and API server`.

Exit criteria: `code-atlas <repo>` produces real repository metrics and a working localhost API; all scanner and server tests pass deterministically.

## Phase 2 - Multi-Language Dependency Parser and Graph Engine

Goal: extract imports and symbols from JavaScript/TypeScript, Python, C/C++, Java, and Go, then compute dependency structure.

- [x] Define the language adapter interface: file classification, import extraction, symbol extraction, and parse diagnostics.
- [x] Implement JavaScript/TypeScript parsing, including ESM, CommonJS, dynamic imports where deterministic, and re-exports.
- [x] Implement Python parsing, including absolute/relative imports and `__init__.py` package resolution.
- [x] Implement C/C++ parsing, including `#include`, local/system include separation, and basic macro guards.
- [x] Implement Java parsing, including package declarations, import statements, class/interface/enum/record/annotation declarations, method and field extraction.
- [x] Implement Go parsing, including package clauses, import blocks, aliases, and internal package rules.
- [x] Resolve module specifiers to repository nodes with deterministic fallback and unresolved-edge reporting.
- [x] Build the graph model: file/symbol nodes, directed dependency edges, external nodes, and metadata.
- [x] Implement circular dependency detection with strongly connected components and deterministic cycle ordering.
- [x] Implement blast-radius analysis via reverse reachability and direct/indirect impact counts.
- [x] Add graph metrics: fan-in, fan-out, degree, and module-level rollups.
- [x] Create per-language fixtures, including valid files, malformed files, and circular dependency cases.
- [x] Add deterministic tests for every adapter, resolver, cycle detector, and blast-radius query.
- [x] Ensure parser failures are reported per file without aborting the whole analysis.
- [x] Milestone: `feat: multi-language dependency graph and cycle analysis`.

Exit criteria: all five language adapters parse committed fixtures; cycles and blast radius are reproducible; unresolved imports are explicit; tests pass.

## Phase 3 - Git History Miner and Hotspot Engine

Goal: mine commit history into churn, bug-fix hotspots, temporal coupling, and contributor bus factor.

- [x] Implement a Git log adapter using local Git commands or a deterministic fixture reader.
- [x] Extract commit metadata: hash, author, timestamp, subject, changed files, insertions, and deletions.
- [x] Compute per-file and per-directory churn with configurable time windows.
- [x] Implement bug-fix keyword scoring with a documented, configurable keyword set and case rules.
- [x] Define and document the hotspot score formula, normalization, and confidence limits.
- [x] Build the temporal coupling matrix from co-changed files with support and confidence thresholds.
- [x] Implement contributor analysis and bus-factor calculation per file, directory, and module.
- [x] Add deterministic ranking and tie-breaking for hotspots, coupling pairs, and contributors.
- [x] Create a fixture repository with fixed authors, fixed timestamps, fixed messages, and known churn.
- [x] Add tests for keyword matching, churn aggregation, coupling thresholds, and bus-factor math.
- [x] Verify that mining never mutates the target repository.
- [x] Milestone: `feat: git history mining, hotspots, and temporal coupling`.

Exit criteria: hotspot, coupling, and bus-factor outputs match hand-computed fixture expectations; no wall-clock dependence; tests pass.

## Phase 4 - Interactive Dependency Graph and Command Palette

Goal: render the analysis at interactive frame rates with a keyboard-first visualizer.

- [x] Define the frontend API client and loading/error/empty states using only local endpoints.
- [x] Implement design tokens, dark/light themes, 1px borders, and tabular numeric typography.
- [x] Implement Canvas rendering with viewport culling and high-DPI support.
- [x] Implement force-directed layout with deterministic seeding and stable iteration.
- [x] Implement hierarchical layout for module/package views.
- [x] Add zoom, pan, fit-to-view, minimap, and keyboard navigation.
- [x] Implement the node inspector drawer with real metrics, provenance, and related files.
- [x] Implement `Ctrl+K` / `Cmd+K` fuzzy search over files and symbols with keyboard selection.
- [x] Add accessible labels, focus management, and reduced-motion behavior.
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

## Zero-Cost Extension Program (₹0 / $0)

Purpose: turn the core analysis into a defensible engineering portfolio through adjacent, independently useful capabilities. Every extension is modular, deterministic, tested, and free to build and run. The budget is ₹0 / $0.

Common rules for E1-E5:

- Consume versioned `AnalysisResult` / `MetricsReport` shapes. Do not fork core algorithms.
- Add unit tests plus at least one fixture-based integration test.
- Add a failure-mode table entry and a deterministic ordering rule.
- No runtime dependency, paid API, cloud service, telemetry, or network requirement.
- Document the extension in `docs/ARCHITECTURE.md` section 11 and record design choices in `docs/DECISIONS.md`.
- Extensions land only after their prerequisite core seam exists. E4 may begin as soon as Phase 1 scanner output is stable.

### E1 - PR / Diff Impact Summaries

Goal: turn a diff into an explainable impact summary: changed files, direct and indirect dependents, affected cycles, hotspot deltas, and a plain-language risk summary.

Inputs and outputs:

- Input: working-tree, staged, or commit-range diff; base/head commit identifiers; current graph and history.
- Output: stable JSON plus a compact text summary with labeled counts and units.

Modular steps:

- [ ] Define the `DiffChange` model: status, old path, new path, insertions, deletions, binary flag.
- [ ] Implement a diff adapter using NUL-delimited local Git output for working tree, staged changes, and commit ranges.
- [ ] Normalize paths and handle renames, copies, additions, deletions, and unmerged entries deterministically.
- [ ] Compute the affected set with reverse reachability and report direct versus indirect impact counts.
- [ ] Compute hotspot deltas by comparing base and head hotspot sets; report new, cleared, and changed hotspots.
- [ ] Report cycles touched by the change and the files that enter or leave them.
- [ ] Render a deterministic text and JSON summary with stable ordering and explicit units.
- [ ] Add tests for rename, add, delete, binary, empty diff, base equal to head, and path normalization.
- [ ] Verify the adapter never mutates the working tree or index.

Acceptance criteria: two runs on the same diff produce identical output; every count is traceable to a rule; no network access; no repository mutation.

Cost: local Git only.

### E2 - Architecture Boundary Rules

Goal: evaluate declarative architecture rules against the dependency graph and report violations with file, line, rule, and explanation.

Inputs and outputs:

- Input: a JSON rule file (layer definitions, allowed and forbidden dependencies, cycle policy) and the dependency graph.
- Output: deterministic violation report in text or JSON, with stable rule and path ordering.

Modular steps:

- [ ] Define the rule schema and validation rules for malformed rule files.
- [ ] Implement a rule loader that reports schema errors as data, not crashes.
- [ ] Implement the evaluator over graph edges and strongly connected components.
- [ ] Define the violation model: rule id, severity, from, to, line, message, explanation.
- [ ] Implement deterministic violation ordering and de-duplication.
- [ ] Add text and JSON reporters; reuse the E3 SARIF builder when available.
- [ ] Add fixtures for allowed dependencies, denied dependencies, layer cycles, and malformed rules.
- [ ] Verify that rule evaluation never modifies the graph or repository.

Acceptance criteria: identical rule and graph inputs produce byte-identical reports; every violation cites a rule and location; no external linter dependency.

Cost: local computation only.

### E3 - SARIF 2.1.0 Output

Goal: emit standards-compliant SARIF 2.1.0 for CodeAtlas diagnostics so findings can be exchanged with other local tools.

Inputs and outputs:

- Input: normalized diagnostics from parser failures, unresolved imports, cycles, and E2 boundary violations.
- Output: deterministic SARIF 2.1.0 JSON with tool driver, rules, results, and locations.

Modular steps:

- [ ] Define the diagnostic normalization model shared by all producers.
- [ ] Implement a SARIF builder with a pinned SARIF version and stable rule identifiers.
- [ ] Map each diagnostic to a SARIF result with a relative artifact location and, where available, line and column.
- [ ] Ensure absolute machine paths, secrets, and repository contents are never emitted.
- [ ] Commit representative SARIF fixtures and a minimal structural validation test.
- [ ] Add a CLI option and document its exit behavior.
- [ ] Add tests for empty diagnostics, multiple diagnostics, malformed input, and deterministic serialization.

Acceptance criteria: required SARIF 2.1.0 fields are present; output is byte-identical across runs; no absolute paths; no runtime dependency.

Cost: local generation only.

### E4 - Benchmark Fixtures and Performance Evidence

Goal: produce reproducible performance evidence instead of stopwatch anecdotes.

Inputs and outputs:

- Input: a deterministic fixture generator with a fixed seed, repository sizes, and language mix.
- Output: benchmark results with environment metadata, aggregation method, and budget checks.

Modular steps:

- [ ] Implement a seeded fixture generator for small, medium, and large repositories, including binary and ignored files.
- [ ] Define benchmark scenarios: scan, parse, graph construction, search index build, and search query.
- [ ] Record command, commit, Node.js version, operating system, CPU model, run count, and aggregation method.
- [ ] Report median and p95, and compare against documented budgets.
- [ ] Commit only the generator, commands, and reviewed result summaries; do not commit generated repositories.
- [ ] Add a local check script that fails when a budget is exceeded or the environment is incomplete.
- [ ] Add tests that analysis output is identical across repeated runs while timings remain separate metadata.

Acceptance criteria: benchmarks are reproducible from committed commands; every number has units and context; no paid service; budgets are explicit.

Cost: local compute only.

### E5 - Open-Source and Real-Repository Case Studies

Goal: demonstrate the tool on real public repositories without redistributing their contents or depending on network access at runtime.

Inputs and outputs:

- Input: a pinned manifest containing repository URL, commit or tag, clone command, Node.js version, and CodeAtlas version.
- Output: a case-study report with real derived metrics, interpretation, limitations, and reproduction steps.

Modular steps:

- [ ] Define a case-study template with environment, pinned revision, commands, metrics, interpretation, and limitations.
- [ ] Create a pinned manifest for each case study; never track a moving default branch.
- [ ] Document the manual clone step; CodeAtlas itself must not clone or fetch anything.
- [ ] Record only derived metrics and small excerpts that are necessary for explanation, respecting each repository's license.
- [ ] Add a reproduction checklist that another person can follow on a clean machine.
- [ ] Add tests for the report template and manifest validation, not for the external repository contents.
- [ ] Review each case study for secrets, absolute paths, and license compliance before committing.

Acceptance criteria: another person can reproduce the reported numbers from the pinned revision; no source tree is committed; no paid service is used; every metric is real.

Cost: public repositories and local compute only.

## Out of Scope (Unless an ADR Changes It)

- Cloud sync, accounts, authentication, multi-tenant hosting, or any hosted service.
- Telemetry, analytics, crash reporting, or remote feature flags.
- AI-generated summaries, LLM calls, or paid model APIs.
- Paid APIs, paid CI, proprietary datasets, or license-restricted dependencies.
- Plugin marketplaces, remote fonts, CDN assets, or browser extensions.
- Real-time collaboration or multi-user editing.

## Cross-Phase Rules

- [ ] Keep `AGENTS.md`, `ROADMAP.md`, `docs/ARCHITECTURE.md`, and `docs/DECISIONS.md` current as decisions change.
- [ ] Run `npm test` before every milestone commit.
- [ ] Keep the working tree clean and commit each completed milestone.
- [ ] Do not start UI work before the corresponding core algorithms have deterministic tests.
- [ ] Do not claim a performance improvement without a before-and-after benchmark and a recorded environment.
- [ ] Do not add a runtime dependency, paid service, or network requirement without an ADR.
- [ ] Do not check a box without tests, documentation, and a clean tree.
- [ ] Keep the explain-and-defend notes current for every module and extension.