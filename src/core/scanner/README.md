# Scanner

Repository discovery and static profiling.

Responsibilities:

- Detect the repository root and validate Git metadata.
- Walk files with deterministic ordering and documented ignore rules.
- Classify languages and detect binary or oversized files.
- Compute total/source/blank/comment lines and directory rollups.
- Produce a documented complexity proxy with explicit limitations.

All path handling must be normalized and safe against symlink escapes.