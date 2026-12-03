# Graph

Dependency graph construction and analysis.

Responsibilities:

- Build file and symbol nodes with directed dependency edges.
- Resolve module specifiers deterministically and report unresolved edges.
- Detect circular dependencies with strongly connected components.
- Compute blast radius through reverse reachability.
- Provide fan-in, fan-out, degree, and module rollups.
- Emit layout-ready data with stable ordering and seeded randomness only.

Graph functions are pure where practical and must be tested before UI integration.