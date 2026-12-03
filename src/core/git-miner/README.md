# Git Miner

History mining for hotspot and contributor analysis.

Responsibilities:

- Read commit metadata and changed files without mutating the repository.
- Compute churn over configurable time windows.
- Score bug-fix keywords with a documented, configurable rule set.
- Build temporal coupling pairs with support and confidence.
- Compute contributor bus factor per file, directory, and module.

Fixtures must use fixed authors, timestamps, and commit messages so results are reproducible.