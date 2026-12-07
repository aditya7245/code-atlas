/**
 * Dependency graph construction and analysis.
 *
 * Public surface:
 *   - buildGraph: construct graph from files, imports, symbols
 *   - computeBlastRadius: reverse reachability analysis
 *   - computeModuleRollups: directory-level aggregation
 *   - NODE_KIND, EDGE_KIND, RESOLUTION_STRATEGY: constants
 *   - resolveImport, resolveImports: module resolution
 */

export { buildGraph, computeBlastRadius, computeModuleRollups, NODE_KIND, EDGE_KIND } from "./graph.js";
export { resolveImport, resolveImports, buildFileIndex, RESOLUTION_STRATEGY } from "./resolver.js";