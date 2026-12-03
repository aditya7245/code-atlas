# Test Fixtures

Deterministic repositories and input files for `node --test`.

Rules:

- Commit fixtures or generate them deterministically in test setup.
- Git fixtures use fixed authors, fixed timestamps, and fixed commit messages.
- No network access, current time, locale, timezone, or unseeded randomness.
- Fixtures must be small enough to review and stable across platforms.
- Every parser, Git-miner rule, and graph algorithm has fixture coverage.