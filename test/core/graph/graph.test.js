/**
 * Tests for the dependency graph construction and analysis.
 */

import { describe, it, beforeEach } from "node:test";
import assert from "node:assert/strict";
import {
  buildGraph,
  computeBlastRadius,
  computeModuleRollups,
  NODE_KIND,
  EDGE_KIND,
} from "../../../src/core/graph/index.js";

function createFileRecord(path, language = "javascript") {
  return {
    path,
    language,
    sizeBytes: 100,
    lines: { total: 10, source: 8, blank: 1, comment: 1 },
    complexity: { score: 1.5, branchCount: 1, maxNestingDepth: 1, formulaVersion: "1.0.0" },
    contentHash: "hash",
    isBinary: false,
    isOversized: false,
  };
}

function createSymbolRecord(file, name, kind, startLine, exported = true) {
  return {
    id: `${file}:${kind}:${name}:${startLine}`,
    file,
    name,
    kind,
    startLine,
    endLine: startLine,
    exported,
    language: "javascript",
  };
}

function createImportEdge(from, specifier, to, kind = "static", line = 1, resolved = true, external = false) {
  return {
    id: `${from}:import:${specifier}:${line}`,
    from,
    to,
    specifier,
    kind,
    line,
    resolved,
    external,
    resolution: { strategy: "relative", candidates: [to].filter(Boolean) },
  };
}

describe("buildGraph", () => {
  it("builds a graph with file nodes and import edges", () => {
    const files = [
      createFileRecord("src/a.js"),
      createFileRecord("src/b.js"),
    ];
    const symbols = [
      createSymbolRecord("src/a.js", "foo", "function", 1),
      createSymbolRecord("src/b.js", "bar", "function", 1),
    ];
    const imports = [
      createImportEdge("src/a.js", "./b", "src/b.js"),
    ];

    const graph = buildGraph(files, imports, symbols);

    assert.equal(graph.nodes.length, 4); // 2 file + 2 symbol
    assert.equal(graph.edges.length, 1);
    assert.ok(graph.adjacency.outgoing["src/a.js"].includes(graph.edges[0].id));
    assert.ok(graph.adjacency.incoming["src/b.js"].includes(graph.edges[0].id));
  });

  it("creates external nodes for external imports", () => {
    const files = [createFileRecord("src/a.js")];
    const symbols = [createSymbolRecord("src/a.js", "foo", "function", 1)];
    const imports = [
      createImportEdge("src/a.js", "lodash", null, "static", 1, false, true),
    ];

    const graph = buildGraph(files, imports, symbols);

    const externalNodes = graph.nodes.filter(n => n.kind === NODE_KIND.EXTERNAL);
    assert.equal(externalNodes.length, 1);
    assert.equal(externalNodes[0].specifier, "lodash");
    assert.ok(graph.edges.some(e => e.external));
  });

  it("creates unresolved nodes for unresolved imports", () => {
    const files = [createFileRecord("src/a.js")];
    const symbols = [createSymbolRecord("src/a.js", "foo", "function", 1)];
    const imports = [
      createImportEdge("src/a.js", "./missing", null, "static", 1, false, false),
    ];

    const graph = buildGraph(files, imports, symbols);

    const unresolvedNodes = graph.nodes.filter(n => n.kind === NODE_KIND.EXTERNAL && n.unresolved);
    assert.equal(unresolvedNodes.length, 1);
    assert.equal(unresolvedNodes[0].specifier, "./missing");
  });

  it("includes symbol nodes", () => {
    const files = [createFileRecord("src/a.js")];
    const symbols = [
      createSymbolRecord("src/a.js", "foo", "function", 1),
      createSymbolRecord("src/a.js", "Bar", "class", 5),
    ];
    const imports = [];

    const graph = buildGraph(files, imports, symbols);

    const symbolNodes = graph.nodes.filter(n => n.kind === NODE_KIND.SYMBOL);
    assert.equal(symbolNodes.length, 2);
  });

  it("sorts adjacency lists", () => {
    const files = [
      createFileRecord("src/a.js"),
      createFileRecord("src/b.js"),
      createFileRecord("src/c.js"),
    ];
    const symbols = [];
    const imports = [
      createImportEdge("src/a.js", "./c", "src/c.js"),
      createImportEdge("src/a.js", "./b", "src/b.js"),
    ];

    const graph = buildGraph(files, imports, symbols);

    const outgoing = graph.adjacency.outgoing["src/a.js"];
    // Should be sorted by edge ID
    assert.equal(outgoing[0], "src/a.js:import:./b:1");
    assert.equal(outgoing[1], "src/a.js:import:./c:1");
  });

  it("handles empty input", () => {
    const graph = buildGraph([], [], []);
    assert.equal(graph.nodes.length, 0);
    assert.equal(graph.edges.length, 0);
    assert.deepEqual(graph.sccs, []);
    assert.deepEqual(graph.cycles, []);
  });
});

describe("computeSCCs (via buildGraph)", () => {
  it("detects no cycles in a DAG", () => {
    const files = [
      createFileRecord("src/a.js"),
      createFileRecord("src/b.js"),
      createFileRecord("src/c.js"),
    ];
    const symbols = [];
    const imports = [
      createImportEdge("src/a.js", "./b", "src/b.js"),
      createImportEdge("src/b.js", "./c", "src/c.js"),
    ];

    const graph = buildGraph(files, imports, symbols);

    assert.equal(graph.cycles.length, 0);
    // Each node is its own SCC
    assert.equal(graph.sccs.length, 3);
  });

  it("detects a simple cycle", () => {
    const files = [
      createFileRecord("src/a.js"),
      createFileRecord("src/b.js"),
    ];
    const symbols = [];
    const imports = [
      createImportEdge("src/a.js", "./b", "src/b.js"),
      createImportEdge("src/b.js", "./a", "src/a.js"),
    ];

    const graph = buildGraph(files, imports, symbols);

    assert.equal(graph.cycles.length, 1);
    assert.equal(graph.cycles[0].length, 2);
    assert.ok(graph.cycles[0].nodes.includes("src/a.js"));
    assert.ok(graph.cycles[0].nodes.includes("src/b.js"));
  });

  it("detects a self-loop", () => {
    const files = [createFileRecord("src/a.js")];
    const symbols = [];
    const imports = [
      createImportEdge("src/a.js", "./a", "src/a.js"),
    ];

    const graph = buildGraph(files, imports, symbols);

    assert.equal(graph.cycles.length, 1);
    assert.equal(graph.cycles[0].kind, "self-loop");
    assert.equal(graph.cycles[0].nodes.length, 1);
    assert.equal(graph.cycles[0].nodes[0], "src/a.js");
  });

  it("detects a three-node cycle", () => {
    const files = [
      createFileRecord("src/a.js"),
      createFileRecord("src/b.js"),
      createFileRecord("src/c.js"),
    ];
    const symbols = [];
    const imports = [
      createImportEdge("src/a.js", "./b", "src/b.js"),
      createImportEdge("src/b.js", "./c", "src/c.js"),
      createImportEdge("src/c.js", "./a", "src/a.js"),
    ];

    const graph = buildGraph(files, imports, symbols);

    assert.equal(graph.cycles.length, 1);
    assert.equal(graph.cycles[0].length, 3);
  });

  it("canonicalizes cycle order (lexicographically smallest first)", () => {
    const files = [
      createFileRecord("src/z.js"),
      createFileRecord("src/a.js"),
      createFileRecord("src/m.js"),
    ];
    const symbols = [];
    const imports = [
      createImportEdge("src/z.js", "./a", "src/a.js"),
      createImportEdge("src/a.js", "./m", "src/m.js"),
      createImportEdge("src/m.js", "./z", "src/z.js"),
    ];

    const graph = buildGraph(files, imports, symbols);

    // Cycle should start with 'src/a.js' (lexicographically smallest)
    assert.equal(graph.cycles[0].nodes[0], "src/a.js");
  });

  it("handles multiple disconnected cycles", () => {
    const files = [
      createFileRecord("src/a.js"),
      createFileRecord("src/b.js"),
      createFileRecord("src/c.js"),
      createFileRecord("src/d.js"),
    ];
    const symbols = [];
    const imports = [
      createImportEdge("src/a.js", "./b", "src/b.js"),
      createImportEdge("src/b.js", "./a", "src/a.js"),
      createImportEdge("src/c.js", "./d", "src/d.js"),
      createImportEdge("src/d.js", "./c", "src/c.js"),
    ];

    const graph = buildGraph(files, imports, symbols);

    assert.equal(graph.cycles.length, 2);
    // Cycles sorted by canonical node sequence
    assert.equal(graph.cycles[0].nodes[0], "src/a.js");
    assert.equal(graph.cycles[1].nodes[0], "src/c.js");
  });
});

describe("computeBlastRadius", () => {
  let graph;

  beforeEach(() => {
    const files = [
      createFileRecord("src/a.js"),
      createFileRecord("src/b.js"),
      createFileRecord("src/c.js"),
      createFileRecord("src/d.js"),
      createFileRecord("src/e.js"),
    ];
    const symbols = [];
    const imports = [
      // a -> b -> c -> d
      createImportEdge("src/a.js", "./b", "src/b.js"),
      createImportEdge("src/b.js", "./c", "src/c.js"),
      createImportEdge("src/c.js", "./d", "src/d.js"),
      // e -> c
      createImportEdge("src/e.js", "./c", "src/c.js"),
    ];

    graph = buildGraph(files, imports, symbols);
  });

  it("computes direct and indirect impact", () => {
    const radius = computeBlastRadius("src/c.js", graph);

    // Direct: b and e import c
    assert.equal(radius.directCount, 2);
    assert.ok(radius.direct.includes("src/b.js"));
    assert.ok(radius.direct.includes("src/e.js"));

    // Indirect: a imports b, so a is indirectly affected
    assert.equal(radius.indirectCount, 1);
    assert.ok(radius.indirect.includes("src/a.js"));

    assert.equal(radius.total, 3);
  });

  it("computes blast radius for leaf node", () => {
    const radius = computeBlastRadius("src/d.js", graph);

    assert.equal(radius.directCount, 1); // c imports d
    assert.ok(radius.direct.includes("src/c.js"));
    assert.equal(radius.indirectCount, 3); // b -> c, e -> c, a -> b -> c
    assert.ok(radius.indirect.includes("src/b.js"));
    assert.ok(radius.indirect.includes("src/e.js"));
    assert.ok(radius.indirect.includes("src/a.js"));
    assert.equal(radius.total, 4);
  });

  it("returns empty for non-existent file", () => {
    const radius = computeBlastRadius("src/missing.js", graph);

    assert.equal(radius.directCount, 0);
    assert.equal(radius.indirectCount, 0);
    assert.equal(radius.total, 0);
  });

  it("handles file with no dependents", () => {
    const radius = computeBlastRadius("src/a.js", graph);

    assert.equal(radius.directCount, 0);
    assert.equal(radius.indirectCount, 0);
    assert.equal(radius.total, 0);
  });

  it("excludes external nodes from blast radius", () => {
    const files = [createFileRecord("src/a.js")];
    const symbols = [];
    const imports = [
      createImportEdge("src/a.js", "lodash", null, "static", 1, false, true),
    ];
    const graphWithExternal = buildGraph(files, imports, symbols);

    const radius = computeBlastRadius("src/a.js", graphWithExternal);

    assert.equal(radius.directCount, 0);
    assert.equal(radius.indirectCount, 0);
  });
});

describe("computeModuleRollups", () => {
  it("aggregates metrics by directory", () => {
    const files = [
      createFileRecord("src/a.js"),
      createFileRecord("src/b.js"),
      createFileRecord("lib/c.js"),
      createFileRecord("lib/d.js"),
    ];
    const symbols = [];
    const imports = [
      createImportEdge("src/a.js", "./b", "src/b.js"),
      createImportEdge("src/a.js", "../lib/c", "lib/c.js"),
      createImportEdge("lib/c.js", "./d", "lib/d.js"),
    ];

    const graph = buildGraph(files, imports, symbols);
    const rollups = computeModuleRollups(graph);

    assert.ok(rollups["src"]);
    assert.ok(rollups["lib"]);
    assert.equal(rollups["src"].fileCount, 2);
    assert.equal(rollups["lib"].fileCount, 2);
    assert.ok(rollups["src"].fanOut > 0); // a imports b and lib/c
    assert.ok(rollups["lib"].fanIn > 0); // lib/c is imported by src/a
  });

  it("handles root-level files", () => {
    const files = [createFileRecord("index.js"), createFileRecord("src/a.js")];
    const symbols = [];
    const imports = [createImportEdge("index.js", "./src/a", "src/a.js")];

    const graph = buildGraph(files, imports, symbols);
    const rollups = computeModuleRollups(graph);

    assert.ok(rollups["(root)"]);
    assert.equal(rollups["(root)"].fileCount, 1);
  });

  it("sorts rollup keys", () => {
    const files = [
      createFileRecord("zebra.js"),
      createFileRecord("alpha.js"),
      createFileRecord("src/a.js"),
    ];
    const symbols = [];
    const imports = [];

    const graph = buildGraph(files, imports, symbols);
    const rollups = computeModuleRollups(graph);

    const keys = Object.keys(rollups);
    assert.deepEqual(keys, [...keys].sort());
  });

  it("counts internal vs external edges correctly", () => {
    const files = [
      createFileRecord("src/a.js"),
      createFileRecord("src/b.js"),
    ];
    const symbols = [];
    const imports = [
      createImportEdge("src/a.js", "./b", "src/b.js"), // internal
      createImportEdge("src/a.js", "lodash", null, "static", 1, false, true), // external
    ];

    const graph = buildGraph(files, imports, symbols);
    const rollups = computeModuleRollups(graph);

    assert.equal(rollups["src"].internalEdges, 1);
    assert.equal(rollups["src"].externalEdges, 1);
  });
});

describe("Graph metrics", () => {
  it("computes fan-in, fan-out, degree for each node", () => {
    const files = [
      createFileRecord("src/a.js"),
      createFileRecord("src/b.js"),
      createFileRecord("src/c.js"),
    ];
    const symbols = [];
    const imports = [
      createImportEdge("src/a.js", "./b", "src/b.js"),
      createImportEdge("src/a.js", "./c", "src/c.js"),
      createImportEdge("src/b.js", "./c", "src/c.js"),
    ];

    const graph = buildGraph(files, imports, symbols);

    assert.equal(graph.metrics["src/a.js"].fanOut, 2);
    assert.equal(graph.metrics["src/a.js"].fanIn, 0);
    assert.equal(graph.metrics["src/a.js"].degree, 2);

    assert.equal(graph.metrics["src/b.js"].fanOut, 1);
    assert.equal(graph.metrics["src/b.js"].fanIn, 1);
    assert.equal(graph.metrics["src/b.js"].degree, 2);

    assert.equal(graph.metrics["src/c.js"].fanOut, 0);
    assert.equal(graph.metrics["src/c.js"].fanIn, 2);
    assert.equal(graph.metrics["src/c.js"].degree, 2);
  });

  it("includes metrics for external nodes", () => {
    const files = [createFileRecord("src/a.js")];
    const symbols = [];
    const imports = [
      createImportEdge("src/a.js", "lodash", null, "static", 1, false, true),
    ];

    const graph = buildGraph(files, imports, symbols);

    const externalNode = graph.nodes.find(n => n.kind === NODE_KIND.EXTERNAL);
    assert.ok(graph.metrics[externalNode.id]);
    assert.equal(graph.metrics[externalNode.id].fanIn, 1);
  });
});

describe("Deterministic ordering", () => {
  it("produces identical graph for same input", () => {
    const files = [
      createFileRecord("src/b.js"),
      createFileRecord("src/a.js"),
    ];
    const symbols = [
      createSymbolRecord("src/b.js", "foo", "function", 1),
      createSymbolRecord("src/a.js", "bar", "function", 1),
    ];
    const imports = [
      createImportEdge("src/b.js", "./a", "src/a.js"),
    ];

    const graph1 = buildGraph(files, imports, symbols);
    const graph2 = buildGraph([...files].reverse(), [...imports].reverse(), [...symbols].reverse());

    assert.deepEqual(graph1, graph2);
  });

  it("sorts nodes deterministically", () => {
    const files = [
      createFileRecord("src/z.js"),
      createFileRecord("src/a.js"),
    ];
    const symbols = [];
    const imports = [];

    const graph = buildGraph(files, imports, symbols);

    const fileNodes = graph.nodes.filter(n => n.kind === NODE_KIND.FILE);
    assert.equal(fileNodes[0].id, "src/a.js");
    assert.equal(fileNodes[1].id, "src/z.js");
  });

  it("sorts edges deterministically", () => {
    const files = [
      createFileRecord("src/a.js"),
      createFileRecord("src/b.js"),
      createFileRecord("src/c.js"),
    ];
    const symbols = [];
    const imports = [
      createImportEdge("src/a.js", "./c", "src/c.js"),
      createImportEdge("src/a.js", "./b", "src/b.js"),
    ];

    const graph = buildGraph(files, imports, symbols);

    assert.equal(graph.edges[0].specifier, "./b");
    assert.equal(graph.edges[1].specifier, "./c");
  });
});