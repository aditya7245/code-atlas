# Scanner

Repository discovery and static profiling.

Implemented:

- Detect the repository root and validate Git metadata directly from `.git`.
- Walk files with deterministic ordering, a documented gitignore subset, and explicit symlink policy.
- Classify languages and detect binary, oversized, secret-like, and unsupported entries.
- Produce metadata-only `FileRecord`s plus counters, skipped records, and diagnostics.
- Build a deterministic file tree with normalized POSIX paths, path-derived language/extension classification, sorted children, and recursive directory aggregates for file counts, sizes, languages, extensions, and line totals.

Not implemented yet:

- Total/source/blank/comment line counts and the complexity proxy.

All path handling must be normalized and safe against symlink escapes. The file tree is a pure projection of discovery output; it never reads file contents or invents profiling values.