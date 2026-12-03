# Core Tests

Deterministic `node --test` suites for the Core Analysis Engine.

Each module under `src/core` must have tests covering:

- Normal input.
- Boundary and malformed input.
- Deterministic ordering and tie-breaking.
- Documented failure behavior.

Tests run with `npm test` and must pass before UI integration.