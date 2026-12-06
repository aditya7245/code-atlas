# Scanner

Repository discovery and static profiling.

Implemented:

- Detect the repository root and validate Git metadata directly from `.git`.
- Walk files with deterministic ordering, a documented gitignore subset, and explicit symlink policy.
- Classify languages and detect binary, oversized, secret-like, and unsupported entries.
- Produce metadata-only `FileRecord`s plus counters, skipped records, and diagnostics.
- Build a deterministic file tree with normalized POSIX paths, path-derived language/extension classification, sorted children, and recursive directory aggregates for file counts, sizes, languages, extensions, and line totals.
- Profile total, source, blank, and comment lines with a documented per-language lexical comment heuristic, fill `contentHash` with SHA-256 of the raw bytes, and report unreadable, missing, non-regular, binary, oversized, and malformed inputs as diagnostics.

Not implemented yet:

- The documented complexity proxy.

All path handling must be normalized and safe against symlink escapes. The file tree is a pure projection of discovery output; it never reads file contents or invents profiling values. The LOC profiler is the only scanner stage that reads file contents; it never mutates its input, never follows symbolic links, and never emits absolute paths. Per-directory line rollups come from the file tree aggregate.