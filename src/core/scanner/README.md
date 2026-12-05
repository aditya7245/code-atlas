# Scanner

Repository discovery and static profiling.

Implemented:

- Detect the repository root and validate Git metadata directly from `.git`.
- Walk files with deterministic ordering, a documented gitignore subset, and explicit symlink policy.
- Classify languages and detect binary, oversized, secret-like, and unsupported entries.
- Produce metadata-only `FileRecord`s plus counters, skipped records, and diagnostics.

Not implemented yet:

- Total/source/blank/comment line counts and directory rollups.
- The documented complexity proxy.

All path handling must be normalized and safe against symlink escapes.