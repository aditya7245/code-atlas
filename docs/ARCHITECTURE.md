# CodeAtlas Architecture

Status: design contract for the CodeAtlas flagship program.
Current implementation: `bin/cli.js` and `src/cli/arguments.js` parse command-line arguments; `src/core/scanner` implements repository discovery, direct Git metadata reading, a gitignore subset, binary/oversized/secret classification, deterministic counters, a deterministic file tree with directory aggregates, and deterministic LOC profiling with content hashes; `src/core/parser` implements multi-language import and symbol extraction for JavaScript/TypeScript, Python, C/C++, Java, and Go; `src/core/graph` builds dependency graphs with cycle detection, blast radius, and graph metrics; `src/core/git-miner` mines commit history for churn, hotspots, temporal coupling, and bus factor; `src/cli/analysis` runs the full discovery/profile/complexity/parser/graph/history pipeline; `src/cli/server` implements the local HTTP server with a versioned JSON API and safety-guarded static serving; `src/web` implements the Canvas-based dependency graph visualizer with force-directed and hierarchical layouts, command palette, node inspector, and fuzzy search. Git time-travel, diff impact, and static export are not implemented yet. Sections marked **Target** describe the contract that implementation must satisfy. Do not cite this document as evidence that a capability exists.

This document is organized by end-to-end data flow, modules, data models, algorithms, invariants, and failure modes. It is not a changelog. Phase history lives in `ROADMAP.md`; design rationale lives in `docs/DECISIONS.md`; Git history records what changed and when.

## 1. Purpose and scope

CodeAtlas reads a local Git repository and produces a deterministic, inspectable model of:

- source structure: files, languages, lines, size, and a documented complexity proxy;
- dependencies: imports, symbols, resolved and unresolved edges, cycles, and blast radius;
- change history: churn, bug-fix hotspots, temporal coupling, and contributor bus factor;
- derived metrics: normalized scores with labels, units, sources, and explanations.

The system is local-first and zero-cost. It must run on a developer laptop with Node.js and Git, without runtime dependencies, telemetry, paid services, or network access. The output must be reproducible: the same repository state and configuration must produce byte-identical analysis payloads.

Out of scope: cloud sync, accounts, authentication, multi-tenant hosting, AI-generated summaries, paid APIs, and remote assets. See `ROADMAP.md` for the full exclusion list.

## 2. System context

```text
+-------------------+       +-----------------------------+
| Developer machine |       | Local Git repository        |
|                   |       | (read-only input)           |
|  +-------------+  |       +-----------------------------+
|  | CLI         |  |                    |
|  | code-atlas  |--+--------------------+
|  +------+------+  |                    |
|         |         |                    v
|  +------v------+  |       +-----------------------------+
|  | Local HTTP  |  |       | Core Analysis Engine        |
|  | + WebSocket |--+-------+  scanner -> parser -> graph |
|  +------+------+  |       |          -> git-miner       |
|         |         |       |          -> metrics         |
|  +------v------+  |       +--------------+--------------+
|  | Web UI      |  |                      |
|  | Canvas/SVG  |  |                      v
|  +-------------+  |       +-----------------------------+
|                   |       | Versioned JSON result       |
+-------------------+       | + diagnostics + metrics     |
                            +--------------+--------------+
                                           |
                              +------------+-------------+
                              |            |             |
                              v            v             v
                        Static export    SARIF 2.1.0   Case studies
                        (offline HTML)   (E3)          (E5)
```

Trust boundaries:

- The repository is untrusted input. File contents, paths, Git metadata, and ignore files must be treated as data, not instructions.
- The local HTTP server is a developer tool, not a multi-tenant service. It binds to `127.0.0.1` by default.
- The browser is an output surface. It receives only derived data through the local API.
- Exports and SARIF are shareable artifacts. They must not contain absolute machine paths, secrets, or repository contents beyond what the user explicitly requested.

## 3. Layered architecture

| Layer | Responsibility | May import | Must not import |
| --- | --- | --- | --- |
| `bin/cli.js` | Process entry point, exit codes, top-level orchestration. | `src/cli` | `src/core`, `src/web` |
| `src/cli` | Argument parsing, command runner, local HTTP/WebSocket server, static serving, renderers. | `src/core`, `src/extensions` | `src/web` |
| `src/core` | Deterministic analysis: scanner, parser, graph, git-miner, metrics. | Nothing outside `src/core` | `src/cli`, `src/web`, `src/extensions` |
| `src/extensions` | E1-E3 adapters and reporters that consume versioned core output. | `src/core`, `src/cli` | `src/web` |
| `src/web` | Canvas/SVG visualizer, command palette, inspector, time-travel UI. | Local HTTP API only | `src/core`, `src/cli`, `src/extensions` |
| `test` | `node:test` suites, deterministic fixtures, benchmark harness. | All of the above | Nothing |

Dependency rule: `web -> cli API -> core`. Never import upward. `src/core` must not import from `src/cli`, `src/web`, or `src/extensions`.

Rationale: one-way dependencies make the core testable without a server or browser, keep the analysis deterministic, and prevent UI concerns from leaking into algorithms. The cost is an explicit API contract between layers, which is recorded here and versioned in the result schema.

## 4. End-to-end data flow

### 4.1 Stage sequence

| Stage | Input | Output | Owner |
| --- | --- | --- | --- |
| 1. Parse arguments | `argv` strings | `Options` plain object | `src/cli/arguments.js` |
| 2. Discover repository | Repository path | `RepositoryDiscovery` + scan counters | `src/core/scanner` |
| 3. Profile files and build tree | `RepositoryDiscovery.files` | Enriched `FileRecord[]` + `FileTree` with lines, content hashes, and later complexity | `src/core/scanner` |
| 4. Parse files | Text content or metadata | `SymbolRecord[]`, `ImportEdge[]`, diagnostics | `src/core/parser` |
| 5. Resolve imports | Edges and file index | Graph nodes/edges, external nodes, unresolved diagnostics | `src/core/parser` + `src/core/graph` |
| 6. Analyze graph | Graph | SCCs, cycles, blast radius, fan-in/fan-out | `src/core/graph` |
| 7. Mine history | Git log and changed files | Churn, hotspots, coupling, bus factor | `src/core/git-miner` |
| 8. Aggregate metrics | All of the above | `MetricsReport` with provenance | `src/core/metrics` |
| 9. Assemble result | All of the above | `AnalysisResult` versioned JSON | `src/cli` |
| 10. Serve | `AnalysisResult` | HTTP JSON, static assets, WebSocket events | `src/cli/server` |
| 11. Render | `AnalysisResult` | Canvas graph, inspector, search, time-travel | `src/web` |
| 12. Export | `AnalysisResult` + diagnostics | Offline HTML, SARIF 2.1.0, case-study report | `src/cli` + `src/extensions` |

### 4.2 Pipeline shape

```text
argv
  -> Options
  -> RepositoryDiscovery (files, skipped entries, counters, diagnostics)
       -> RepositorySnapshot
       -> FileRecord[] (path, language, size, lines, contentHash; complexity later)
       -> FileTree (directory aggregates)
       -> SymbolRecord[] + ImportEdge[]
       -> DependencyGraph (nodes, edges, SCCs, cycles, blast radius)
       -> HistoryModel (commits, churn, hotspots, coupling, bus factor)
       -> MetricsReport (labeled, sourced, normalized)
       -> AnalysisResult (versioned, deterministic payload)
            -> CLI table
            -> HTTP API -> Web UI
            -> Static export
            -> SARIF 2.1.0
            -> Case-study report
```

Every stage is a pure data transformation except stages 2, 3 (file reads), 4, and 7, which are confined to explicit adapters. Adapters perform I/O and return plain data; they do not read the wall clock, access the network, or mutate global state.

### 4.3 Determinism boundary

The deterministic payload is everything except run metadata. `AnalysisResult.run` may contain duration, Node.js version, and host information for diagnostics, but it is excluded from the content fingerprint, export determinism check, and SARIF output. This separation is what allows reproducible tests while still reporting useful operational context.

## 5. Core data models (Discovery, tree, and LOC profiling implemented; later models Target)

All models are plain JSON-compatible data. Paths are normalized to relative POSIX separators (`\` is never emitted). Absolute paths are internal to adapters and must not appear in API responses, exports, or SARIF.

### 5.1 `RepositoryDiscovery`, `Diagnostic`, and `SkippedRecord` (Implemented)

`discoverRepository(options)` returns `{ root, discovery }`. `root` is an absolute internal path used only for filesystem access; it is never serialized. `discovery` is JSON-compatible:

| Field | Type | Meaning | Invariant |
| --- | --- | --- | --- |
| `schemaVersion` | string | Discovery schema version. | `1.0.0` for this shape. |
| `repository` | object | Name, Git kind/HEAD/branch, dirty flag, root fingerprint. | No absolute root path; `dirty` is `null` until a later stage computes it. |
| `configuration` | object | `maxFileBytes`, `sniffBytes`, `followSymlinks: false`, `ignoreCase: false`. | Records the limits used, so counts are explainable. |
| `files` | `FileRecord[]` | Analyzable text files with metadata only. | Sorted by `path`; `lines` and `contentHash` are `null` until LOC profiling, and `complexity` is `null` until the complexity stage. |
| `skipped` | `SkippedRecord[]` | Entries excluded by policy, with reason and size when known. | Sorted by `path`, then `reason`, then `detail`. |
| `counters` | object | Discovery counters. | `discovered = included + ignored + binary + oversized + errors`. |
| `languages` | object | Included file counts per language. | Keys sorted; counts reconcile with `files`. |
| `diagnostics` | `Diagnostic[]` | Non-fatal per-entry problems. | Sorted by code, file, line, severity, message. |

`Diagnostic`: `{ code, severity, message, file, line }`. `severity` is `error`, `warning`, or `info`; `file` is a repository-relative path or an ignore-source label; `line` is one-based or `null`.

`SkippedRecord`: `{ path, reason, sizeBytes, detail, diagnostics }`. `reason` is one of `ignored`, `secret`, `binary`, `oversized`, `symlink`, `symlink-escape`, `broken-symlink`, `symlink-loop`, `unsupported`, `error`, `path-too-long`, or `unsupported-name`.

Counters: `directories` (visited), `discovered` (non-directory entries inspected), `included`, `ignored`, `binary`, `oversized`, `errors`, plus informational subsets `ignoredDirectories`, `ignoredByRule`, `skippedSymlinks`, `skippedSecrets`, `skippedGitEntries`, `unsupported`, and `directoryErrors`. Informational counters are subsets or separate categories and are not added to the reconciliation equation.

`FileRecord` is progressively enriched: discovery creates it with metadata and `null` profiling fields; the LOC profiler fills `lines` and `contentHash`; the later complexity stage fills `complexity`. `files` contains only analyzable text files; binary, oversized, secret, ignored, symlink, and error entries are represented in `skipped` instead.

### 5.2 `RepositorySnapshot`

| Field | Type | Meaning | Invariant |
| --- | --- | --- | --- |
| `schemaVersion` | string | Result schema version. | Semver-like; breaking changes require a new major version. |
| `repository` | object | Name, root fingerprint, Git HEAD, branch, dirty flag. | No absolute root path. |
| `files` | `FileRecord[]` | Discovered and profiled files. | Sorted by `path`; profiling fields are `null` until stage 3. |
| `counters` | object | Discovered, included, ignored, binary, oversized, errors. | `discovered = included + ignored + binary + oversized + errors`. |
| `languages` | object | File counts per language. | Keys sorted; counts reconcile with `files`. |
| `inputFingerprint` | string | Hash of normalized inputs and configuration. | Changes when any analyzed input or relevant config changes. |

### 5.3 `FileRecord`

| Field | Type | Meaning |
| --- | --- | --- |
| `path` | string | Repository-relative POSIX path. |
| `extension` | string | Lower-case extension, or `""`. |
| `language` | string | Classified language identifier. |
| `sizeBytes` | integer | File size in bytes. |
| `isBinary` | boolean | Detected binary content. |
| `isOversized` | boolean | Exceeds the configured byte limit. |
| `lines` | object | `total`, `source`, `blank`, `comment`. |
| `complexity` | object | `score`, `branchCount`, `maxNestingDepth`, `proxyVersion`. |
| `contentHash` | string | Hash of file bytes for cache invalidation. |
| `diagnostics` | `Diagnostic[]` | Per-file problems. |

During discovery `isBinary` and `isOversized` are `false` because excluded entries live in `SkippedRecord[]`; `lines`, `complexity`, and `contentHash` are `null` until their respective profiling stages. A failed LOC profile leaves `lines` and `contentHash` as `null` and records the reason in `diagnostics`.

### 5.4 `FileTree` (Implemented)

`buildFileTree(files)` projects discovery's metadata-only `FileRecord[]` into a tree. It is pure: no filesystem reads, no wall clock, and no mutation of its input. Paths are normalized to repository-relative POSIX form; absolute paths, null bytes, `.`/`..` segments, and trailing separators are rejected as diagnostics. Extension and language are re-derived from the normalized path; disagreements with the input record are diagnostics, and the path-derived values win.

`FileTree`:

| Field | Type | Meaning | Invariant |
| --- | --- | --- | --- |
| `schemaVersion` | string | Tree schema version. | `1.0.0` for this shape. |
| `root` | `FileTreeNode` | Root directory node. | Always present; `path` is `""`. |
| `counters` | object | `files`, `directories` (including root), `skipped`, `totalSizeBytes`, `maxDepth`. | Counts reconcile with the tree. |
| `diagnostics` | `Diagnostic[]` | Invalid records, duplicate paths, conflicts, and overflow. | Sorted by code, file, line, severity, message. |

`FileTreeNode` is either a directory or a file:

- Directory: `{ type: "directory", path, name, depth, file: null, children: FileTreeNode[], aggregate: DirectoryAggregate }`.
- File: `{ type: "file", path, name, depth, file: FileRecord, children: [] }`.

`DirectoryAggregate`:

| Field | Type | Meaning |
| --- | --- | --- |
| `fileCount` | integer | All descendant files. |
| `directFileCount` | integer | Files directly in this directory. |
| `directoryCount` | integer | All descendant directories, excluding the directory itself. |
| `directDirectoryCount` | integer | Direct child directories. |
| `sizeBytes` | integer or null | Sum of descendant file sizes. Null with `TREE_SIZE_OVERFLOW` when the safe-integer range is exceeded. |
| `languages` | object | Descendant file counts per language. Keys sorted. |
| `extensions` | object | Descendant file counts per extension. Keys sorted; `""` is used for extensionless files. |
| `lines` | object or null | Sum of `total`, `source`, `blank`, and `comment` when every descendant file has line counts. Null when any file lacks counts or the sum overflows. |

Invariants: children are sorted by `name` with the code-unit comparator; every directory has an aggregate; `fileCount` equals the number of file descendants; language and extension counts sum to `fileCount`; `sizeBytes` and `lines` are null rather than partial when incomplete. The root is always present, even for an empty input. Empty directories that contain no included files are not represented because discovery records only analyzable files.

### 5.5 `ProfileResult` (Implemented)

`profileRepositoryLines({ root, files, fs, maxFileBytes })` is the LOC profiling adapter. It reads each discovered file once, verifies with `lstat` that the path is still a regular file, rejects NUL-containing bytes, decodes UTF-8, and returns enriched `FileRecord[]`. `root` is an absolute internal path used only for file I/O and is never serialized.

| Field | Type | Meaning | Invariant |
| --- | --- | --- | --- |
| `schemaVersion` | string | Profile schema version. | `1.0.0` for this shape. |
| `files` | `FileRecord[]` | Enriched records, including records whose profile failed. | Sorted by `path`, then language, extension, size, content hash, and canonical JSON; failed records have `lines` and `contentHash` null. |
| `counters` | object | `files`, `profiled`, `failed`, `total`, `source`, `blank`, `comment`. | `profiled + failed = files`; line totals sum only successful profiles. |
| `configuration` | object | `maxFileBytes` used for this run. | Records the limit so counts are explainable. |
| `diagnostics` | `Diagnostic[]` | Record-level and path-level problems. | Sorted by code, file, line, severity, message. Per-file problems live in `FileRecord.diagnostics`. |

Invariants: `lines.total = lines.source + lines.blank + lines.comment`; `contentHash` is the SHA-256 of the raw file bytes; output contains no absolute paths; the input records are not mutated. Per-directory line rollups are produced by `buildFileTree` from these enriched records, so there is one canonical aggregation implementation. A directory aggregate's `lines` is null when any descendant lacks line counts.

### 5.6 `SymbolRecord`

| Field | Type | Meaning |
| --- | --- | --- |
| `id` | string | Stable identifier derived from file, kind, name, and line. |
| `file` | string | Containing file path. |
| `name` | string | Symbol name. |
| `kind` | string | Function, class, method, variable, type, interface, enum, or language-specific kind. |
| `startLine` | integer | One-based start line. |
| `endLine` | integer | One-based end line. |
| `exported` | boolean | Whether the symbol is exported. |
| `language` | string | Source language. |

### 5.7 `ImportEdge` and `DependencyGraph`

`ImportEdge`:

| Field | Type | Meaning |
| --- | --- | --- |
| `id` | string | Stable edge identifier. |
| `from` | string | Importing file path. |
| `to` | string or null | Resolved file path; null when unresolved or external. |
| `specifier` | string | Raw import specifier. |
| `kind` | string | `static`, `dynamic`, `reexport`, `require`, `include`, or language-specific kind. |
| `line` | integer | One-based source line. |
| `resolved` | boolean | Whether `to` is a repository file. |
| `external` | boolean | Whether the specifier is an external package or system include. |
| `resolution` | object | Strategy and candidate order used. |

`DependencyGraph`:

| Field | Type | Meaning |
| --- | --- | --- |
| `nodes` | `Node[]` | File, symbol, and external nodes. |
| `edges` | `Edge[]` | Directed dependency edges. |
| `adjacency` | object | Outgoing and incoming edge indexes. |
| `sccs` | `string[][]` | Strongly connected components, each sorted. |
| `cycles` | `Cycle[]` | Canonical cycles derived from SCCs. |
| `unresolved` | `Diagnostic[]` | Unresolved or ambiguous imports. |
| `metrics` | object | Per-node fan-in, fan-out, and degree. |

Invariants: every edge endpoint exists as a node; `resolved` is true exactly when `to` is a repository file; SCCs form a partition of graph nodes; cycles are sorted by their canonical node sequence; adjacency is derived and never contradicts `edges`.

### 5.8 `CommitRecord` and `HistoryModel`

`CommitRecord`:

| Field | Type | Meaning |
| --- | --- | --- |
| `hash` | string | Full commit hash. |
| `author` | object | Name and email exactly as recorded by Git. |
| `authorTimestamp` | integer | Commit author time as epoch seconds. |
| `committerTimestamp` | integer | Commit committer time as epoch seconds. |
| `subject` | string | First line of the commit message. |
| `files` | `ChangedFile[]` | Path, previous path, status, insertions, and deletions. |
| `isBugFix` | boolean | Result of the documented keyword rule. |
| `isMerge` | boolean | Whether the commit has multiple parents. |

`HistoryModel`:

| Field | Type | Meaning |
| --- | --- | --- |
| `commits` | `CommitRecord[]` | Commits in deterministic order. |
| `window` | object | Configured time window and range. |
| `churn` | object | Per-file and per-directory insertion/deletion totals. |
| `hotspots` | `HotspotRecord[]` | Ranked hotspot records. |
| `coupling` | `CouplingPair[]` | Ranked co-change pairs. |
| `busFactor` | `BusFactorRecord[]` | Contributor concentration per scope. |
| `contributors` | `ContributorRecord[]` | Aggregated contributor statistics. |
| `diagnostics` | `Diagnostic[]` | Mining problems. |

`HotspotRecord`:

| Field | Type | Meaning |
| --- | --- | --- |
| `path` | string | File or directory path. |
| `commits` | integer | Commits touching the path. |
| `churn` | integer | Insertions plus deletions. |
| `bugFixCommits` | integer | Commits classified as bug fixes. |
| `score` | number | Documented hotspot score. |
| `rank` | integer | Deterministic rank. |
| `confidence` | string | Confidence label derived from sample size. |
| `window` | object | Window used for the calculation. |
| `formulaVersion` | string | Version of the scoring formula. |

`CouplingPair`:

| Field | Type | Meaning |
| --- | --- | --- |
| `a` | string | Lexicographically smaller path. |
| `b` | string | Lexicographically larger path. |
| `support` | integer | Number of co-changes. |
| `confidence` | number | Documented support ratio. |
| `lastCoChange` | string | Commit hash of the most recent co-change. |
| `rank` | integer | Deterministic rank. |

`BusFactorRecord`:

| Field | Type | Meaning |
| --- | --- | --- |
| `scope` | object | Scope type (`file`, `directory`, `module`) and path. |
| `contributors` | `ContributorRecord[]` | Sorted by commits descending, then name, then email. |
| `factor` | integer | Smallest contributor count covering the threshold. |
| `threshold` | number | Configured concentration threshold. |
| `rank` | integer | Deterministic rank. |

### 5.9 `MetricsReport` and `AnalysisResult`

`MetricsReport` is implemented in `src/core/metrics` for scanner, LOC profiler, and complexity profiler inputs; parser, graph, and history sections are reserved for Phases 2-3 and emit explicit unavailable metrics when their input is absent.

| Field | Type | Meaning |
| --- | --- | --- |
| `schemaVersion` | string | Metrics schema version. | `1.0.0` for this shape. |
| `snapshotId` | string | Input fingerprint of the analyzed snapshot (the repository root fingerprint). | Never an absolute path. |
| `sections` | object | Scanner, profile, complexity, parser, graph, history, and aggregate metrics, in canonical order. | Missing inputs yield an unavailable metric with a `null` value, never a fabricated zero. |
| `metrics` | `Metric[]` | All section metrics flattened, sorted by `compareMetrics`. Each with `id`, `label`, `value`, `unit`, `source`, `explanation`, and optional `rank`. | Total order; sorting does not depend on input order. |
| `counters` | object | Reconciliation counters, keys sorted. | `discovered = included + ignored + binary + oversized + errors`. |
| `diagnostics` | `Diagnostic[]` | Non-fatal problems, including missing-section and division-by-zero diagnostics. | Sorted by `compareDiagnostics`. |
| `formulaVersions` | object | Versions of every scoring and normalization formula. | Includes `metrics`; complexity reports `complexity.formulaVersion`. |

`Metric`:

| Field | Type | Meaning | Invariant |
| --- | --- | --- | --- |
| `id` | string | Dotted stable identifier, e.g. `scanner.files.included`. | Non-empty, no null bytes; code-unit sortable. |
| `label` | string | Human-readable label. | Non-empty. |
| `value` | number, string, boolean, or null | The measured value. | `null` means unavailable; never coerced to `0`. Finite when numeric. |
| `unit` | string | Unit of the value, e.g. `files`, `lines`, `percent`, `score`. | Non-empty. |
| `source` | string | Pipeline stage that produced the value, e.g. `scanner`, `profile`, `aggregate`. | Non-empty. |
| `explanation` | string | How the value was computed. | Non-empty. |
| `rank` | integer or undefined | Competition rank within the section (value descending, id tie-break). | Undefined for non-numeric values; ties share a rank. |

`AnalysisResult` (section 4.2 stage 9) assembles `MetricsReport` under `analysis.metrics`. The CLI renders a compact, deterministic text table by default and emits a versioned `MetricsReport` as JSON with `--json`; metric sections and the flattened array use the stable comparators defined here so CLI tables and JSON output order identically. CLI output contains no ANSI escapes and no absolute paths.

`AnalysisResult`:

| Field | Type | Meaning |
| --- | --- | --- |
| `schemaVersion` | string | Top-level result version. |
| `repository` | object | Repository summary without absolute paths. |
| `snapshot` | `RepositorySnapshot` | Files, languages, and counters. |
| `parser` | object | Symbols, edges, and diagnostics. |
| `graph` | `DependencyGraph` | Nodes, edges, SCCs, cycles, and metrics. |
| `history` | `HistoryModel` | Churn, hotspots, coupling, and bus factor. |
| `metrics` | `MetricsReport` | Labeled and sourced metrics. |
| `counters` | object | End-to-end reconciliation counters. |
| `diagnostics` | `Diagnostic[]` | Warnings and non-fatal errors. |
| `inputFingerprint` | string | Deterministic input hash. |
| `run` | object | Non-deterministic operational metadata, excluded from fingerprints and exports. |

### 5.10 API and export shapes

The local server (`src/cli/server`) binds to `127.0.0.1` by default and exposes versioned JSON under `/api/v1/`. The analysis runs once at startup and every request is served from the deterministic snapshot, so responses are byte-identical across requests.

| Endpoint | Status | Purpose |
| --- | --- | --- |
| `GET /api/v1/health` | Implemented | Liveness and schema version. |
| `GET /api/v1/analysis` | Implemented | Full `MetricsReport` (the deterministic snapshot). |
| `GET /api/v1/graph` | Implemented | Graph payload for the visualizer (Phase 4). |
| `GET /api/v1/search?q=` | Target | Ranked file and symbol results (Phase 4). |
| `GET /api/v1/time-travel?commit=` | Target | Snapshot-scoped analysis (Phase 5). |
| `GET /api/v1/diff?base=&head=` | Target | E1 diff impact summary (E1). |
| `GET /` and static assets | Implemented (guarded) | Static visualizer assets with path-traversal, null-byte, and symlink-escape protection. Visualizer UI served from `src/web/public`. |
| `WS /ws` | Target | Optional live updates; degrade to polling when unavailable (Phase 4). |

Static serving is confined to the document root. Null bytes, `..` traversal segments, and symlinks that escape the root are rejected with stable JSON errors before any filesystem read. Absolute document-root paths never appear in error messages.

Error shape: `{ "error": { "code": string, "message": string } }`. Codes are stable and documented. Messages must not contain absolute paths or repository contents beyond the local user's request.

## 6. Algorithms by module (Discovery, tree, and LOC profiling implemented; later modules Target)

### 6.1 Scanner (Discovery, LOC profiling, and complexity profiling implemented)

Purpose: deterministic repository discovery and static profiling.

Discovery algorithm:

1. Resolve the caller-provided path with `realpath`; require an existing directory. An explicitly supplied root symlink is resolved, but symlinks encountered during the walk are not.
2. Walk upward to the nearest ancestor containing a `.git` directory or a worktree `.git` file. A `.git` symlink is not accepted as metadata.
3. Read Git metadata directly: worktree `gitdir:` pointer, `HEAD`, the loose ref, then `packed-refs`. Ref names are validated as repository-relative paths (no `.`/`..` segments, backslashes, or control characters) before they are used for filesystem access. Missing or malformed metadata is a diagnostic; `head` and/or `branch` become `null`.
4. Build the ignore rule set in precedence order: built-in `.git/` and `node_modules/`, `.git/info/exclude`, then each directory's `.gitignore` from the root downward.
5. Walk with an explicit stack. Sort directory entries with a code-unit comparator. Use `lstat` only; never follow symlinks.
6. Classify each entry: `.git` metadata, symlink, directory, special file, or regular file.
7. For directories, evaluate directory-only ignore rules. Prune ignored directories and do not read their `.gitignore`.
8. For regular files, apply ignore rules, then the secret-file policy, then the byte limit. Secret-like files are never opened.
9. Read at most `min(size, sniffBytes)` bytes and classify a NUL byte as binary. Empty files are text.
10. Classify language from the normalized path and emit metadata-only `FileRecord`s.
11. Sort files, skipped records, diagnostics, and language keys; compute the root fingerprint.

Complexity: `O(F + D + S + F * R)` time, where `F` is files, `D` is directories, `S` is sniffed bytes, and `R` is the number of active ignore rules; `O(F + D + R)` memory. Directory entries are sorted, so traversal is deterministic regardless of file-system order. Ignore matching is linear in the number of active rules per entry.

Ignore matching: a hand-written gitignore subset supports comments, negation, anchoring, directory-only patterns, `*`, `?`, `**`, and character classes. The last matching rule wins. Matching is case-sensitive on every platform. Unsupported syntax is a diagnostic, not a crash; an invalid pattern is treated literally or skipped, and the scan continues.

Edge cases and failure modes:

- Empty repository: valid discovery with zero files and explicit counters.
- Root path missing, a file, or containing a null byte: `INVALID_REPOSITORY`.
- No `.git` directory or worktree pointer: `NOT_A_GIT_REPOSITORY`.
- `.git` symlink: not accepted; the upward search continues.
- Worktree `.git` file with a missing or invalid `gitdir`: `GIT_METADATA_INVALID`, `head: null`, static analysis continues.
- Unborn branch or unresolved ref: `GIT_REF_UNRESOLVED`, `head: null`.
- Malformed HEAD ref (backslash, `.`/`..` segment, control character): `GIT_METADATA_INVALID`, `head: null`, static analysis continues.
- Permission denied on an entry: `SCAN_STAT_FAILED` or `SCAN_READ_FAILED`, error counter, scan continues.
- Permission denied on a directory: `SCAN_DIRECTORY_READ_FAILED`, directory error counter, scan continues.
- Unreadable ignore file: `SCAN_IGNORE_READ_FAILED`, scan continues without that file.
- Invalid ignore pattern: `INVALID_IGNORE_PATTERN` or `IGNORE_PATTERN_TOO_LONG`, scan continues.
- Symlink: never followed; skipped with `symlink`, `symlink-escape`, `broken-symlink`, or `symlink-loop` reason and diagnostic.
- Secret-like file: skipped before any content read; `skippedSecrets` counter.
- Binary file: NUL byte in the sniffed prefix; `binary` counter and skipped record.
- Oversized file: configured byte limit; `oversized` counter and skipped record.
- Unsupported file type or unrepresentable name: skipped with an explicit reason.
- Path separators: normalized to POSIX; null bytes and `..` segments are rejected.

Trade-offs: a hand-written walker and ignore matcher avoid runtime dependencies and keep behavior inspectable. The cost is incomplete gitignore coverage (no global excludes or `core.excludesFile`), case-sensitive matching on every platform, and no re-inclusion inside a pruned directory. `lstat` plus a bounded sniff avoids following links and reading whole files, at the cost of classifying UTF-16 text as binary and missing NUL bytes beyond the sniff window. Secret-like files are excluded by name policy rather than content inspection, which may skip harmless files such as `.env.example`; this is deliberate and documented. Shelling out to `git ls-files` was rejected because it adds a Git-version and locale dependency and would make discovery depend on the index rather than the working tree.

LOC profiling algorithm:

1. Validate the root, file array, filesystem adapter, and positive `maxFileBytes` limit; invalid options fail with a stable `RepositoryError`.
2. Normalize each record path to repository-relative POSIX form. Absolute paths, null bytes, `.`/`..` segments, trailing separators, and overlong paths are diagnostics, not crashes.
3. Skip records already marked `isBinary` or `isOversized` without opening them.
4. `lstat` the absolute target. Missing, unreadable, non-regular, and symbolic-link targets produce a diagnostic and leave `lines` and `contentHash` null; symbolic links are never followed.
5. Reject targets larger than `maxFileBytes`, then read the bytes once.
6. Reject NUL-containing bytes as binary. Otherwise compute `contentHash` as SHA-256 of the raw bytes, decode UTF-8, and strip a leading BOM.
7. Split text on CRLF, CR, or LF. A trailing newline does not create an extra empty line; an empty file has zero lines.
8. Classify each line as source, comment, or blank using the language's comment profile, then sort files and diagnostics with code-unit comparators.

Line-count definition: `total` is the number of split lines; `source` counts lines containing code or a string literal outside a comment; `comment` counts lines containing only whitespace and/or comment text, including blank-looking lines inside a block comment; `blank` counts lines containing only whitespace outside a comment. The invariant is `total = source + blank + comment`.

Comment heuristic: each language has line-comment tokens (for example `//`, `#`, `--`, `;`) and block-comment pairs (for example `/* ... */`, `<!-- ... -->`, `--[[ ... ]]`). The scanner tracks block-comment state across lines, skips quoted strings with backslash escapes, and supports nested block comments for Haskell, Kotlin, Rust, and Swift. It does not parse template literals, regular-expression literals, here-documents, Python triple-quoted strings, or language grammar. A line with code followed by a comment is a source line; only comment-only lines count as comments. An unterminated block comment marks the remaining lines as comments and emits `PROFILE_UNTERMINATED_BLOCK_COMMENT`.

Complexity: `O(B + L * T)` time and `O(B)` memory per file, where `B` is file size, `L` is line count, and `T` is the number of comment tokens for the language. The default 1 MiB file cap bounds memory; larger files are reported rather than read. Directory rollups are computed by `buildFileTree` in `O(F + D)` time over the enriched records.

LOC edge cases and failure modes:

- Empty file: zero lines in every category.
- Missing file between discovery and profiling: `PROFILE_FILE_MISSING`, null counts.
- Permission denied: `PROFILE_STAT_FAILED` or `PROFILE_READ_FAILED`, null counts, analysis continues.
- Symbolic link or non-regular file: `PROFILE_NOT_REGULAR_FILE`, never followed.
- File grows beyond the profiling limit: `PROFILE_FILE_TOO_LARGE`, null counts.
- NUL byte in content: `PROFILE_BINARY_CONTENT`, null counts.
- Invalid path or record: `PROFILE_INVALID_PATH`, `PROFILE_PATH_TOO_LONG`, or `PROFILE_INVALID_FILE_RECORD`; no absolute path is emitted.
- Unterminated block comment: remaining lines counted as comments plus a warning.
- UTF-8 BOM: stripped before counting.
- CRLF, CR, and LF: treated as line breaks; a trailing break does not add a line.
- Invalid UTF-8: decoded with replacement characters; line counts are unaffected except in rare byte sequences that contain line-break bytes.
- Duplicate paths: preserved and canonically sorted; `buildFileTree` reports duplicates.

LOC trade-offs: a line-based lexical heuristic is deterministic, dependency-free, and fast, but it is not a parser and will misclassify unusual constructs such as multi-line template literals or here-documents. Reading whole files up to a fixed cap is simpler than streaming and gives exact content hashes, at the cost of memory proportional to the cap. `lstat` followed by `readFile` is not a race-free `O_NOFOLLOW` open on every platform; a local attacker who can swap a path between the two calls is outside the current threat model, and this residual TOCTOU is documented rather than hidden. Counting a code line with a trailing comment as source (rather than splitting the line) keeps the categories mutually exclusive and the total exact; the alternative would require column-level attribution and a more complex, less explainable model.

#### Complexity profiling (Implemented)

After LOC profiling, the scanner enriches each `FileRecord` with a documented complexity proxy. This is a heuristic, not a true cyclomatic complexity calculation. It operates on line-oriented text using language-specific branch keywords and brace/indentation tracking to estimate nesting depth.

**Limitations (explicit and documented):**
- Does not parse language grammar; operates on lexical tokens only.
- Does not handle ternary operators, short-circuit operators, or implicit branches (e.g., `&&`/`||` chains) as separate branches.
- Does not account for exception handling (try/catch/finally) in languages where it affects control flow.
- Nesting depth is tracked via braces `{}` and indentation for languages that use significant indentation (Python). It does not track `do/while`, `switch/case`, or label nesting.
- Comment and string masking is best-effort; complex nested strings or template literals may be misclassified.
- The proxy is language-sensitive; unsupported languages fall back to a generic brace/keyword set.
- The score is a dimensionless proxy value, not a cyclomatic complexity number. It should not be compared across languages or treated as a precise defect predictor.

**Formula (version 1.0.0):**
```
branchCount = total occurrences of branch keywords outside comments/strings
maxNestingDepth = maximum brace/indentation nesting level encountered
score = branchCount + maxNestingDepth * 0.1
```
The weighting (0.1 for nesting) keeps branch count as the dominant factor while still surfacing deeply nested code. Both components are reported separately so consumers can apply their own weighting. The formula version is emitted with every result.

**Algorithm:**
1. For each profiled file, read the content again (or reuse if cached) and split into lines.
2. Mask comments and string literals using the same comment profiles as LOC profiling.
3. Count branch keywords in masked text using word-boundary matching per language.
4. Track nesting depth: brace counting for C-style languages, indentation tracking for Python.
5. Compute score and emit enriched `FileRecord` with `complexity: { branchCount, maxNestingDepth, score, formulaVersion }`.

**Complexity:** `O(B + L * K)` time and `O(B)` memory per file, where `B` is file size, `L` is line count, and `K` is the number of branch keywords for the language.

**Edge cases and failure modes:**
- Empty file: returns zero complexity with `COMPLEXITY_EMPTY_CONTENT` diagnostic.
- File unreadable during complexity pass: `COMPLEXITY_READ_FAILED` diagnostic, complexity null.
- File skipped due to failed LOC profiling: `COMPLEXITY_SKIPPED` diagnostic, complexity null.
- Invalid path or record: `COMPLEXITY_INVALID_PATH`, `COMPLEXITY_PATH_TOO_LONG`, or `COMPLEXITY_INVALID_FILE_RECORD` diagnostic.
- Binary/oversized files from discovery: skipped without reading, `COMPLEXITY_SKIPPED` diagnostic.

**Trade-offs:** A lexical heuristic is deterministic, dependency-free, and fast, but it is not a parser. It misclassifies ternary operators, short-circuit chains, and complex string/template constructs. The score is a proxy, not cyclomatic complexity, and must not be treated as a precise defect predictor. The formula version is emitted to detect algorithm changes.

### 6.2 Parser

Purpose: extract symbols and imports from supported languages without a full AST dependency.

Adapter interface:

```text
extract(text, filePath) -> {
  symbols: SymbolRecord[],
  imports: ImportEdge[],
  diagnostics: Diagnostic[]
}
```

Algorithm:

1. Classify the file by extension and language rules.
2. Mask comments and string literals while preserving byte offsets and line numbers.
3. Scan masked text for language-specific import and symbol patterns.
4. Emit symbols and edges with stable identifiers and source lines.
5. Return diagnostics for malformed or unsupported constructs.

Complexity: `O(B)` time and `O(B)` auxiliary memory per file, where `B` is file size.

#### 6.2.1 JavaScript/TypeScript Adapter

Implemented in `src/core/parser/javascript.js`. Registered for extensions: `js`, `jsx`, `mjs`, `cjs`, `ts`, `tsx`.

Supported patterns:
- ESM: `import ... from ...`, `import ...`, `export ... from ...`, `export ...`
- CommonJS: `require(...)`, `module.exports`, `exports.x`
- Dynamic: `import(...)` with literal specifiers only
- Re-exports: `export { ... } from ...`, `export * from ...`
- Symbols: function, class, const/let/var, interface, type, enum (TS)
- Tracks export status via `export` keyword and `export { ... }` declarations

Masking: single-pass masking handles line comments (`//`), block comments (`/* */`), strings (`'`, `"`), and template literals (`` ` ``). Nested block comments supported for TypeScript/Haskell/Rust/Swift style.

Limitations (explicit):
- Not a full parser; operates on lexical tokens only.
- Does not resolve module specifiers to files (deferred to graph phase).
- Does not handle complex TypeScript constructs (conditional types, mapped types) as symbols.
- Arrow function expressions assigned to variables are detected; standalone arrows are not.
- `export default` anonymous declarations may not produce a named symbol.

#### 6.2.2 Python Adapter

Implemented in `src/core/parser/python.js`. Registered for extensions: `py`, `pyw`, `pyi`.

Supported patterns:
- `import module`
- `import module as alias`
- `from module import name`
- `from module import name as alias`
- `from module import *`
- `from .module import name` (relative imports, single dot)
- `from ..module import name` (parent package imports, double dot)
- `from ...module import name` (grandparent and higher, triple dot)
- Symbols: `def` (functions), `async def`, `class`, module-level variables
- `__all__` export list (list or tuple form)
- Decorators on functions and classes (including stacked decorators)
- Type aliases (Python 3.10+): `type Name = ...`

Masking: single-pass masking handles line comments (`#`), triple-quoted strings (`"""` and `'''`), and regular strings (`"` and `'`). Escaped quotes within strings are handled correctly. F-strings, raw strings, and bytes literals are masked as strings.

Limitations (explicit):
- Not a full parser; operates on lexical tokens only.
- Does not resolve module specifiers to files (deferred to graph phase).
- Does not extract nested class/function bodies as separate symbols beyond indentation tracking.
- Does not handle `match`/`case` (Python 3.10+) as symbols.
- Variable assignments inside functions/classes are not extracted (only module-level).
- Dunder names (`__xxx__`) are skipped as variables (except `__all__` for export tracking).
- Lambda expressions assigned to variables extract the variable, not the lambda.

Edge cases and failure modes:

- Empty file: no symbols, no edges, no error.
- Malformed syntax: diagnostic with file, line, language, and reason; continue.
- Dynamic import: include only when the specifier is a deterministic literal; otherwise diagnostic.
- Re-export: model as a distinct edge kind.
- Macro-heavy C/C++: basic guards only; document limitations.
- Very large file: enforce the scanner size cap before parsing.

Trade-offs: regex and masking are predictable and dependency-free, but they are not a full parser. Type resolution, macro expansion, and language edge cases are out of scope. This is a deliberate trade for zero dependencies and byte-identical output; revisit only with an ADR that justifies a parser dependency.

#### 6.2.3 C/C++ Adapter

Implemented in `src/core/parser/cpp.js`. Registered for extensions: `c`, `h`, `cpp`, `cc`, `cxx`, `hpp`, `hh`, `hxx`, `c++`, `h++`.

Supported patterns:
- `#include <system>` (system headers)
- `#include "local"` (local headers)
- Function definitions: `return_type name(params) { ... }`
- Function declarations: `return_type name(params);`
- Class/struct/union definitions
- Namespace definitions (C++)
- Enum definitions: `enum Name { ... }` and `enum class Name { ... }`
- Typedef declarations: `typedef type name;`
- C++11 using aliases: `using name = type;`
- Macro definitions: `#define NAME value` (extracted as constants)
- Macro guard detection: `#ifndef NAME` / `#define NAME` / `#endif`

Masking: single-pass masking handles line comments (`//`), block comments (`/* ... */`), string literals (`"..."` and `'...'`), raw string literals (`R"(...)"`), and character literals (`'...'`). Escaped characters within strings and chars are handled.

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

Edge cases and failure modes:

- Empty file: no symbols, no imports, no error.
- Malformed syntax: diagnostic with file, line, language, and reason; continue.
- Macro guard warnings: missing `#define` or `#endif` reported as warnings.
- Complex return types (pointers, const qualifiers): may not be parsed perfectly.
- Very large file: enforce the scanner size cap before parsing.

Trade-offs: regex and masking are predictable and dependency-free, but they are not a full parser. C/C++ declarator syntax is notoriously complex; the heuristic captures common patterns but will miss edge cases. Type resolution, macro expansion, and template instantiation are out of scope. This is a deliberate trade for zero dependencies and byte-identical output; revisit only with an ADR that justifies a parser dependency.

#### 6.2.4 Java Adapter

Implemented in `src/core/parser/java.js`. Registered for extension: `java`.

Supported patterns:
- Package declarations: `package com.example;`
- Import statements: `import package.Class;`, `import package.*;`, `import static package.Class;`, `import static package.*;`
- Class declarations: `class`, `abstract class`, `final class`, `sealed class`, `non-sealed class`, `public/protected/private` modifiers
- Interface declarations: `interface`, `extends`, generics
- Enum declarations: `enum`, with constants and methods
- Record declarations (Java 16+): `record Name(type field, ...) { ... }`
- Annotation type declarations: `@interface Name { ... }`
- Method declarations: `modifiers returnType name(params) [throws] { ... }` or `;` (abstract)
- Constructor declarations (not extracted as separate symbols)
- Field declarations: `modifiers type name [= value] (, name [= value])* ;`
- Annotations on types, methods, and fields (including stacked annotations)
- Export detection: `public` modifier or common framework annotations (`@Component`, `@Service`, `@Entity`, `@RestController`, `@Repository`, `@Controller`, `@Table`, `@Export`, `@PublicApi`)

Masking: single-pass masking handles line comments (`//`), block comments (`/* ... */`), string literals (`"..."`), character literals (`'...'`), and text blocks (`"""..."""`). Escaped characters within strings/chars are handled correctly.

Limitations (explicit and documented):
- Not a full parser; operates on lexical tokens only.
- Does not resolve import paths to files (deferred to graph phase).
- Does not handle complex generics in full detail.
- Does not extract local variables inside method bodies.
- Annotation parameter values are not parsed in detail.
- Nested classes are extracted but nesting context is limited.
- Lambdas and method references are not extracted as symbols.
- Local classes inside methods are not extracted.

Edge cases and failure modes:

- Empty file: no symbols, no imports, no error.
- Malformed syntax: diagnostic with file, line, language, and reason; continue.
- Text blocks: multi-line text blocks are masked but not fully tracked across lines.
- Very large file: enforce the scanner size cap before parsing.
- Package-private (no modifier) fields and classes are extracted.
- Static nested classes are extracted; inner classes are extracted; anonymous and local classes are not.

Trade-offs: regex and masking are predictable and dependency-free, but they are not a full parser. Java's generics and annotation syntax add complexity; the heuristic captures common patterns but will miss edge cases. Type resolution and annotation processing are out of scope. This is a deliberate trade for zero dependencies and byte-identical output; revisit only with an ADR that justifies a parser dependency.

#### 6.2.5 Go Adapter

Implemented in `src/core/parser/go.js`. Registered for extension: `go`.

Supported patterns:
- Package declarations: `package name`
- Import statements: `import "path"` and `import ( "path1" "path2" )`
- Import aliases: `import alias "path"` and blank identifier `import _ "path"`
- Relative imports: `import "./local"` and `import "../parent"`
- Function declarations: `func name(...) ...`
- Method declarations: `func (receiver) name(...) ...` with value and pointer receivers
- Type declarations: `struct`, `interface`, type alias (`type Name = Type`), named type (`type Name Type`), function types
- Variable declarations: `var name = ...`, `var ( ... )` at package level
- Constant declarations: `const name = ...`, `const ( ... )`, `iota` support
- Export detection: identifiers starting with uppercase letter are exported

Masking: single-pass masking handles line comments (`//`), block comments (`/* ... */`) including nested block comments, string literals (`"..."` with escapes), raw string literals (`` `...` ``, can span multiple lines), and rune literals (`'...'` with escapes). Escaped characters within strings and runes are handled correctly.

Limitations (explicit and documented):
- Not a full parser; operates on lexical tokens only.
- Does not resolve import paths to files (deferred to graph phase).
- Does not extract local variables inside function bodies.
- Does not handle generics (Go 1.18+) in full detail for type parameters.
- Does not extract `init()` functions as distinct from other functions.
- Embedded struct fields are not extracted as separate symbols.

Edge cases and failure modes:

- Empty file: no symbols, no imports, no error.
- Malformed syntax: diagnostic with file, line, language, and reason; continue.
- Raw string literals spanning multiple lines: handled by masking state tracking.
- Blank identifier imports: extracted with alias `_` in resolution metadata.
- Very large file: enforce the scanner size cap before parsing.
- Multi-line import blocks: parsed until closing `)`.

Trade-offs: regex and masking are predictable and dependency-free, but they are not a full parser. Go's type syntax and generic support add complexity; the heuristic captures common patterns but will miss edge cases. Type resolution and generic type parameter parsing are out of scope. This is a deliberate trade for zero dependencies and byte-identical output; revisit only with an ADR that justifies a parser dependency.

### 6.3 Graph

Purpose: resolve imports, detect cycles, and compute impact.

Module resolution:

1. Normalize the importing file's directory.
2. Try relative specifiers against deterministic extension and index candidates.
3. Try configured aliases and package roots.
4. Classify unresolved non-relative specifiers as external or unresolved.
5. Record the resolution strategy and candidate order.

Cycle detection: iterative Tarjan strongly connected components. Deterministic ordering comes from sorting node identifiers and adjacency lists. Each SCC with more than one node, or a self-loop, yields a cycle. Cycles are canonicalized by rotating to the lexicographically smallest node and then sorted.

Blast radius: reverse breadth-first search from the target file. Direct impact is the set of immediate reverse neighbors; indirect impact is the reachable set minus direct impact. Complexity is `O(V + E)` per query.

Graph metrics: fan-in is incoming edge count, fan-out is outgoing edge count, and degree is their sum. Module rollups aggregate file metrics by directory or configured module boundary.

Edge cases and failure modes:

- Empty graph: valid, with zero nodes and edges.
- Self-import: self-loop cycle.
- Duplicate edges: de-duplicate by stable edge identity, preserving the first deterministic occurrence.
- Unresolved import: edge with `resolved: false` plus a diagnostic.
- External package: external node plus an edge marked external.
- Very deep graph: iterative algorithms avoid call-stack overflow.

Trade-offs: file-level nodes are the default because they are stable and cheap; symbol-level nodes are optional and increase graph size. The resolver is deterministic but not a full module system; ambiguous cases are reported rather than guessed.

### 6.4 Git miner

Purpose: derive churn, hotspots, coupling, and bus factor from history.

Algorithm:

1. Invoke local Git with a fixed format and NUL-delimited `--numstat` output.
2. Parse commit metadata and changed files.
3. Aggregate insertions and deletions per path.
4. Classify bug-fix commits using the documented keyword set and case rules.
5. Compute the hotspot score with the documented formula and normalization.
6. Build co-change pairs with support and confidence thresholds.
7. Compute contributor shares and the bus factor per scope.
8. Sort all outputs with explicit comparators and tie-breakers.

Complexity: `O(C * A + P log P)` time, where `C` is commits, `A` is average changed files per commit, and `P` is the number of candidate pairs. Memory is `O(F + P)` for files and pairs.

Edge cases and failure modes:

- Empty history: valid empty history model.
- Shallow clone: report limited history; do not pretend completeness.
- Merge commits: configurable inclusion; default documented.
- Renames: use the new path and record the previous path.
- Binary files: `-` in numstat; count as changed without line counts.
- Git unavailable: runtime error with a stable code; core analysis remains usable.
- Repository mutation: forbidden; use read-only Git commands and verify with tests.

Trade-offs: Git is the source of truth for history, but its output formats vary across versions. The adapter pins the format and parses defensively. Heuristic bug-fix classification is intentionally simple and configurable; it is a signal, not a verdict, and confidence is reported.

#### 6.4.1 Git log parsing

The `parseGitLog` function in `src/core/git-miner/parser.js` parses `git log --numstat -z --pretty=format:...` output. The format uses NUL (`\0`) delimiters between fields and double-NUL between commits, making it safe for paths containing special characters. Each commit block contains: hash, author name, author email, author timestamp, committer timestamp, subject, followed by zero or more numstat triples (insertions, deletions, path).

Parsing is defensive: malformed blocks, invalid hashes, invalid timestamps, and incomplete numstat lines are reported as diagnostics rather than causing crashes. Commits are sorted by author timestamp (oldest first), then by hash for tie-breaking.

#### 6.4.2 Churn computation

`computeChurn` in `src/core/git-miner/churn.js` aggregates insertions, deletions, and commit counts per file. `churn = insertions + deletions`. Results are sorted by churn descending, then commits descending, then path ascending. Directory-level churn is computed by `aggregateChurnByDirectory`, summing file churn into parent directories.

#### 6.4.3 Bug-fix keyword scoring

`scoreBugFix` in `src/core/git-miner/bug-fix.js` matches commit subjects against a documented keyword set (`BUG_FIX_KEYWORDS`) using case-insensitive word-boundary matching. Keywords include: `fix`, `fixes`, `fixed`, `bug`, `bugs`, `defect`, `patch`, `hotfix`, `repair`, `resolve`, `regression`, `crash`, `leak`, `race`, `deadlock`, `overflow`, `segfault`, `exception`, `error`, `typo`, `off-by-one`, `null pointer`, and others. The keyword set is configurable and documented. Custom keyword sets can be provided. Matches are whole-word only to avoid false positives like "fixing" or "buggy".

#### 6.4.4 Hotspot scoring

`computeHotspots` in `src/core/git-miner/hotspots.js` computes a hotspot score for files and directories.

**Formula (v1.0.0):**
```
score = 0.5 * normalizedChurn + 0.3 * normalizedBugFixes + 0.2 * normalizedRecency
```
Where:
- `normalizedChurn = churn / maxChurn` (0 to 1)
- `normalizedBugFixes = bugFixCommits / maxBugFixCommits` (0 to 1)
- `normalizedRecency = 1 - (daysSinceLastChange / maxDaysInWindow)` (0 to 1, more recent = higher)

Weights: churn=0.5, bugFix=0.3, recency=0.2.

Confidence labels based on commit count:
- "high": >= 20 commits
- "medium": 5-19 commits
- "low": < 5 commits

Results are sorted by score descending, then commits descending, then churn descending, then path ascending. Competition ranks are assigned.

#### 6.4.5 Temporal coupling

`computeTemporalCoupling` in `src/core/git-miner/coupling.js` builds co-change pairs from commits. For each commit, all pairs of changed files are considered. Support = number of commits where both files changed. Confidence = support / max(commits touching A, commits touching B).

Default thresholds: `minSupport = 3`, `minConfidence = 0.3`. These are configurable.

Pairs are canonicalized (lexicographically smaller path first) and sorted by support descending, then confidence descending, then lexicographically. Competition ranks assigned.

#### 6.4.6 Bus factor

`computeBusFactor` in `src/core/git-miner/bus-factor.js` computes the minimum number of contributors needed to reach a concentration threshold (default 0.8) per file, directory, and module (top-level directory).

Contributors are sorted by commits descending. The bus factor is the smallest `k` such that the top `k` contributors cover >= threshold of commits. Results are sorted by factor ascending (lower = higher risk), then scope type (file > directory > module), then path. Competition ranks assigned.

Global contributor list is also returned, sorted by commits descending.

### 6.5 Metrics

Purpose: combine module outputs into a single labeled, sourced, normalized report.

Status: implemented for scanner, LOC profiler, complexity profiler, parser, graph, and history inputs in `src/core/metrics`.

Algorithm:

1. Collect inputs from discovery counters/languages, the LOC profiler, the complexity profiler, parser, graph, and history.
2. Build one metric per counted quantity with a dotted id (`<section>.<group>.<name>`, e.g. `scanner.files.included`, `aggregate.lines.sourcePercent`), a label, a unit, the producing stage as source, and an explanation.
3. Normalize derived values with fixed-precision rounding (`roundValue`) before serialization.
4. Order sections by a fixed canonical list (scanner, profile, complexity, parser, graph, history, aggregate) and sort metrics with `compareMetrics`: id, then label, then source, then value — a total order independent of input order.
5. Assign competition ranks within each section by value descending with an id tie-break; non-numeric values are unranked.
6. Record every formula version in `formulaVersions`; reports never mix formula versions.

Complexity: `O(M log M)` for sorting `M` metrics; otherwise linear in input size.

Edge cases and failure modes:

- Missing input section: emit an explicit unavailable metric with a `null` value plus a `METRICS_MISSING_SECTION` diagnostic, never a fabricated zero.
- Invalid metric entry: drop it and report a `METRICS_INVALID_METRIC` diagnostic; analysis continues.
- Division by zero: emit a `null` value plus a `METRICS_DIVISION_BY_ZERO` diagnostic.
- Floating-point noise: round to a fixed number of decimal places before serialization.
- Conflicting formulas: version every formula; never mix versions in one report.

Trade-offs: a single aggregation layer is easier to explain and test, but it must not hide provenance. Every value carries its source and formula version so a reviewer can trace it back. Flattening all sections into one sorted `metrics` array makes CLI tables and JSON output share a single ordering; the canonical section order in `sections` preserves grouping for readers.

### 6.6 Local HTTP server

Purpose: serve the deterministic analysis snapshot over a local HTTP API and guard any static asset serving.

Status: implemented in `src/cli/server`. The server binds to `127.0.0.1` by default (never a public address), runs the analysis pipeline once at startup, and serves every request from the frozen `MetricsReport` snapshot so responses are byte-identical across requests.

Routes:

- `GET /api/v1/health` -> `{ status, schemaVersion, apiVersion }` (200).
- `GET /api/v1/analysis` -> the full `MetricsReport` (200), or `API_NOT_IMPLEMENTED` (503) when no report is available.
- `GET /api/v1/*` otherwise -> `API_NOT_FOUND` (404).
- Non-GET API methods -> `API_METHOD_NOT_ALLOWED` (405).
- `GET /<path>` -> static asset from the document root, or a stable JSON error.

Static serving safety:

- Request paths are normalized (backslashes to slashes, duplicate slashes collapsed).
- Null bytes are rejected (`INVALID_PATH`, 400).
- `..` traversal segments are rejected (`PATH_TRAVERSAL`, 400).
- The resolved absolute path is containment-checked against the document root; escapes are rejected (`PATH_TRAVERSAL`, 400).
- The final component is checked with `lstat`; symlinks are never followed, and symlinks escaping the root are rejected (`SYMBOLIC_LINK_ESCAPE`, 400).
- Missing files and non-file targets return `API_NOT_FOUND` (404).
- Error messages never contain the absolute document root or repository paths.

Error shape: `{ "error": { "code", "message", "apiVersion" } }` with stable codes. No absolute paths or repository contents leak in responses.

Complexity: each request is `O(1)` for API routes (served from the in-memory snapshot) and `O(R)` for static path normalization plus a single `lstat` for static assets, where `R` is request-path length.

Failure modes and degradation:
- Error messages never contain the absolute document root or repository paths.

Error shape: `{ "error": { "code", "message", "apiVersion" } }` with stable codes. No absolute paths or repository contents leak in responses.

Complexity: each request is `O(1)` for API routes (served from the in-memory snapshot) and `O(R)` for static path normalization plus a single `lstat` for static assets, where `R` is request-path length.

Failure modes and degradation: