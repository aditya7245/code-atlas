# Metrics

Deterministic metrics aggregation and stable ordering.

Implemented:

- `aggregateMetrics(options)` combines scanner, LOC profiler, and complexity
  profiler output into a `MetricsReport` (schema version `1.0.0`).
- Every metric carries `id`, `label`, `value`, `unit`, `source`, and
  `explanation`; a `null` value means unavailable and is never coerced to `0`.
- Derived values are rounded to a fixed precision; every formula in use is
  recorded in `formulaVersions`.
- Output collections are deterministically ordered: sections follow a fixed
  canonical order, metrics sort by `compareMetrics` (id, label, source,
  value), and ranks use competition ranking within each section.
- Missing input sections emit an explicit unavailable metric with a `null`
  value instead of a fabricated zero; division by zero yields `null` plus a
  `METRICS_DIVISION_BY_ZERO` diagnostic.
- `formatMetricTable(report)` renders a compact fixed-width CLI table with
  right-aligned numeric values and no ANSI escapes.

Not implemented yet:

- Parser, graph, and history sections (reserved for Phases 2 and 3; the
  aggregation skeleton accepts them as empty placeholders).

Rules:

- This module is pure: no I/O, no wall clock, no mutation of inputs, no
  network. It sits in `src/core` and must not import from `src/cli`,
  `src/web`, or `src/extensions`.
- Every emitted metric must validate against the metric contract; invalid
  entries are reported as diagnostics and dropped.
