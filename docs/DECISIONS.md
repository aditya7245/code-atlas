# DECISIONS.md - Architecture Decision Records

Status: decision log for the CodeAtlas flagship program.
Purpose: record the context, decision, alternatives, and consequences behind non-obvious or hard-to-reverse choices. This file is the defense record for technical interviews and future maintainers.

## How to use this file

- Add a new ADR for every non-obvious or hard-to-reverse decision.
- Do not rewrite old decisions. Mark them `Superseded` and link the replacement.
- Status values: `Accepted`, `Accepted (design; implementation pending)`, `Proposed`, `Superseded`.
- Keep entries short enough to review in one sitting. Link to `docs/ARCHITECTURE.md` for the conceptual model.
- Every ADR should answer: what problem, what options, why this one, what it costs, and how it is verified.

## Index

| ADR | Decision | Status |
| --- | --- | --- |
| ADR-0001 | Zero runtime dependencies; Node.js built-ins only | Accepted |
| ADR-0002 | One-way layered architecture | Accepted |
| ADR-0003 | Determinism contract | Accepted |
| ADR-0004 | Local-first and privacy by default | Accepted |
| ADR-0005 | Canvas-first visualizer with an accessibility path | Accepted (design; implementation pending) |
| ADR-0006 | `node:test` with committed deterministic fixtures | Accepted |
| ADR-0007 | Four-document documentation system | Accepted |
| ADR-0008 | Zero-cost extension program | Accepted |
| ADR-0009 | Monochrome slate visual system | Accepted (design; implementation pending) |
| ADR-0010 | SARIF 2.1.0 diagnostic output | Proposed (design; not implemented) |
| ADR-0011 | Declarative architecture boundary rules | Proposed (design; not implemented) |
| ADR-0012 | Reproducible benchmark evidence protocol | Accepted (policy; harness pending) |
| ADR-0013 | Public-repository case studies at pinned revisions | Proposed (design; not implemented) |
| ADR-0014 | File-level dependency graph by default | Accepted (design; implementation pending) |
| ADR-0015 | Documented complexity proxy instead of full cyclomatic complexity | Accepted |
| ADR-0016 | Hand-written deterministic repository discovery | Accepted |
| ADR-0017 | Line-based LOC and comment classification | Accepted |
| ADR-0018 | Deterministic metrics aggregation with stable ordering | Accepted |
| ADR-0019 | Local HTTP server with versioned JSON API and safety-guarded static serving | Accepted |
| ADR-0020 | CLI emits a compact table by default and JSON with `--json` | Accepted |
| ADR-0021 | Committed deterministic fixture repositories | Accepted |
| ADR-0022 | Lexical parser with comment/string masking for JavaScript/TypeScript | Accepted |
| ADR-0023 | Lexical parser with comment/string masking for Python | Accepted |
| ADR-0024 | Lexical parser with comment/string masking for C/C++ | Accepted |
| ADR-0025 | Lexical parser with comment/string masking for Java | Accepted |
| ADR-0026 | Lexical parser with comment/string masking for Go | Accepted |
| ADR-0027 | Git history mining via `git log --numstat` | Accepted |
| ADR-0028 | Bug-fix classification via keyword matching | Accepted |
| ADR-0029 | Hotspot scoring formula (churn, bug-fix, recency) | Accepted |
| ADR-0030 | Temporal coupling via co-change support and confidence | Accepted |
| ADR-0031 | Bus factor via contributor concentration threshold | Accepted |

## ADR-0001: Zero runtime dependencies; Node.js built-ins only

Status: Accepted.

Context: CodeAtlas must be installable and runnable locally without a supply-chain audit, license review, or network fetch. The core work is file walking, text scanning, graph algorithms, Git parsing, and HTTP serving, all of which Node.js built-ins can support. A dependency would add install weight, version drift, and a class of nondeterminism that conflicts with the flagship standard.

Decision: ship with zero runtime dependencies and zero development dependencies by default. Use `node:fs`, `node:path`, `node:http`, `node:child_process`, `node:test`, and other built-ins. Adding any dependency requires an ADR with license review, replacement analysis, and a justification that `node:test` and built-ins cannot satisfy.

Alternatives considered:

- Use a parser library such as a JavaScript parser or tree-sitter binding. Rejected for the initial scope because it adds native/build complexity and weakens the zero-dependency guarantee.
- Use a graph library. Rejected because the required algorithms (SCC, reverse reachability, deterministic ordering) are small and benefit from being inspectable.
- Use a CLI framework. Rejected because the argument surface is small and already deterministic.

Consequences: more code and tests are written in-house; parsing is intentionally lexical rather than a full AST; the project remains easy to install and audit. The cost is reduced language coverage and a maintenance burden for edge cases.

Verification: `package.json` declares empty `dependencies` and `devDependencies`; tests assert this.

## ADR-0002: One-way layered architecture

Status: Accepted.

Context: The system has four distinct concerns: deterministic analysis, local serving, command-line orchestration, and browser rendering. Mixing them would make the core hard to test and would let UI assumptions leak into algorithms.

Decision: enforce `bin/cli.js -> src/cli -> src/core`, with `src/web` consuming only the local API and `src/extensions` depending on core and CLI but never the reverse. `src/core` must not import from any upper layer.

Alternatives considered:

- A single process with shared globals. Rejected because it hides dependencies and makes determinism hard to prove.
- A plugin architecture with dynamic loading. Rejected as unnecessary complexity for a local tool and a security risk.
- A client-server split with the core in the browser. Rejected because Git and filesystem access must stay local and controlled.

Consequences: explicit data contracts between layers; some serialization and duplication; a clear place for tests. The architecture is documented in `docs/ARCHITECTURE.md` section 3.

Verification: module READMEs state the rule; future import-boundary tests will enforce it.

## ADR-0003: Determinism contract

Status: Accepted.

Context: Reproducible analysis is the core value proposition. If output depends on the current time, locale, timezone, hash iteration order, unseeded randomness, or network state, results cannot be tested, exported, or defended.

Decision: core analysis must be a pure function of repository state and explicit configuration. No wall-clock reads, no network access, no unseeded randomness, no locale-dependent formatting, and no hidden caching that changes results. All lists use documented total comparators. Floating-point values are rounded to a fixed precision before serialization. Run metadata is separated from the deterministic payload.

Alternatives considered:

- Include timestamps in output and accept nondeterminism. Rejected because it breaks byte-identical tests and exports.
- Use randomized layout for visual variety. Rejected; use a recorded seed instead.
- Cache results opportunistically. Rejected unless the cache key includes every input and the result is provably identical.

Consequences: time windows must be explicit configuration; layout uses seeded pseudo-randomness; some operational context is excluded from fingerprints. Tests can compare output byte-for-byte.

Verification: determinism tests run the same input twice and compare payloads; shuffled inputs must produce canonical output.

## ADR-0004: Local-first and privacy by default

Status: Accepted.

Context: CodeAtlas reads private source code and Git history. Sending repository contents to a service, collecting telemetry, or requiring an account would violate user trust and the zero-cost goal.

Decision: bind the local server to `127.0.0.1` by default; never make remote calls; never collect telemetry; never parse secrets or `.env` files for content; never embed absolute paths or secrets in exports. Static serving rejects path traversal, null bytes, and symlink escapes.

Alternatives considered:

- Hosted analysis service. Rejected because it requires a backend, accounts, and a privacy model.
- Optional telemetry. Rejected because it conflicts with local-first guarantees and adds a vendor.
- Cloud sync. Rejected; explicit user-initiated export is the only sharing path.

Consequences: no collaboration or cloud features; the user runs the tool locally; exports must be sanitized before sharing. The server is explicitly a local developer tool, not a multi-tenant service.

Verification: server safety tests, export sanitization tests, and dependency/network policy tests.

## ADR-0005: Canvas-first visualizer with an accessibility path

Status: Accepted (design; implementation pending).

Context: Dependency graphs can contain thousands of nodes and edges. DOM-based rendering would not sustain the interaction budget, while an inaccessible canvas would exclude keyboard and screen-reader users.

Decision: use HTML5 Canvas for the main graph with viewport culling and high-DPI support. Use SVG only where DOM semantics and accessibility require it. Provide a keyboard-operable inspector, command palette, focus management, and a text alternative for canvas content.

Alternatives considered:

- SVG-only rendering. Rejected for large graphs because of DOM node overhead.
- Canvas-only with no alternative. Rejected because it fails accessibility requirements.
- WebGL rendering. Rejected for the initial scope because it adds complexity and driver variance without a proven need.

Consequences: custom hit testing and focus handling; accessibility requires deliberate design; the visualizer can remain responsive at scale. Motion respects `prefers-reduced-motion`.

Verification: interaction tests, keyboard navigation tests, and manual frame-rate checks.

## ADR-0006: `node:test` with committed deterministic fixtures

Status: Accepted.

Context: The project must remain dependency-free and tests must be reproducible on any supported Node.js version. External runners add install weight and configuration drift; real repositories add network, license, and nondeterminism problems.

Decision: use the built-in `node --test` runner. Commit fixtures or generate them deterministically with a recorded seed. Never depend on the developer's real repositories, network, current time, locale, or timezone.

Alternatives considered:

- Jest or Vitest. Rejected because they add development dependencies and configuration.
- Real-repository integration tests. Rejected because they are slow, network-dependent, and not reproducible.
- Snapshot-heavy testing. Allowed only for reviewed deterministic snapshots.

Consequences: less mocking ergonomics; tests must be explicit about inputs and expected outputs. The suite stays fast and portable.

Verification: `npm test` passes with no external services.

## ADR-0007: Four-document documentation system

Status: Accepted.

Context: A multi-year solo project needs durable knowledge that survives context loss and supports interview defense. A single README cannot hold the constitution, plan, architecture, and decision rationale without becoming contradictory.

Decision: maintain four documents with distinct roles:

- `AGENTS.md`: binding engineering and visual constitution.
- `ROADMAP.md`: sequenced execution plan and zero-cost extension program.
- `docs/ARCHITECTURE.md`: conceptual architecture organized by data flow, modules, models, algorithms, invariants, and failure modes.
- `docs/DECISIONS.md`: ADRs with context, alternatives, and consequences.

Module-local `README.md` files record local constraints. Architecture and decision updates land in the same commit as behavior changes.

Alternatives considered:

- README-only documentation. Rejected because it mixes rules, status, and rationale.
- Wiki or external docs. Rejected because it is not versioned with the code and may not be local.
- No decision log. Rejected because it loses the reasoning that makes the design defensible.

Consequences: documentation overhead per milestone; a durable, reviewable knowledge base; clearer onboarding for the maintainer and reviewers.

Verification: milestone review checks that all four documents are consistent.

## ADR-0008: Zero-cost extension program

Status: Accepted.

Context: The flagship standard calls for adjacent capabilities that demonstrate systems engineering without turning the project into a paid product or a demo. The budget is zero rupees and zero dollars.

Decision: implement five extensions as modular, deterministic, tested units:

- E1 PR / diff impact summaries.
- E2 architecture boundary rules.
- E3 SARIF 2.1.0 output.
- E4 benchmark fixtures and performance evidence.
- E5 open-source / real-repository case studies.

Extensions consume versioned analysis output and never fork core algorithms. No paid API, cloud service, telemetry, or runtime dependency is allowed.

Alternatives considered:

- Paid analysis APIs. Rejected because they add cost, network dependency, and privacy risk.
- Cloud-hosted benchmarks. Rejected because they are not reproducible or free.
- A plugin marketplace. Rejected as scope creep and a security surface.

Consequences: some capabilities are implemented in-house; extension sequencing is constrained by core seams; the project remains free to build and run.

Verification: extension checklists in `ROADMAP.md` and extension seams in `docs/ARCHITECTURE.md` section 11.

## ADR-0009: Monochrome slate visual system

Status: Accepted (design; implementation pending).

Context: The visualizer must encode risk and structure without relying on decorative color, gradients, glow, or animation. A restrained palette also improves accessibility and keeps attention on data.

Decision: use the dark-first slate palette defined in `AGENTS.md`, with light mode as a first-class alternative. Graph encoding uses size, position, and a restrained opacity ramp. Status and risk remain legible without color alone. Elevation comes from surface steps and 1px borders.

Alternatives considered:

- Rainbow or category colors. Rejected because they add decorative noise and fail color-blind accessibility.
- Neon or glassmorphism. Rejected as anti-slop patterns.
- Light-only design. Rejected because dark is the default and both themes must be usable.

Consequences: a more restrained visual identity; status must use labels and shapes as well as tone; implementation must verify contrast in both themes.

Verification: visual review and contrast checks in both themes.

## ADR-0010: SARIF 2.1.0 diagnostic output

Status: Proposed (design; not implemented).

Context: CodeAtlas produces structured diagnostics (parse failures, unresolved imports, cycles, boundary violations). A standard interchange format makes those findings usable by other local tools and demonstrates standards literacy.

Decision: emit SARIF 2.1.0 for diagnostics, with a pinned schema version, stable rule identifiers, relative artifact locations, and no absolute paths or secrets. Add committed fixtures and a minimal structural validation test. Do not add a runtime dependency for schema validation.

Alternatives considered:

- Custom JSON only. Rejected as insufficient for interchange.
- HTML-only reports. Rejected because they are not machine-readable.
- A full JSON Schema validator dependency. Rejected for now; use a minimal structural validator and documented limitations.

Consequences: mapping work for each diagnostic type; schema maintenance; SARIF covers diagnostics, not every metric. The output must remain deterministic and sanitized.

Verification: SARIF fixture tests, determinism tests, and path/secret sanitization tests.

## ADR-0011: Declarative architecture boundary rules

Status: Proposed (design; not implemented).

Context: Layer boundaries and dependency rules are easy to state in prose and easy to violate in code. A local, declarative rule format makes architecture enforceable without a paid service or a heavyweight external linter.

Decision: define a JSON rule schema for layers, allowed and forbidden dependencies, and cycle policy. Evaluate rules over the dependency graph and report violations with rule id, severity, file, line, and explanation. Reuse the E3 SARIF builder for interchange.

Alternatives considered:

- An external dependency-cruiser configuration. Rejected because it adds a runtime/dev dependency and a separate configuration ecosystem.
- ESLint boundary plugins. Rejected because they are JavaScript-specific and do not cover the multi-language graph.
- Prose-only rules. Rejected because they are not enforceable.

Consequences: a small rule language to design, validate, and test; rule files become part of the repository contract; violations are diagnostics, not crashes.

Verification: rule fixtures for allowed, denied, cyclic, and malformed rules; deterministic violation ordering.

## ADR-0012: Reproducible benchmark evidence protocol

Status: Accepted (policy; harness pending).

Context: Performance claims are only credible when they are reproducible and contextualized. Stopwatch anecdotes and cross-machine comparisons are not evidence.

Decision: every performance claim must include the commit, Node.js version, operating system, CPU model, exact command, fixture seed, run count, aggregation method (median and p95), and the budget being compared. Benchmarks use deterministic fixtures and report timings separately from analysis output.

Alternatives considered:

- Single-run timings. Rejected because they are noisy and not reproducible.
- Cloud benchmark services. Rejected because of cost and environment variance.
- No published benchmarks. Rejected because it weakens the flagship standard.

Consequences: benchmark maintenance; results may vary across machines; relative budgets and recorded environments are preferred over absolute claims.

Verification: benchmark records and budget-check script; tests assert output determinism while timings remain metadata.

## ADR-0013: Public-repository case studies at pinned revisions

Status: Proposed (design; not implemented).

Context: Synthetic fixtures prove correctness; real repositories prove usefulness. Real repositories also introduce licensing, size, and reproducibility concerns.

Decision: conduct case studies manually against public repositories at pinned commits or tags. Record the repository URL, revision, clone command, Node.js version, and CodeAtlas version. Commit only derived metrics, small necessary excerpts, and reproduction instructions. Do not commit the source tree. CodeAtlas itself must not clone or fetch anything at runtime.

Alternatives considered:

- Bundling real repositories in the repository. Rejected because of size and license risk.
- Tracking a moving default branch. Rejected because results would not be reproducible.
- Synthetic-only evidence. Rejected because it does not demonstrate real-world behavior.

Consequences: manual effort and license review per case study; reproducible public evidence; no network dependency in the tool.

Verification: case-study manifest and reproduction checklist; review for secrets, absolute paths, and license compliance.

## ADR-0014: File-level dependency graph by default

Status: Accepted (design; implementation pending).

Context: Symbol-level graphs are more precise but much larger and harder to compute deterministically across five languages. File-level graphs are stable, cheap, and sufficient for architecture, cycles, and blast radius.

Decision: make file-level nodes and edges the default graph. Symbol records are extracted and available for search and inspection, but symbol-level edges are optional and opt-in.

Alternatives considered:

- Symbol-level graph by default. Rejected for the initial scope because of size and cross-language complexity.
- Directory-level graph only. Rejected because it hides file-level cycles and impact.
- No graph. Rejected because dependency structure is a core feature.

Consequences: some symbol-level precision is deferred; the graph remains responsive and explainable; symbol data is not wasted.

Verification: graph tests at file level; future opt-in symbol edges must preserve determinism.

## ADR-0015: Documented complexity proxy instead of full cyclomatic complexity

Status: Accepted.

Context: True cyclomatic complexity requires a full AST and control-flow graph per language. With zero dependencies and five languages, that is a large, error-prone effort. A transparent proxy can still surface risky files if its limitations are explicit.

Decision: compute a complexity proxy from branch/keyword density and maximum nesting depth. Publish the formula, version, inputs, and limitations. Label it as a proxy, never as cyclomatic complexity. Do not rank files on a score whose formula is undocumented.

Alternatives considered:

- Full cyclomatic complexity per language. Rejected for the initial scope; revisit with an ADR if a parser dependency is justified.
- Line count only. Rejected because it misses branching and nesting risk.
- No complexity metric. Rejected because hotspot prioritization benefits from structural risk.

Consequences: the proxy is heuristic and language-sensitive; it must be explained and versioned; users must not treat it as a precise defect predictor.

Verification: formula tests, per-language fixtures, and documentation of limitations.

## ADR-0016: Hand-written deterministic repository discovery

Status: Accepted.

Context: Phase 1 requires repository discovery with root detection, `.git` validation, ignore handling, symlink policy, binary detection, and file-size limits. The project has zero runtime dependencies, and Git's ignore semantics are subtle enough that an incorrect shortcut would silently change which files are analyzed. Discovery must also be deterministic and must never mutate the target repository.

Decision: implement discovery as a direct `lstat`-based walker. Resolve the caller path with `realpath`, walk upward to the nearest `.git` directory or worktree pointer, and read only `HEAD`, the active loose ref, `packed-refs`, and the worktree `gitdir` pointer. Build ignore rules from built-in defaults, `.git/info/exclude`, and each directory's `.gitignore` from the root downward, with last-match-wins semantics. Never follow symlinks encountered during the walk. Skip secret-like files by name before opening them. Read at most `min(size, sniffBytes)` bytes and classify a NUL byte as binary. Sort every output collection with a code-unit comparator and compute a root fingerprint from normalized file metadata.

Alternatives considered:

- `git ls-files` or another Git porcelain command. Rejected because it depends on the index rather than the working tree, adds a Git-version and locale dependency, and does not report the same ignore/binary/size policy as data.
- The `ignore` npm package. Rejected because it is a runtime dependency and would import a second, less inspectable matching implementation.
- Following symlinks. Rejected because it enables cycles, duplicate paths, and escapes outside the repository root, all of which undermine determinism and privacy.
- Reading whole files for binary detection. Rejected because it makes discovery memory- and time-proportional to repository size rather than to the bounded sniff window.
- Content-based secret detection. Rejected because it would require opening files that may contain secrets; a conservative name policy is safer and is documented as a limitation.

Consequences: the ignore matcher covers a documented subset rather than every gitignore feature (no global excludes or `core.excludesFile`), matching is case-sensitive on every platform, secret-like but harmless files such as `.env.example` are skipped, and UTF-16 text is classified as binary by the NUL heuristic. These limits are explicit in `docs/ARCHITECTURE.md` and covered by tests. A future change that needs full gitignore compatibility must add an ADR and a replacement analysis.

Verification: unit tests for root detection, worktree metadata, loose and packed refs, malformed refs, ignore precedence and wildcards, symlink escape/broken/loop handling, binary/oversized/secret policies, unreadable entries, and byte-identical repeated runs; plus a real scan of this repository through `discoverRepository`.

## ADR-0017: Line-based LOC and comment classification

Status: Accepted.

Context: Phase 1 requires total, source, blank, and comment line counts with per-file and per-directory rollups. A full parser per language would add dependencies or a large hand-written grammar, and shelling out to `wc` would add platform, locale, and version variance. The project needs a deterministic, explainable definition that can be defended without claiming parser-grade accuracy.

Decision: count lines by splitting on CRLF, CR, or LF, with a trailing newline not creating an extra line and an empty file having zero lines. Classify each line as source, comment, or blank using a per-language table of line-comment tokens and block-comment pairs. Track block-comment state across lines, skip quoted strings with backslash escapes, and support nested block comments for Haskell, Kotlin, Rust, and Swift. A line with code and a trailing comment is source; only comment-only lines are comments. Fill `contentHash` with SHA-256 of the raw bytes. Produce directory line rollups through the existing `buildFileTree` aggregate rather than a second aggregation algorithm. Reject missing, unreadable, non-regular, binary, oversized, and malformed inputs as diagnostics with null counts.

Alternatives considered:

- A full parser or tree-sitter dependency. Rejected because it violates the zero-dependency policy and adds build/version complexity for a metric that is explicitly a heuristic.
- Shelling out to `wc` or another platform tool. Rejected because output and behavior vary by platform and locale, and it would not provide content hashes or structured diagnostics.
- Counting every non-blank line as source. Rejected because comment-only files and comment-heavy files would be indistinguishable from code.
- Counting a code line with a trailing comment as a comment line. Rejected because it would make categories overlap and require column-level attribution; source wins and the total remains exact.
- Streaming line counts without reading whole files. Rejected for the initial cap because exact SHA-256 content hashes and simple deterministic code are more valuable than constant-memory behavior at the 1 MiB default limit.
- `O_NOFOLLOW` opens. Rejected as the primary mechanism because it is not portable across every supported Node.js/platform combination; `lstat` plus a regular-file check is used instead, with the residual TOCTOU documented.

Consequences: the profiler is deterministic and dependency-free, but it is not a parser. Multi-line template literals, regular-expression literals, here-documents, Python triple-quoted strings, and unusual nested comment syntax can be misclassified. The default file cap bounds memory, and larger files are reported rather than read. The `lstat`-then-read sequence has a documented residual race for a local attacker who can swap a path between calls. These limits are explicit in `docs/ARCHITECTURE.md` and covered by tests.

Verification: unit tests for empty input, trailing newlines, CRLF/CR/LF, line/block/nested comments, strings containing comment markers, BOM handling, unterminated blocks, language-specific tokens, content hashes, missing/unreadable/non-regular/binary/oversized files, invalid paths and records, directory rollups, determinism across runs and input orders, and a real profile of this repository through `discoverRepository` plus `profileRepositoryLines`.

## ADR-0018: Deterministic metrics aggregation with stable ordering

Status: Accepted.

Context: Phase 1 needs to turn scanner, profiler, and complexity output into a single labeled, sourced report with stable ordering for CLI tables and JSON output. The aggregation must not fabricate values for missing data, must not leak absolute paths, and must be byte-identical across runs.

Decision: implement `src/core/metrics` as a pure aggregation layer. Every metric carries `id`, `label`, `value`, `unit`, `source`, and `explanation`; `null` means unavailable and is never coerced to `0`. Metric ids use a dotted section-group-name convention (`scanner.files.included`, `aggregate.lines.sourcePercent`). Sections follow a fixed canonical order; the flattened metrics array sorts by `compareMetrics` (id, label, source, value), a total order. Ranks use competition ranking within a section. Derived values round to fixed precision before serialization, and every formula version is recorded in `formulaVersions`. Missing input sections emit an unavailable metric plus a `METRICS_MISSING_SECTION` diagnostic; division by zero yields `null` plus `METRICS_DIVISION_BY_ZERO`; invalid entries are dropped with a `METRICS_INVALID_METRIC` diagnostic.

Alternatives considered:

- Fabricate zeros for missing inputs. Rejected because a zero looks like a measured value and would mislead readers; an explicit unavailable metric with a diagnostic is honest and testable.
- Rank metrics globally by value. Rejected because metrics carry different units; cross-unit ranking is meaningless, so ranks are scoped to sections.
- Rank with distinct positions for ties. Rejected because competition ranking is the standard, explainable interpretation of "rank" and remains deterministic with an id tie-break.
- Let value rounding happen per stage. Rejected; rounding exactly once at emission, with precision recorded in `formulaVersions`, avoids double-rounding drift.

Consequences: the flattened array duplicates section membership (each metric lives in both `sections` and `metrics`), which is intentional — tables and JSON output share one ordering while readers retain grouping. Parser, graph, and history metrics are not yet produced; their sections emit unavailable metrics until Phases 2-3.

Verification: unit tests for metric contracts, section and metric ordering, ranks, rounding, missing-section and division-by-zero diagnostics, no absolute paths in output, determinism across runs and input orders, plus a CLI end-to-end test that scans this repository and compares two runs byte-for-byte.

## ADR-0019: Local HTTP server with versioned JSON API and safety-guarded static serving

Status: Accepted.

Context: Phase 1 requires a local HTTP server that exposes the analysis results as versioned JSON and (later) serves the visualizer's static assets. The server runs on the developer's machine and can read the repository, so it must be confined to `127.0.0.1`, must never leak absolute paths or repository contents in errors, and must reject path traversal, null bytes, and symlink escapes in static requests. It must use only Node.js built-ins (ADR-0001).

Decision: implement `src/cli/server` as an `http` server that binds to `127.0.0.1` by default, runs the analysis pipeline once at startup, and serves every request from the frozen `MetricsReport` snapshot. It exposes `GET /api/v1/health` and `GET /api/v1/analysis` with a stable JSON error shape, and serves static assets from a document root only after normalizing and containment-checking the request path. Static rejections (null byte, traversal, symlink escape) return stable 400 JSON errors; missing assets return 404. The server is started from `bin/cli.js` when `--port`, `--host`, or `--no-open` is passed together with a repository.

Alternatives considered:

- Re-run analysis on every request. Rejected because it would make response latency variable and could produce non-deterministic or changing payloads; a frozen snapshot guarantees byte-identical responses.
- A full web framework (Express-like). Rejected because it adds a runtime dependency; the route surface is small enough for `node:http`.
- Bind to `0.0.0.0` or allow `--host` any address. Rejected because the server must be local-only by default (ADR-0004); `--host` is still accepted but defaults to loopback.
- Follow symlinks when serving static assets. Rejected because symlink escapes could expose files outside the document root; `lstat` plus containment checking is safer.
- Serve static assets without containment checks. Rejected because path traversal and null bytes would expose arbitrary filesystem files.

Consequences: the snapshot is stale for as long as the server runs (acceptable for a local dev tool); a dedicated static document root (`src/web/public`) exists but is empty until the Phase 4 UI lands, so static requests currently return 404. The HTTP layer stays free of analysis concerns.

Verification: server unit tests for health, analysis, byte-identical responses across instances, 404/405 handling, loopback binding, and 503 when no report; safety tests for null byte, path traversal, symlink escape, missing-asset 404 without path leakage, and MIME typing; CLI integration test that starts the server and confirms it binds rather than reporting unimplemented; `npm test` passes.

## ADR-0020: CLI emits a compact table by default and JSON with `--json`

Status: Accepted.

Context: Phase 1 needs a human-readable terminal summary of repository metrics as well as a machine-readable output for scripting and extensions. Committing to only JSON makes day-to-day terminal use verbose; committing to only a table breaks scripting. The metrics table renderer (`formatMetricTable`) already exists in `src/core/metrics` with deterministic ordering, right-aligned numeric values, and no ANSI escapes.

Decision: `bin/cli.js` renders a compact, fixed-width text table by default (`id`, `value`, `unit`, `source`, `rank`, `explanation` columns) and emits the full `MetricsReport` as JSON only when `--json` is passed. Table output contains no ANSI escapes, colors, or absolute paths, so it is safe to log, diff, and redirect. The `--json` path serializes the same `MetricsReport` the HTTP server serves, keeping CLI and API output consistent.

Alternatives considered:

- JSON only. Rejected because it is hostile to terminal use and fails the "compact CLI summary" roadmap item.
- Table only. Rejected because scripting, extensions, and tests need stable machine-readable output.
- Always table, with a separate export command for JSON. Rejected as scope creep for Phase 1; a flag is simpler and defers export design to Phase 6.
- ANSI colors from the slate palette. Rejected because CLI output must remain deterministic and pipe-friendly; color theming belongs to the web UI (Phase 4, ADR-0009).

Consequences: users must pass `--json` for machine consumption; the default command no longer produces parseable JSON. Help text documents `--json`. Existing JSON-based tests were updated to use `--json`.

Verification: argument-parsing tests cover `--json`; CLI integration tests cover the default table run, the `--json` run, determinism across runs, and absence of absolute paths; `npm test` passes.

## ADR-0021: Committed deterministic fixture repositories

Status: Accepted.

Context: Phase 1 requires deterministic fixture repositories for scanner, ignore, binary, and LOC testing. The roadmap mandates fixtures that are committed (not generated at test time), use fixed authors/timestamps/messages, and cover the key scanner policies. Tests must not depend on the developer's real repositories, network, current time, or unseeded randomness.

Decision: create seven committed fixture repositories under `test/fixtures/`:

1. `scan-basic` — multi-language source files with standard ignore patterns
2. `ignore-patterns` — complex `.gitignore` scenarios including negation and nesting
3. `binary-files` — NUL bytes, UTF-16 BOMs, magic bytes, oversized files
4. `loc-cases` — line counting edge cases across languages and encodings
5. `symlink-cases` — file/dir symlinks, broken, escape, and loop symlinks
6. `secret-files` — secret-like filenames skipped by name policy
7. `git-metadata` — multiple commits, tags, branches for Git miner testing

Fixtures are generated by `test/fixtures/generate.js` using fixed `GIT_AUTHOR_DATE`/`GIT_COMMITTER_DATE` and a fixed author identity. The generator is the source of truth; committed fixtures must match its output. The test runner is configured to only execute `test/**/*.test.js` so fixture source files are not run as tests.

Alternatives considered:

- In-memory fixtures only (current `memory-fs.js`). Retained for unit tests because they are faster and allow error injection, but insufficient for integration tests that exercise the real filesystem and Git metadata.
- Generating fixtures at test setup time. Rejected because it adds runtime overhead, nondeterminism across platforms, and makes manual inspection harder.
- Using real public repositories as fixtures. Rejected because they are not deterministic, may change, have license concerns, and require network access.
- A single monolithic fixture. Rejected because focused fixtures make failure diagnosis easier and test different policies in isolation.

Consequences: fixture repositories increase repository size slightly (~50 KB) but provide a stable, inspectable test bed. The generator script must be kept in sync with any fixture changes. CLI integration tests now run against `scan-basic` instead of the main repository, making them stable against main repo changes.

Verification: `npm test` passes; fixture generator is deterministic (same output on repeated runs); CLI integration tests are stable; fixture repositories can be manually inspected with `code-atlas test/fixtures/scan-basic`.

## ADR-0022: Lexical parser with comment/string masking for JavaScript/TypeScript

Status: Accepted.

Context: Phase 2 requires extracting imports and symbols from JavaScript/TypeScript files. A full AST parser (e.g., TypeScript compiler API, Babel, or tree-sitter) would add runtime or native dependencies, violating the zero-dependency policy (ADR-0001). The parser must be deterministic, fast, and produce byte-identical output across runs.

Decision: implement a lexical parser using regex-based scanning with comment and string masking. The parser:
- Masks line comments (`//`), block comments (`/* */`), string literals (`'`, `"`, `` ` ``) before scanning for patterns.
- Extracts ESM imports (named, default, namespace, side-effect), CommonJS `require`, dynamic `import()` with literal strings, and re-exports (`export ... from`, `export * from`).
- Extracts symbols: functions, classes, variables (const/let/var), methods, getters/setters, interfaces, type aliases, enums.
- Tracks export status via `export` keyword prefix and `export { ... }` declarations.
- Reports diagnostics for read errors and unsupported constructs; never crashes on malformed input.
- Uses the global `adapterRegistry` for language dispatch; extensible for future languages.

The adapter interface (`BaseAdapter`) defines a contract: `extract(text, filePath) -> { symbols, imports, diagnostics }`. Adapters are pure functions with no side effects.

JavaScript/TypeScript adapter implementation details:
- Single-pass masking produces a masked text and a line map for accurate line numbers.
- Patterns are applied in order of specificity (e.g., `import default, { named } from` before `import { named } from`).
- Named imports/exports are sorted alphabetically for deterministic ordering.
- Dynamic imports with template literals or variables are excluded (non-deterministic).
- Class context is tracked via brace depth to distinguish methods from functions.
- End line estimation uses brace matching for block-bodied declarations.

Limitations (explicit and documented):
- Not a full parser; operates on lexical tokens only.
- Does not resolve module specifiers to files (deferred to graph phase).
- Does not handle complex TypeScript constructs (conditional types, mapped types, etc.) as symbols.
- Arrow function expressions assigned to variables are detected; standalone arrows are not.
- `export default` anonymous declarations may not produce a named symbol.
- Nested block comments are handled only for languages that support them (handled by masking logic).

Alternatives considered:

- Full TypeScript compiler API. Rejected: adds ~50 MB dependency, native build steps, and version coupling.
- Babel parser. Rejected: runtime dependency; slower; requires configuration.
- tree-sitter with native bindings. Rejected: native dependency; platform-specific builds; version management.
- `acorn`/`acorn-loose`. Rejected: runtime dependency; still requires AST traversal code.
- Shelling out to `tsc` or `eslint`. Rejected: not deterministic across versions; requires external tooling.
- No parser (defer to later). Rejected: dependency analysis is a core feature.

Consequences: zero runtime dependencies maintained; parser is fast (~1-2 ms per file); output is byte-identical across runs; limitations are explicit in `docs/ARCHITECTURE.md` section 6.2. Future language adapters (Python, C/C++, Java, Go) follow the same interface.

Verification: 180+ unit tests covering imports, exports, symbols, masking, edge cases, and determinism; integration tests via `parseRepository`; all tests pass deterministically.

## ADR-0023: Lexical parser with comment/string masking for Python

Status: Accepted.

Context: Phase 2 requires extracting imports and symbols from Python files. A full AST parser (e.g., Python's `ast` module via a subprocess, or a Node.js Python parser) would add runtime dependencies or complexity, violating the zero-dependency policy (ADR-0001). The parser must be deterministic, fast, and produce byte-identical output across runs.

Decision: implement a lexical parser using regex-based scanning with comment and string masking, following the same adapter interface as JavaScript/TypeScript (ADR-0022). The Python adapter:
- Masks line comments (`#`), triple-quoted strings (`"""` and `'''`), and regular strings (`"` and `'`) before scanning for patterns.
- Extracts import statements: `import module`, `import module as alias`, `from module import name`, `from module import name as alias`, `from module import *`, and relative imports (`from .module`, `from ..module`, etc.).
- Extracts symbols: functions (`def`, `async def`), classes, module-level variables, and type aliases (Python 3.10+ `type Name = ...`).
- Tracks export status via `__all__` list/tuple.
- Handles decorators (including stacked decorators) on functions and classes.
- Reports diagnostics for read errors; never crashes on malformed input.
- Uses the global `adapterRegistry` for language dispatch.

Python adapter implementation details (`src/core/parser/python.js`):
- Single-pass masking produces a masked text and a line map for accurate line numbers.
- Import patterns are applied in order: `from ... import` (including relative) before `import`.
- Relative imports with varying dot counts (`.`, `..`, `...`) are handled with specific regex patterns.
- Named imports from `from ... import` are sorted alphabetically for deterministic ordering.
- Class context is tracked via indentation to distinguish methods from functions.
- End line estimation uses indentation tracking for block-bodied declarations.
- Module-level variable extraction only occurs at indentation level 0 and outside class/function bodies.
- Dunder names (`__xxx__`) are skipped as variables (special Python names); `__all__` is handled separately for export tracking.

Limitations (explicit and documented):
- Not a full parser; operates on lexical tokens only.
- Does not resolve module specifiers to files (deferred to graph phase).
- Does not extract nested class/function bodies as separate symbols beyond indentation tracking.
- Does not handle `match`/`case` (Python 3.10+) as symbols.
- Variable assignments inside functions/classes are not extracted (only module-level).
- Lambda expressions assigned to variables extract the variable, not the lambda.

Alternatives considered:
- Python `ast` module via subprocess. Rejected: requires Python installation; subprocess overhead; version coupling.
- Node.js Python parser library (e.g., `python-ast`). Rejected: runtime dependency; native bindings possible.
- Full parser in Node.js. Rejected: large effort; grammar complexity.
- No parser (defer to later). Rejected: dependency analysis is a core feature; Python is a major language.

Consequences: zero runtime dependencies maintained; parser is fast (~1-2 ms per file); output is byte-identical across runs; limitations are explicit in `docs/ARCHITECTURE.md` section 6.2.2. Follows the same adapter interface as JavaScript/TypeScript for consistency.

Verification: 60+ unit tests covering imports (absolute, relative, star), symbols (functions, classes, variables, methods), `__all__` export handling, decorators, masking (comments, strings, f-strings), edge cases, and determinism; integration tests via `parseRepository`; all tests pass deterministically.
## ADR-0024: Lexical parser with comment/string masking for C/C++

Status: Accepted.

Context: Phase 2 requires extracting imports and symbols from C/C++ files. A full AST parser (e.g., Clang, tree-sitter) would add runtime or native dependencies, violating the zero-dependency policy (ADR-0001). The parser must be deterministic, fast, and produce byte-identical output across runs. C/C++ syntax is notoriously complex with templates, macros, complex declarators, and preprocessor directives.

Decision: implement a lexical parser using regex-based scanning with comment and string masking, following the same adapter interface as JavaScript/TypeScript (ADR-0022) and Python (ADR-0023). The C/C++ adapter:
- Masks line comments (`//`), block comments (`/* ... */`), string literals (`"..."` and `'...'`), raw string literals (`R"(...)"`), and character literals (`'...'`) before scanning for patterns.
- Extracts `#include` directives, distinguishing system headers (`<...>`) from local headers (`"..."`).
- Extracts function definitions and declarations using heuristic patterns for common return types.
- Extracts class/struct/union, namespace, enum, typedef, and C++11 using alias definitions.
- Extracts macro definitions (`#define`) as constants, with macro guard detection (`#ifndef`/`#define`/`#endif`).
- Reports diagnostics for read errors and macro guard issues; never crashes on malformed input.
- Uses the global `adapterRegistry` for language dispatch.

C/C++ adapter implementation details (`src/core/parser/cpp.js`):
- Single-pass masking produces a masked text and a line map for accurate line numbers.
- Include patterns distinguish system vs local headers via angle brackets vs quotes.
- Function patterns match common C/C++ declarator forms but do not handle all edge cases (templates, complex pointers, cv-qualifiers on return types).
- Class/struct/union/namespace/enum patterns match the keyword followed by an identifier.
- Typedef and using alias patterns match common forms.
- Macro definitions are extracted unless they appear to be part of a macro guard.
- Macro guard detection tracks `#ifndef NAME`, `#define NAME`, `#endif` sequences and warns on missing components.

Limitations (explicit and documented):
- Not a full parser; operates on lexical tokens only.
- Does not handle complex template syntax, operator overloading, or advanced C++ features.
- Does not resolve include paths to files (deferred to graph phase).
- Macro expansion is not performed; macros are reported as symbols.
- Preprocessor conditionals (`#if`, `#ifdef`, `#elif`, `#else`, `#endif`) are tracked but not fully evaluated.
- Does not distinguish between C and C++ beyond file extension; treats both similarly.
- Function-like macros are extracted as macros, not as functions.
- Template declarations may not be fully captured.
- Pointer-to-member, pointer-to-function, and complex declarators may not be parsed.

Alternatives considered:
- Clang/libclang via native bindings. Rejected: native dependency; platform-specific builds; version management; ~100 MB dependency.
- tree-sitter with native bindings. Rejected: native dependency; platform-specific builds; version management.
- Full parser in Node.js. Rejected: C++ grammar is extremely complex; large effort; high maintenance burden.
- Shelling out to `gcc -M` or `clang -M`. Rejected: requires compiler installation; not deterministic across versions; only gives includes, not symbols.
- No parser (defer to later). Rejected: C/C++ is a major language family; dependency analysis needs it.

Consequences: zero runtime dependencies maintained; parser is fast (~1-2 ms per file); output is byte-identical across runs; limitations are explicit in `docs/ARCHITECTURE.md` section 6.2.3. Follows the same adapter interface as JavaScript/TypeScript and Python for consistency.

Verification: 80+ unit tests covering includes (system, local), function definitions, class/struct/union, namespace, enum, typedef, using alias, macros, macro guards, comment/string masking, edge cases, and determinism; integration tests via `parseRepository`; all tests pass deterministically.

## ADR-0025: Lexical parser with comment/string masking for Java

Status: Accepted.

Context: Phase 2 requires extracting imports and symbols from Java files. A full AST parser (e.g., JavaParser via subprocess, or a Node.js Java parser) would add runtime dependencies or complexity, violating the zero-dependency policy (ADR-0001). The parser must be deterministic, fast, and produce byte-identical output across runs. Java syntax includes generics, annotations, records, sealed classes, and text blocks.

Decision: implement a lexical parser using regex-based scanning with comment and string masking, following the same adapter interface as JavaScript/TypeScript (ADR-0022), Python (ADR-0023), and C/C++ (ADR-0024). The Java adapter:
- Masks line comments (`//`), block comments (`/* ... */`), string literals (`"..."`), character literals (`'...'`), and text blocks (`"""..."""`) before scanning for patterns.
- Extracts package declarations and import statements (regular, static, on-demand `.*`).
- Extracts class, interface, enum, record, and annotation type declarations with modifiers.
- Extracts method declarations (including generics, throws clauses, annotations) and constructors (not as separate symbols).
- Extracts field declarations with modifiers and annotations.
- Detects exported symbols via `public` modifier or common framework annotations (`@Component`, `@Service`, `@Entity`, `@RestController`, etc.).
- Handles stacked annotations on types, methods, and fields.
- Reports diagnostics for read errors; never crashes on malformed input.
- Uses the global `adapterRegistry` for language dispatch.

Java adapter implementation details (`src/core/parser/java.js`):
- Single-pass masking produces a masked text and a line map for accurate line numbers.
- Brace depth tracking determines nesting level for type, method, and field extraction.
- Type declarations are only extracted at the appropriate nesting level (top-level or directly inside enclosing type), excluding local classes inside methods.
- Method and field extraction only occurs when directly inside a type body (not inside method bodies).
- Import patterns distinguish regular, static, and on-demand imports.
- Export detection checks for `public` modifier and known framework annotations.
- Deterministic ordering via code-unit sorting of symbols, imports, and diagnostics.

Limitations (explicit and documented):
- Not a full parser; operates on lexical tokens only.
- Does not resolve import paths to files (deferred to graph phase).
- Does not handle complex generics in full detail.
- Does not extract local variables inside method bodies.
- Annotation parameter values are not parsed in detail.
- Nested classes are extracted but nesting context is limited.
- Lambdas and method references are not extracted as symbols.
- Local classes inside methods are not extracted.

Alternatives considered:
- JavaParser library via subprocess. Rejected: requires Java installation; subprocess overhead; version coupling.
- Node.js Java parser library. Rejected: runtime dependency; native bindings possible.
- Full parser in Node.js. Rejected: large effort; Java grammar complexity with generics, annotations, type inference.
- No parser (defer to later). Rejected: Java is a major language; dependency analysis needs it.

Consequences: zero runtime dependencies maintained; parser is fast (~1-2 ms per file); output is byte-identical across runs; limitations are explicit in `docs/ARCHITECTURE.md` section 6.2.4. Follows the same adapter interface as JavaScript/TypeScript, Python, and C/C++ for consistency.

Verification: 83 unit tests covering imports (regular, static, on-demand), symbols (classes, interfaces, enums, records, annotations, methods, fields), nested classes, annotations, export detection, masking (comments, strings, text blocks), edge cases, line number accuracy, and determinism; integration tests via `parseRepository`; all tests pass deterministically.

## ADR-0026: Lexical parser with comment/string masking for Go

Status: Accepted.

Context: Phase 2 requires extracting imports and symbols from Go files. A full AST parser (e.g., Go's `go/parser` via subprocess, or a Node.js Go parser) would add runtime dependencies or complexity, violating the zero-dependency policy (ADR-0001). The parser must be deterministic, fast, and produce byte-identical output across runs. Go syntax includes package declarations, imports with aliases and blank identifiers, structs, interfaces, type aliases, methods with receivers, and raw string literals.

Decision: implement a lexical parser using regex-based scanning with comment and string masking, following the same adapter interface as JavaScript/TypeScript (ADR-0022), Python (ADR-0023), C/C++ (ADR-0024), and Java (ADR-0025). The Go adapter:
- Masks line comments (`//`), block comments (`/* ... */`) including nested block comments, string literals (`"..."`), raw string literals (`` `...` ``), and rune literals (`'...'`) before scanning for patterns.
- Extracts package declarations and import statements (regular, aliased, blank identifier, multi-line blocks, relative).
- Extracts function declarations, method declarations (value and pointer receivers), struct, interface, type alias, and named type declarations.
- Extracts variable and constant declarations at package level (including `iota` support).
- Detects exported symbols via Go's capitalization convention (uppercase first letter).
- Handles multi-line raw string literals by tracking state across lines.
- Reports diagnostics for read errors; never crashes on malformed input.
- Uses the global `adapterRegistry` for language dispatch.

Go adapter implementation details (`src/core/parser/go.js`):
- Single-pass masking produces a masked text and a line map for accurate line numbers.
- State tracking for multi-line raw string literals (backtick-delimited).
- Import block parsing continues until closing `)`.
- Method detection via receiver syntax `func (receiver) Name()`.
- Export detection by checking if the first character is uppercase (A-Z).
- Deterministic ordering via code-unit sorting of symbols, imports, and diagnostics.

Limitations (explicit and documented):
- Not a full parser; operates on lexical tokens only.
- Does not resolve import paths to files (deferred to graph phase).
- Does not extract local variables inside function bodies.
- Does not handle generics (Go 1.18+) in full detail for type parameters.
- Does not extract `init()` functions as distinct from other functions.
- Embedded struct fields are not extracted as separate symbols.

Alternatives considered:
- Go `go/parser` via subprocess. Rejected: requires Go installation; subprocess overhead; version coupling.
- Node.js Go parser library. Rejected: runtime dependency; native bindings possible.
- Full parser in Node.js. Rejected: large effort; Go grammar complexity with generics, type parameters.
- No parser (defer to later). Rejected: Go is a major language; dependency analysis needs it.

Consequences: zero runtime dependencies maintained; parser is fast (~1-2 ms per file); output is byte-identical across runs; limitations are explicit in `docs/ARCHITECTURE.md` section 6.2.5. Follows the same adapter interface as other languages for consistency.

Verification: 100+ unit tests covering imports (single, block, aliases, blank identifier, relative), symbols (functions, methods, structs, interfaces, type aliases, named types, variables, constants, iota), masking (comments, strings, raw strings, runes), export detection, edge cases, line number accuracy, and determinism; integration tests via `parseRepository`; all tests pass deterministically.

## ADR-0027: Git history mining via `git log --numstat`

Status: Accepted.

Context: Phase 3 requires mining commit history for churn, hotspots, temporal coupling, and bus factor. The project has zero runtime dependencies (ADR-0001), so a Node.js Git library (e.g., `isomorphic-git`) would add a dependency. Shelling out to the local `git` command is the only zero-dependency option, but Git's output formats vary across versions and locales.

Decision: invoke `git log --numstat -z --pretty=format:...` with a fixed format string and NUL delimiters. The format includes: hash, author name, author email, author timestamp, committer timestamp, subject, followed by numstat triples (insertions, deletions, path). Use `-z` (NUL-delimited) for safe parsing of paths with special characters. Use `--no-merges` by default (configurable). Pin the format string to avoid version-dependent output. Parse the output defensively in `src/core/git-miner/parser.js`, reporting malformed blocks as diagnostics rather than crashing.

The `mineHistory` function in `src/core/git-miner/miner.js` orchestrates the pipeline: validate the repository, run the git command, parse commits, score bug-fix commits, compute churn, hotspots, coupling, and bus factor. If Git is unavailable or the repository is invalid, emit a diagnostic and return an empty history model so core analysis remains usable.

Alternatives considered:

- `isomorphic-git` or similar Node.js Git library. Rejected: adds runtime dependency; native code paths; version management.
- `nodegit` with native bindings. Rejected: native dependency; platform-specific builds; complex API.
- Shelling out to `git log` with default format. Rejected: output varies by Git version, locale, and user config; not deterministic.
- Parsing `.git/objects` directly. Rejected: extremely complex; re-implements Git internals; fragile across versions.
- No history mining. Rejected: churn, hotspots, coupling, and bus factor are core features.

Consequences: zero runtime dependencies maintained; Git is required on the host system (documented prerequisite); output is byte-identical for the same repository state; parsing is defensive and reports problems as diagnostics. The `git` command is invoked with explicit arguments and environment isolation (`GIT_AUTHOR_DATE` not used, `LC_ALL=C` not needed because format is fixed). Error messages never contain absolute paths.

Verification: unit tests for log parsing, numstat parsing, churn aggregation, keyword scoring, hotspot formula, coupling thresholds, bus-factor math; deterministic fixture repositories with fixed authors/timestamps/messages; integration test against `git-metadata` fixture; all tests pass deterministically.

## ADR-0028: Bug-fix classification via keyword matching

Status: Accepted.

Context: Phase 3 hotspot scoring needs to weight bug-fix commits. True bug-fix detection requires semantic analysis (e.g., linking to issue trackers, analyzing diffs), which is out of scope for a zero-dependency tool. A heuristic is needed.

Decision: classify commits as bug fixes using a documented, configurable keyword set (`BUG_FIX_KEYWORDS` in `src/core/git-miner/bug-fix.js`). Matching is case-insensitive, whole-word (word-boundary), and covers common patterns: `fix`, `fixes`, `fixed`, `bug`, `bugs`, `defect`, `patch`, `hotfix`, `repair`, `resolve`, `regression`, `crash`, `leak`, `race`, `deadlock`, `overflow`, `segfault`, `exception`, `error`, `typo`, `off-by-one`, `null pointer`, and others. The keyword set is explicit and documented; users can override it. A commit is a bug fix if any keyword matches. This is a signal, not a verdict — confidence is reported alongside the score.

Alternatives considered:

- Full semantic analysis (issue linking, diff analysis). Rejected: out of scope; requires external services or complex heuristics.
- Machine learning classifier. Rejected: adds runtime dependency; non-deterministic; training data not available.
- No bug-fix weighting. Rejected: hotspot score would miss the bug-fix signal which is a strong predictor of future defects.
- Fixed keyword set only. Rejected: projects have different conventions; configurability is low-cost.

Consequences: false positives (e.g., "fixing" doesn't match "fix" due to word boundary; "buggy" doesn't match "bug") and false negatives (unconventional keywords). The heuristic is intentionally simple and documented. The keyword set is versioned and can be extended.

Verification: unit tests for keyword matching (case insensitivity, word boundaries, partial word exclusion, multi-word keywords, custom keyword sets); integration tests with fixture repositories containing known bug-fix commits; deterministic output across runs.

## ADR-0029: Hotspot scoring formula (churn, bug-fix, recency)

Status: Accepted.

Context: Phase 3 needs a single hotspot score to rank files and directories by risk. The score must combine multiple signals, be normalized to [0, 1], and have a documented, versioned formula.

Decision: compute `score = 0.5 * normalizedChurn + 0.3 * normalizedBugFixes + 0.2 * normalizedRecency`.

- `normalizedChurn = churn / maxChurn` (churn = insertions + deletions)
- `normalizedBugFixes = bugFixCommits / maxBugFixCommits`
- `normalizedRecency = 1 - (daysSinceLastChange / maxDaysInWindow)`

Weights (churn=0.5, bugFix=0.3, recency=0.2) make churn the dominant factor while still surfacing recent bug-fix clusters. Confidence labels ("high"/"medium"/"low") are derived from commit count thresholds (>=20, 5-19, <5). Competition ranks assigned with deterministic tie-breaking (score desc, commits desc, churn desc, path asc). Formula version "1.0.0" emitted with every result.

Alternatives considered:

- Pure churn ranking. Rejected: ignores bug-fix signal and recency; high-churn stable files rank above recently buggy files.
- Cyclomatic complexity weighting. Rejected: complexity proxy is per-file and doesn't capture change dynamics; already available as separate metric.
- ML-based scoring. Rejected: non-deterministic; requires training data; adds dependency.
- No normalization (raw sum). Rejected: components have different scales; weights would be arbitrary and non-comparable.

Consequences: the formula is a heuristic; weights are arbitrary but documented and versioned. A file with high churn but no recent changes may score lower than a recently buggy file. Confidence labels are coarse. The formula is explicit so consumers can recompute with different weights.

Verification: formula unit tests (normalization, weight application, edge cases); ranking tests (competition ranks, tie-breaking); fixture-based integration tests with hand-computed expected scores; deterministic output across runs.

## ADR-0030: Temporal coupling via co-change support and confidence

Status: Accepted.

Context: Phase 3 needs to identify files that change together. The measure must be symmetric, bounded, and deterministic.

Decision: for each commit, generate all pairs of changed files. `support = count of commits where both A and B changed`. `confidence = support / max(commitsTouchingA, commitsTouchingB)`. This is the standard co-change confidence metric. Default thresholds: `minSupport = 3`, `minConfidence = 0.3` (configurable). Pairs are canonicalized (lexicographically smaller path first) and sorted by support desc, confidence desc, then lexicographically. Competition ranks assigned.

Alternatives considered:

- Jaccard index (support / union). Rejected: less intuitive; doesn't distinguish "A always with B" from "A and B sometimes together".
- Lift (confidence / expected). Rejected: requires estimating independence; more complex.
- Correlation coefficient. Rejected: assumes linear relationship; commit data is binary (changed/not).
- No coupling analysis. Rejected: temporal coupling is a core architectural insight.

Consequences: confidence is asymmetric in interpretation (A->B vs B->A) but computed symmetrically. Low-support pairs are filtered out. Thresholds are documented and configurable. The pair list can be large for active repositories; memory is `O(P)`.

Verification: unit tests (support/confidence calculation, threshold filtering, canonicalization, sorting, ranking); integration tests with fixture repositories exhibiting known coupling patterns; deterministic output across runs.

## ADR-0031: Bus factor via contributor concentration threshold

Status: Accepted.

Context: Phase 3 needs to quantify contributor concentration risk. The bus factor is the minimum number of contributors covering a threshold (default 80%) of commits.

Decision: for each scope (file, directory, module), sort contributors by commits descending. The bus factor is the smallest `k` such that the top `k` contributors' combined share >= threshold. Threshold default 0.8, configurable. Contributors are sorted by commits desc, then name, then email. Scopes: file, directory (parent path), module (top-level directory or "(root)"). Results sorted by factor asc (lower = higher risk), then scope type order (file > directory > module), then path. Competition ranks assigned. Global contributor list also returned.

Alternatives considered:

- Fixed number of top contributors (e.g., top 3). Rejected: doesn't adapt to team size or distribution; a project with 100 equal contributors has bus factor 100, not 3.
- Inverse Herfindahl-Hirschman index. Rejected: less intuitive; no clear "number of people" interpretation.
- Bus factor per file only. Rejected: directory and module scopes are needed for architectural risk assessment.
- No bus factor. Rejected: contributor concentration is a key risk signal.

Consequences: the threshold is arbitrary but documented. A project with many tiny contributors may have high bus factors everywhere. Directory/module factors aggregate file-level data, which may double-count commits from the same author; this is documented as a limitation. The algorithm is O(F log F) per scope for sorting.

Verification: unit tests (factor calculation, threshold behavior, scope aggregation, ranking); integration tests with fixture repositories with known contributor distributions; deterministic output across runs.