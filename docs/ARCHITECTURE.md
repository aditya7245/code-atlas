# CodeAtlas Architecture

Status: design contract for the CodeAtlas flagship program.
Current implementation: `bin/cli.js` and `src/cli/arguments.js` parse command-line arguments; `src/core/scanner` implements repository discovery, direct Git metadata reading, a gitignore subset, binary/oversized/secret classification, deterministic counters, a deterministic file tree with directory aggregates, and deterministic LOC profiling with content hashes; `src/cli/analysis` runs the discovery/profile/complexity/metrics pipeline; `src/cli/server` implements the local HTTP server with a versioned JSON API and safety-guarded static serving. Parsing, graph analysis, Git mining, and the web visualizer are not implemented yet. Sections marked **Target** describe the contract that implementation must satisfy. Do not cite this document as evidence that a capability exists.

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
| `kind` | string | Function, class, method, variable, type, interface, or language-specific kind. |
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
| `files` | `ChangedFile[]` | Path, previous path, status, insertions, deletions. |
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

`MetricsReport` is implemented in `src/core/metrics` for scanner, LOC profiler, and complexity profiler inputs; parser, graph, and history sections are reserved for Phases 2 and 3 and emit explicit unavailable metrics when their input is absent.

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
| `GET /api/v1/graph` | Target | Graph payload for the visualizer (Phase 2). |
| `GET /api/v1/search?q=` | Target | Ranked file and symbol results (Phase 4). |
| `GET /api/v1/time-travel?commit=` | Target | Snapshot-scoped analysis (Phase 5). |
| `GET /api/v1/diff?base=&head=` | Target | E1 diff impact summary (E1). |
| `GET /` and static assets | Implemented (guarded) | Static visualizer assets with path-traversal, null-byte, and symlink-escape protection. No visualizer UI exists yet; missing assets return 404. |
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

### 6.5 Metrics

Purpose: combine module outputs into a single labeled, sourced, normalized report.

Status: implemented for scanner, LOC profiler, and complexity profiler inputs in `src/core/metrics`. Parser, graph, and history sections are reserved for Phases 2-3 and emit explicit unavailable metrics until their inputs exist.

Algorithm:

1. Collect inputs from discovery counters/languages, the LOC profiler, and the complexity profiler (parser, graph, and history are placeholders until their phases land).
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

Error shape: `{ error: { code, message, apiVersion } }` with stable codes. No absolute paths or repository contents leak in responses.

Complexity: each request is `O(1)` for API routes (served from the in-memory snapshot) and `O(R)` for static path normalization plus a single `lstat` for static assets, where `R` is request-path length.

Failure modes and degradation:

- Port already in use: the listen error is reported on stderr with an actionable message and the process exits `RUNTIME` (exit 2).
- Repository analysis failure at startup: reported as a repository error with a stable code; the server does not start.
- WebSocket is not implemented in this milestone; the API is HTTP-only and degrades cleanly (no live updates).

Trade-offs: running the analysis once at startup keeps the HTTP layer free of analysis concerns and guarantees byte-identical responses, but the snapshot is stale for as long as the server runs. A live re-scan per request or a WebSocket time-travel channel is deferred to later phases.

## 7. Invariants and determinism contract

| ID | Invariant |
| --- | --- |
| I1 | `src/core` never imports from `src/cli`, `src/web`, or `src/extensions`. |
| I2 | Pure core functions produce byte-identical output for identical input and configuration. |
| I3 | All emitted paths are repository-relative POSIX paths; absolute paths never appear in API, export, or SARIF output. |
| I4 | Every list has a total, documented comparator; ties are broken deterministically, never by insertion order alone. |
| I5 | Core analysis never reads the wall clock. Time windows are explicit configuration. |
| I6 | Core analysis never accesses the network. |
| I7 | No unseeded randomness. Layout and fixture generation use recorded seeds. |
| I8 | Parse and scan failures are diagnostics, not process crashes. |
| I9 | Scan counters reconcile: `discovered = included + ignored + binary + oversized + errors`. |
| I10 | Every graph edge endpoint exists as a node; resolved edges point to repository files. |
| I11 | SCCs partition graph nodes; cycles are canonicalized and sorted. |
| I12 | Every metric has a label, unit, source, and explanation path. |
| I13 | Every score has a formula version; reports never mix formula versions. |
| I14 | The server binds to `127.0.0.1` by default and rejects path traversal, null bytes, and symlink escapes. |
| I15 | Secrets and `.env` files are never parsed for content or embedded in reports. |
| I16 | Static exports are self-contained, offline-capable, and free of absolute paths and secrets. |
| I17 | Tests never depend on the developer's real repositories, network, current time, locale, timezone, or unseeded randomness. |
| I18 | Extensions consume versioned output and never mutate core state or the target repository. |
| I19 | Run metadata is excluded from deterministic fingerprints and export comparisons. |
| I20 | The working tree and Git index are never modified by analysis, mining, or diff inspection. |
| I21 | Symbolic links are never followed during discovery; every symlink is skipped with a reason and diagnostic. |
| I22 | Secret-like files are never opened for content; they are excluded by name policy and counted. |
| I23 | Git metadata is read-only and never included as an analysis input. |
| I24 | Ignore evaluation is case-sensitive, last-match-wins, and reports unsupported patterns as diagnostics. |
| I25 | Every metric carries `id`, `label`, `value`, `unit`, `source`, and `explanation`; `null` means unavailable and is never coerced to `0`. |
| I26 | Metrics sections follow the canonical order and the flattened metrics array is sorted by `compareMetrics`, a total order independent of input order. |
| I27 | Ranks use competition ranking within a section; non-numeric values are unranked. |
| I28 | Derived values are rounded to fixed precision before serialization, and every formula version is recorded in `formulaVersions`. |

## 8. Failure modes and degradation

| Condition | Detection | Behavior | User-visible result | Stable code / exit |
| --- | --- | --- | --- | --- |
| Repository path does not exist or is not a directory | Filesystem check | Stop before analysis. | Actionable error. | `INVALID_REPOSITORY` / exit 1 |
| Directory is not a Git repository | `.git` validation | Stop before analysis. | Explain that Git metadata is required. | `NOT_A_GIT_REPOSITORY` / exit 2 |
| Repository limits or policy are invalid | Configuration validation | Stop before analysis. | Explain the invalid option. | `INVALID_CONFIGURATION` / exit 1 |
| `.git` is a symbolic link | `lstat` check | Continue searching ancestors. | Treated as no Git metadata at that level. | `NOT_A_GIT_REPOSITORY` if none found |
| Worktree `gitdir` is missing or invalid | Metadata read | Keep static analysis; set `head` to `null`. | Diagnostic with `.git` as the source. | `GIT_METADATA_INVALID` |
| HEAD ref is unborn or unresolved | Loose ref then packed-refs | Keep static analysis; set `head` to `null`. | Diagnostic on `.git/HEAD`. | `GIT_REF_UNRESOLVED` |
| HEAD ref is malformed or escapes the Git directory | Ref-name validation | Keep static analysis; set `head` to `null`. | Diagnostic on `.git/HEAD`. | `GIT_METADATA_INVALID` |
| Git executable is unavailable | Spawn failure | Stop history mining; keep static analysis if possible. | Explain the missing dependency. | `GIT_UNAVAILABLE` / exit 2 |
| Permission denied during scan | Filesystem error | Record a diagnostic, increment `errors`, and continue where possible. | Entry listed in `skipped` with an error reason. | `SCAN_STAT_FAILED` / `SCAN_READ_FAILED` |
| Permission denied on a directory | Directory read error | Record a diagnostic and continue with siblings. | Directory error counter. | `SCAN_DIRECTORY_READ_FAILED` |
| Ignore file cannot be read | Filesystem error | Continue without that file's rules. | Diagnostic naming the ignore source. | `SCAN_IGNORE_READ_FAILED` |
| Invalid ignore pattern | Pattern compiler | Treat literally or skip; continue. | Diagnostic with source and line. | `INVALID_IGNORE_PATTERN` |
| Binary file | NUL-byte heuristic and size check | Skip content analysis; keep metadata. | Explicit binary counter. | Counter |
| Oversized file | Configured byte limit | Skip content analysis; keep metadata. | Explicit oversized counter. | Counter |
| Malformed source file | Parser diagnostic | Continue with other files. | File-level diagnostic. | `PARSE_ERROR` |
| Unresolved import | Resolver | Keep edge with `resolved: false`. | Unresolved count and list. | `UNRESOLVED_IMPORT` |
| Circular dependency | SCC detection | Report cycle; do not fail. | Cycle list and blast radius. | Graph data |
| Empty repository | Scan result | Produce an empty snapshot. | Explicit empty state. | Success |
| Symlink escape | Real-path check | Do not follow; record a diagnostic. | Skipped-symlink counter. | `SYMBOLIC_LINK_ESCAPE` |
| Broken or looping symlink | Real-path failure | Do not follow; record a diagnostic. | Skipped-symlink counter. | `SYMBOLIC_LINK_BROKEN` / `SYMBOLIC_LINK_LOOP` |
| Secret-like file | Name policy | Skip before any content read. | `skippedSecrets` counter. | Counter |
| Unsupported file type or name | `lstat` / name check | Skip with an explicit reason. | `unsupported` counter. | `UNSUPPORTED_FILE_TYPE` |
| Invalid metric entry | Metric validation | Drop the metric and record a diagnostic; analysis continues. | Report omits the invalid metric. | `METRICS_INVALID_METRIC` |
| Division by zero in a derived metric | `safeDivide` check | Emit a `null` value plus a `METRICS_DIVISION_BY_ZERO` diagnostic. | Null value, never a fabricated zero. | `METRICS_DIVISION_BY_ZERO` |
| Missing analysis section | Input check | Emit an unavailable metric with a `null` value plus a `METRICS_MISSING_SECTION` diagnostic. | Null value with an explanation. | `METRICS_MISSING_SECTION` |
| Path traversal request | Static handler validation | Reject the request. | 400/404 without file contents. | `PATH_TRAVERSAL` |
| Null byte in request path | Static handler validation | Reject the request. | 400 without file contents. | `INVALID_PATH` |
| Port already in use | Server listen error | Stop with an actionable message. | Explain how to choose another port. | `PORT_IN_USE` / exit 2 |
| WebSocket unavailable | Connection failure | Fall back to polling or a static snapshot. | UI remains usable. | Degraded mode |
| Export contains a secret-like file | Export allowlist | Skip the file and report it. | Export notes the omission. | Diagnostic |
| Benchmark budget exceeded | Benchmark harness | Report the failure with context. | Non-zero check exit. | Budget failure |

Every row must have at least one deterministic test. A failure mode without a test is a design gap, not an edge case.

## 9. Performance model

### 9.1 Complexity summary

| Operation | Target complexity | Notes |
| --- | --- | --- |
| Repository walk | `O(F + D + F * R)` | Sorted entries; `R` active ignore rules. |
| Ignore match | `O(R)` per entry | Linear rule scan; last match wins. |
| File profiling | `O(B)` | Bounded by size cap. |
| Parsing | `O(B)` per file | Linear masking and scanning. |
| Import resolution | `O(E * C)` | `E` edges, `C` candidates per specifier. |
| SCC and cycles | `O(V + E)` | Iterative Tarjan. |
| Blast radius | `O(V + E)` per query | Reverse BFS. |
| History mining | `O(C * A)` | Plus pair sorting. |
| Metric sorting | `O(M log M)` | Explicit comparators. |
| Search | `O(Q * log N)` after index build | Fuzzy ranking over `N` entries. |

### 9.2 Budgets

| Budget | Target | Measurement |
| --- | --- | --- |
| Initial scan of 10,000 files | Under 10 seconds on a modern laptop | Committed benchmark, median of repeated runs. |
| Graph interaction | Sustained 60 fps for visible nodes | Manual and scripted interaction check. |
| Search | Under 100 ms for 10,000 files after index build | Benchmark query set. |
| Memory | Avoid full file contents when metadata and imports suffice | Allocation and retained-memory check. |

### 9.3 Benchmark protocol

A performance claim is valid only when the benchmark record includes:

- CodeAtlas commit and schema version;
- Node.js version and operating system;
- CPU model and available memory;
- exact command and fixture seed;
- run count and aggregation method (median and p95);
- the budget being compared against.

Timings are operational metadata, not part of the deterministic analysis payload. Never compare timings across machines or Node.js versions without stating the difference.

## 10. Security and privacy boundaries

- Local-only by default: bind to `127.0.0.1`; never expose the repository or API to the network by default.
- Read-only repository access: analysis, mining, and diff inspection must not modify the working tree or index.
- No telemetry, analytics, crash reporting, or remote calls.
- No secret parsing: `.env` and secret-like files are skipped by policy and never embedded in exports.
- Static serving rejects path traversal, null bytes, and symlink escapes.
- API errors never leak absolute paths or repository contents beyond the local user's request.
- Exports and SARIF are sanitized: relative paths only, no secrets, no absolute machine paths.
- Case studies use public repositories at pinned revisions and commit only derived metrics, never the source tree.
- The server is a local development tool, not a multi-tenant service. No authentication theater or cloud assumptions.

## 11. Extension seams (Target)

Extensions are separate modules under `src/extensions/` (E1-E3) and `test/benchmarks/` (E4), with case studies under `docs/case-studies/` (E5). They consume versioned output and never fork core algorithms.

| Extension | Input seam | Output seam | Core dependency | Cost |
| --- | --- | --- | --- | --- |
| E1 PR / diff impact | Git diff, `DependencyGraph`, `HistoryModel` | `DiffImpactSummary` JSON + text | Graph, history | Local Git |
| E2 boundary rules | Rule JSON, `DependencyGraph` | `ViolationReport` JSON + text | Graph | Local |
| E3 SARIF 2.1.0 | `Diagnostic[]` | SARIF 2.1.0 JSON | Diagnostics | Local |
| E4 benchmarks | Seeded fixture generator, `AnalysisResult` | Benchmark record + budget check | Scanner, parser, graph | Local compute |
| E5 case studies | Pinned public repository, `AnalysisResult` | Case-study report | All core | Public repos |

Extension contract:

- Add a new module only when the seam exists; do not add a special case inside a core algorithm.
- Version the extension's output shape and test it for byte-identical serialization.
- Add a failure-mode row and a test for each new failure path.
- If the extension needs a paid service or a network call at runtime, redesign it or defer it with an ADR.
- Update this section and `ROADMAP.md` when an extension lands.

## 12. Testing strategy

| Test layer | What it proves | Examples |
| --- | --- | --- |
| Unit | Pure functions and formulas are correct at boundaries. | LOC classification, SCC ordering, hotspot formula, bus-factor math. |
| Fixture integration | Modules compose correctly on committed repositories. | Multi-language scan, circular dependencies, fixed Git history. |
| Determinism | Repeated runs and shuffled inputs produce canonical output. | Run analysis twice and compare JSON; shuffle directory entries. |
| Negative and adversarial | Malformed, empty, huge, binary, and unsafe inputs degrade correctly. | Truncated source, null byte path, symlink escape, empty repo. |
| Scanner policy | Ignore, binary, size, secret, and symlink rules are explicit. | Ignore glob matrix, worktree and packed-refs metadata, unreadable entries, secret skip, symlink loop. |
| Server safety | Static serving and API errors do not leak or escape. | Traversal, null byte, symlink, absolute path in error. |
| Performance | Budgets are met and regressions are visible. | Scan, graph, search, memory benchmarks. |
| Case-study reproducibility | Another person can reproduce reported numbers. | Pinned manifest and command checklist. |

Rules:

- Tests use `node --test`; no Jest, Vitest, or external test runner.
- Fixtures are committed or deterministically generated with a recorded seed.
- Tests never depend on the developer's real repositories, network, current time, locale, or timezone.
- Every bug fix adds a regression test that fails before the fix.
- Every failure-mode row in section 8 has at least one test.

### 12.1 Committed fixture repositories

The following deterministic fixture repositories are committed under `test/fixtures/` for integration testing and manual verification. Each is a real Git repository with fixed authors (`CodeAtlas Fixture <fixture@codeatlas.local>`), fixed commit timestamps (`2024-01-15T12:00:00+00:00`), and fixed commit messages. They are generated by `test/fixtures/generate.js` and are byte-identical when regenerated with the same Node.js version.

| Fixture | Purpose | Key characteristics |
| --- | --- | --- |
| `scan-basic` | Basic multi-language scanner testing | JavaScript, TypeScript, Python, Go, Java, C, Rust, Makefile, Markdown, JSON, TOML; `.gitignore` with standard patterns |
| `ignore-patterns` | Complex `.gitignore` matcher testing | Root and nested `.gitignore`, negation (`!`), directory-only patterns, anchored patterns, `**` globs, vendor and build directory exclusion |
| `binary-files` | Binary detection and oversized file testing | NUL byte at start/middle/end, UTF-16 LE/BE BOM, PNG/JPEG/ELF magic bytes, large text file (10 KiB) for oversized limit testing |
| `loc-cases` | Line counting edge cases | Empty files, blank lines, line comments, block comments (including nested), unterminated block comments, strings containing comment markers, UTF-8 BOM, CRLF/CR line endings, mixed languages (JS, Python, C) |
| `symlink-cases` | Symlink policy testing | File symlink, directory symlink, broken symlink, escape symlink (outside repo), self-referential loop symlink |
| `secret-files` | Secret-like file name policy testing | `.env`, `.env.*`, `*.pem`, `id_rsa`, `.aws/credentials`, `.npmrc`, `docker-compose.yml`, `.env.example` (skipped by default policy) |
| `git-metadata` | Git metadata and history testing | Multiple commits, tags (`v1.0.0`, `v2.0.0`, `v3.0.0`), feature branch, worktree-ready structure |

Rules:

- Fixture repositories are read-only inputs; tests must not modify them.
- Tests that need a mutable repository must copy the fixture to a temporary directory.
- The generator script `test/fixtures/generate.js` is the source of truth; committed fixtures must match its output.
- Fixtures are small enough to review in full and stable across platforms.

## 13. Documentation and decision records

- `AGENTS.md` is the binding constitution for engineering and visual rules.
- `ROADMAP.md` is the sequenced execution plan and the home of the zero-cost extension program.
- `docs/ARCHITECTURE.md` is this conceptual document. Update it in the same commit as any behavior or contract change.
- `docs/DECISIONS.md` records architecture decisions with context, alternatives, and consequences.
- `src/**/README.md` records module-local responsibilities and constraints.
- `docs/case-studies/` (E5) records reproducible public-repository studies.

When a decision changes, add an ADR rather than rewriting history. When behavior changes, update the affected data model, algorithm, invariant, and failure-mode row here.

## 14. Glossary

| Term | Meaning |
| --- | --- |
| Analysis result | The versioned deterministic payload produced by the core engine. |
| Blast radius | Files that depend on a target, directly or transitively. |
| Bus factor | Number of contributors needed to cover a configured share of changes. |
| Churn | Insertions plus deletions for a path over a time window. |
| Coupling | Two files that change together more often than chance would suggest. |
| Diagnostic | A structured, non-fatal problem report with location and reason. |
| Hotspot | A path with high churn and/or bug-fix concentration. |
| SCC | Strongly connected component of the dependency graph. |
| Snapshot | A deterministic view of the repository at a point in time. |
| Time travel | Replaying analysis at a historical commit or release tag. |