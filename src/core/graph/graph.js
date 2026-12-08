/**
 * Dependency graph construction and analysis.
 *
 * Builds file and symbol nodes with directed dependency edges.
 * Detects circular dependencies with strongly connected components.
 * Computes blast radius through reverse reachability.
 * Provides fan-in, fan-out, degree, and module rollups.
 */

import { buildFileIndex } from "./resolver.js";

/**
 * Node kinds in the dependency graph.
 */
export const NODE_KIND = Object.freeze({
  FILE: "file",
  SYMBOL: "symbol",
  EXTERNAL: "external",
});

/**
 * Edge kinds in the dependency graph.
 */
export const EDGE_KIND = Object.freeze({
  IMPORT: "import",
  REEXPORT: "reexport",
  REQUIRE: "require",
  INCLUDE: "include",
  DYNAMIC: "dynamic",
});

/** Graph schema version for API serialization. */
export const GRAPH_SCHEMA_VERSION = "1.0.0";

/**
 * Build the dependency graph from files and resolved imports.
 *
 * @param {object[]} files - FileRecord[] from discovery/profiling
 * @param {object[]} imports - Resolved ImportEdge[] from resolver
 * @param {object[]} symbols - SymbolRecord[] from parser
 * @returns {object} DependencyGraph with nodes, edges, adjacency, SCCs, cycles, metrics
 */
export function buildGraph(files, imports, symbols) {
  const fileIndex = buildFileIndex(files);
  const nodes = [];
  const nodeIndex = new Map(); // id -> node index
  const edges = [];
  const adjacency = { outgoing: new Map(), incoming: new Map() };

  // Sort inputs for deterministic ordering
  const sortedFiles = [...files].sort((a, b) => a.path.localeCompare(b.path));
  const sortedSymbols = [...symbols].sort((a, b) => a.id.localeCompare(b.id));
  const sortedImports = [...imports].sort((a, b) => {
    if (a.from !== b.from) return a.from.localeCompare(b.from);
    if (a.line !== b.line) return a.line - b.line;
    return a.id.localeCompare(b.id);
  });

  // Create file nodes
  for (const file of sortedFiles) {
    const node = {
      id: file.path,
      kind: NODE_KIND.FILE,
      path: file.path,
      language: file.language,
      sizeBytes: file.sizeBytes,
      lines: file.lines,
      complexity: file.complexity,
    };
    nodeIndex.set(node.id, nodes.length);
    nodes.push(node);
    adjacency.outgoing.set(node.id, []);
    adjacency.incoming.set(node.id, []);
  }

  // Create symbol nodes
  for (const symbol of sortedSymbols) {
    const node = {
      id: symbol.id,
      kind: NODE_KIND.SYMBOL,
      file: symbol.file,
      name: symbol.name,
      symbolKind: symbol.kind,
      startLine: symbol.startLine,
      endLine: symbol.endLine,
      exported: symbol.exported,
      language: symbol.language,
    };
    nodeIndex.set(node.id, nodes.length);
    nodes.push(node);
    adjacency.outgoing.set(node.id, []);
    adjacency.incoming.set(node.id, []);
  }

  // Create external nodes and edges from imports
  const externalNodes = new Map(); // specifier -> node id

  for (const imp of sortedImports) {
    const fromNodeId = imp.from;
    let toNodeId = imp.to;

    // Determine edge kind
    const edgeKind = imp.kind || EDGE_KIND.IMPORT;

    if (imp.external) {
      // External dependency
      const externalId = `external:${imp.specifier}`;
      if (!externalNodes.has(externalId)) {
        const extNode = {
          id: externalId,
          kind: NODE_KIND.EXTERNAL,
          specifier: imp.specifier,
          language: imp.resolution?.strategy === "package" ? "package" : "system",
        };
        externalNodes.set(externalId, extNode);
        nodeIndex.set(externalId, nodes.length);
        nodes.push(extNode);
        adjacency.outgoing.set(externalId, []);
        adjacency.incoming.set(externalId, []);
      }
      toNodeId = externalId;
    } else if (!imp.resolved && imp.specifier) {
      // Unresolved import - create a placeholder external node for tracking
      const unresolvedId = `unresolved:${imp.from}:${imp.specifier}`;
      if (!externalNodes.has(unresolvedId)) {
        const unrNode = {
          id: unresolvedId,
          kind: NODE_KIND.EXTERNAL,
          specifier: imp.specifier,
          language: "unresolved",
          unresolved: true,
        };
        externalNodes.set(unresolvedId, unrNode);
        nodeIndex.set(unresolvedId, nodes.length);
        nodes.push(unrNode);
        adjacency.outgoing.set(unresolvedId, []);
        adjacency.incoming.set(unresolvedId, []);
      }
      toNodeId = unresolvedId;
    }

    // Create edge if both nodes exist
    if (nodeIndex.has(fromNodeId) && nodeIndex.has(toNodeId)) {
      const edge = {
        id: imp.id,
        from: fromNodeId,
        to: toNodeId,
        specifier: imp.specifier,
        kind: edgeKind,
        line: imp.line,
        resolved: imp.resolved,
        external: imp.external,
        resolution: imp.resolution,
      };
      edges.push(edge);

      // Update adjacency
      adjacency.outgoing.get(fromNodeId).push(edge.id);
      adjacency.incoming.get(toNodeId).push(edge.id);
    }
  }

  // Convert adjacency maps to plain objects for serialization
  const outgoing = {};
  const incoming = {};
  for (const [nodeId, edgeIds] of adjacency.outgoing) {
    outgoing[nodeId] = [...edgeIds].sort();
  }
  for (const [nodeId, edgeIds] of adjacency.incoming) {
    incoming[nodeId] = [...edgeIds].sort();
  }

  const graph = {
    nodes,
    edges,
    adjacency: { outgoing, incoming },
  };

  // Compute SCCs and cycles
  const sccs = computeSCCs(graph);
  const cycles = extractCycles(sccs, graph);

  // Compute graph metrics
  const metrics = computeGraphMetrics(graph);

  return Object.freeze({
    ...graph,
    sccs: sccs.map((scc) => [...scc].sort()),
    cycles,
    metrics,
    externalNodes: [...externalNodes.values()].sort((a, b) => a.id.localeCompare(b.id)),
  });
}

/**
 * Compute strongly connected components using iterative Tarjan's algorithm.
 *
 * @param {object} graph - Graph with nodes, edges, adjacency
 * @returns {Set<string>[]} Array of SCCs (each a set of node IDs)
 */
function computeSCCs(graph) {
  const { nodes, adjacency } = graph;
  const index = new Map();
  const lowlink = new Map();
  const onStack = new Set();
  const stack = [];
  const sccs = [];
  let idx = 0;

  // Iterative implementation to avoid stack overflow
  const nodeIds = nodes.map((n) => n.id).sort();

  for (const startNode of nodeIds) {
    if (index.has(startNode)) continue;

    // Stack frame for iterative DFS
    const frameStack = [{ node: startNode, iterator: null, parent: null }];

    while (frameStack.length > 0) {
      const frame = frameStack[frameStack.length - 1];
      const { node } = frame;

      if (!index.has(node)) {
        // First visit
        index.set(node, idx);
        lowlink.set(node, idx);
        idx++;
        stack.push(node);
        onStack.add(node);

        // Initialize iterator
        const outgoing = adjacency.outgoing[node] ?? [];
        frame.iterator = outgoing[Symbol.iterator]();
      }

      const iterator = frame.iterator;
      const next = iterator.next();

      if (!next.done) {
        const edgeId = next.value;
        const edge = graph.edges.find((e) => e.id === edgeId);
        if (!edge) continue;

        const neighbor = edge.to;
        if (!index.has(neighbor)) {
          // Recurse
          frameStack.push({ node: neighbor, iterator: null, parent: node });
        } else if (onStack.has(neighbor)) {
          // Back edge
          lowlink.set(node, Math.min(lowlink.get(node), index.get(neighbor)));
        }
      } else {
        // Done with all neighbors
        if (frame.parent) {
          lowlink.set(frame.parent, Math.min(lowlink.get(frame.parent), lowlink.get(node)));
        }

        // Check if this is a root of an SCC
        if (lowlink.get(node) === index.get(node)) {
          const scc = new Set();
          let w;
          do {
            w = stack.pop();
            onStack.delete(w);
            scc.add(w);
          } while (w !== node);
          if (scc.size > 0) {
            sccs.push(scc);
          }
        }

        frameStack.pop();
      }
    }
  }

  // Sort SCCs by their minimum node ID for deterministic output
  sccs.sort((a, b) => {
    const minA = [...a].sort()[0];
    const minB = [...b].sort()[0];
    return minA.localeCompare(minB);
  });

  return sccs;
}

/**
 * Extract canonical cycles from SCCs.
 *
 * @param {Set<string>[]} sccs - Strongly connected components
 * @param {object} graph - Graph with nodes, edges, adjacency
 * @returns {object[]} Canonical cycles
 */
function extractCycles(sccs, graph) {
  const cycles = [];

  for (const scc of sccs) {
    if (scc.size === 1) {
      // Check for self-loop
      const node = [...scc][0];
      const outgoing = graph.adjacency.outgoing[node] ?? [];
      const hasSelfLoop = outgoing.some((edgeId) => {
        const edge = graph.edges.find((e) => e.id === edgeId);
        return edge && edge.to === node;
      });
      if (hasSelfLoop) {
        cycles.push({
          nodes: [node],
          length: 1,
          kind: "self-loop",
        });
      }
      continue;
    }

    // For multi-node SCCs, find a canonical cycle
    // Use the lexicographically smallest node as start, then follow edges
    const sccNodes = [...scc].sort();
    const startNode = sccNodes[0];

    // Build subgraph for this SCC
    const sccEdges = graph.edges.filter(
      (e) => scc.has(e.from) && scc.has(e.to)
    );

    // Find a cycle using DFS from startNode
    const visited = new Set();
    const path = [];
    const cyclePath = findCycle(startNode, startNode, sccEdges, visited, path, graph);

    if (cyclePath) {
      // cyclePath already has start node at both ends (e.g., [a, b, a])
      // Remove the duplicate end before canonicalizing
      const openPath = cyclePath.slice(0, -1);
      // Canonicalize: rotate to start with lexicographically smallest node
      const minIdx = openPath.reduce((min, n, i) =>
        n.localeCompare(openPath[min]) < 0 ? i : min, 0
      );
      const canonical = [
        ...openPath.slice(minIdx),
        ...openPath.slice(0, minIdx),
        openPath[minIdx],
      ];

      cycles.push({
        nodes: canonical.slice(0, -1), // Remove duplicate end node
        length: canonical.length - 1,
        kind: "cycle",
      });
    }
  }

  // Sort cycles by their canonical node sequence
  cycles.sort((a, b) => {
    const seqA = a.nodes.join("|");
    const seqB = b.nodes.join("|");
    return seqA.localeCompare(seqB);
  });

  return cycles;
}

/**
 * Find a cycle in the SCC using DFS.
 *
 * @returns {string[]|null} Cycle path or null
 */
function findCycle(start, current, edges, visited, path, graph) {
  if (current === start && path.length > 0) {
    return [...path, start];
  }

  if (visited.has(current)) {
    return null;
  }

  visited.add(current);
  path.push(current);

  const outgoing = graph.adjacency.outgoing[current] ?? [];
  for (const edgeId of outgoing) {
    const edge = graph.edges.find((e) => e.id === edgeId);
    if (!edge) continue;
    if (!edges.some((e) => e.id === edgeId)) continue;

    const result = findCycle(start, edge.to, edges, visited, path, graph);
    if (result) return result;
  }

  path.pop();
  visited.delete(current);
  return null;
}

/**
 * Compute graph metrics: fan-in, fan-out, degree.
 *
 * @param {object} graph - Graph with nodes, edges, adjacency
 * @returns {object} Metrics per node
 */
function computeGraphMetrics(graph) {
  const metrics = {};

  for (const node of graph.nodes) {
    const fanIn = (graph.adjacency.incoming[node.id] ?? []).length;
    const fanOut = (graph.adjacency.outgoing[node.id] ?? []).length;

    metrics[node.id] = {
      fanIn,
      fanOut,
      degree: fanIn + fanOut,
    };
  }

  return metrics;
}

/**
 * Compute blast radius for a target file.
 *
 * Blast radius = all files that (transitively) depend on the target.
 * Direct impact = immediate reverse dependencies.
 * Indirect impact = transitive reverse dependencies minus direct.
 *
 * @param {string} targetFile - Repository-relative file path
 * @param {object} graph - DependencyGraph from buildGraph
 * @returns {object} Blast radius analysis
 */
export function computeBlastRadius(targetFile, graph) {
  if (!graph.adjacency.incoming[targetFile]) {
    return {
      target: targetFile,
      direct: [],
      indirect: [],
      total: 0,
      directCount: 0,
      indirectCount: 0,
    };
  }

  // BFS reverse reachability
  const visited = new Set();
  const direct = new Set();
  const queue = [...(graph.adjacency.incoming[targetFile] ?? [])];

  // First level = direct impact
  for (const edgeId of queue) {
    const edge = graph.edges.find((e) => e.id === edgeId);
    if (edge && graph.nodes.some((n) => n.id === edge.from && n.kind === NODE_KIND.FILE)) {
      direct.add(edge.from);
      visited.add(edge.from);
    }
  }

  // Subsequent levels = indirect impact
  const indirect = new Set();
  // Start with incoming edges of direct dependents
  const nextQueue = [];
  for (const dep of direct) {
    const incoming = graph.adjacency.incoming[dep] ?? [];
    nextQueue.push(...incoming);
  }

  while (nextQueue.length > 0) {
    const edgeId = nextQueue.shift();
    const edge = graph.edges.find((e) => e.id === edgeId);
    if (!edge) continue;

    const fromNode = graph.nodes.find((n) => n.id === edge.from);
    if (!fromNode || fromNode.kind !== NODE_KIND.FILE) continue;

    if (!visited.has(edge.from)) {
      visited.add(edge.from);
      if (!direct.has(edge.from)) {
        indirect.add(edge.from);
      }
      // Add incoming edges of this node
      const incoming = graph.adjacency.incoming[edge.from] ?? [];
      nextQueue.push(...incoming);
    }
  }

  const directArray = [...direct].sort();
  const indirectArray = [...indirect].sort();

  return {
    target: targetFile,
    direct: directArray,
    indirect: indirectArray,
    total: directArray.length + indirectArray.length,
    directCount: directArray.length,
    indirectCount: indirectArray.length,
  };
}

/**
 * Compute module-level rollups by directory.
 *
 * @param {object} graph - DependencyGraph from buildGraph
 * @returns {object} Module rollups keyed by directory path
 */
export function computeModuleRollups(graph) {
  const rollups = new Map();

  // Group file nodes by directory
  for (const node of graph.nodes) {
    if (node.kind !== NODE_KIND.FILE) continue;

    const dir = node.path.includes("/")
      ? node.path.substring(0, node.path.lastIndexOf("/"))
      : "(root)";

    if (!rollups.has(dir)) {
      rollups.set(dir, {
        path: dir,
        files: [],
        fanIn: 0,
        fanOut: 0,
        degree: 0,
        internalEdges: 0,
        externalEdges: 0,
      });
    }

    const rollup = rollups.get(dir);
    rollup.files.push(node.path);

    const metrics = graph.metrics[node.id] ?? { fanIn: 0, fanOut: 0, degree: 0 };
    rollup.fanIn += metrics.fanIn;
    rollup.fanOut += metrics.fanOut;
    rollup.degree += metrics.degree;

    // Count internal vs external edges
    const outgoing = graph.adjacency.outgoing[node.id] ?? [];
    for (const edgeId of outgoing) {
      const edge = graph.edges.find((e) => e.id === edgeId);
      if (!edge) continue;
      const toNode = graph.nodes.find((n) => n.id === edge.to);
      if (!toNode) continue;

      if (toNode.kind === NODE_KIND.EXTERNAL) {
        rollup.externalEdges++;
      } else {
        const toDir = toNode.path.includes("/")
          ? toNode.path.substring(0, toNode.path.lastIndexOf("/"))
          : "(root)";
        if (toDir === dir) {
          rollup.internalEdges++;
        } else {
          rollup.externalEdges++;
        }
      }
    }
  }

  // Convert to sorted array
  const result = {};
  for (const [path, rollup] of [...rollups.entries()].sort((a, b) =>
    a[0].localeCompare(b[0])
  )) {
    result[path] = {
      ...rollup,
      files: rollup.files.sort(),
      fileCount: rollup.files.length,
    };
  }

  return result;
}