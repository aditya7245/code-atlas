# Metrics

Aggregation, normalization, scoring, and stable ordering.

Responsibilities:

- Combine scanner, parser, graph, and Git-miner outputs.
- Normalize hotspot and complexity scores with documented formulas.
- Sort all outputs with explicit comparators and deterministic tie-breaking.
- Provide the single source of truth for values rendered by the CLI and web UI.

Every exposed metric must include a label, unit, source, and an explanation path.