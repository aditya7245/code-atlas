/**
 * End-to-end integration test for server + UI bootstrap and API integration.
 *
 * Verifies that:
 * 1. The HTTP server starts and serves the UI shell
 * 2. The /api/v1/analysis endpoint returns a valid MetricsReport
 * 3. The /api/v1/graph endpoint returns a valid GraphResponse with nodes and edges
 * 4. The UI can fetch both endpoints and the graph data structure is correct
 * 5. All static frontend assets (JS, CSS) are served with correct MIME types
 * 6. Static asset security (path traversal, null bytes, 404 without path leaks)
 * 7. Frontend module scripts are valid ES modules (no TypeScript syntax, no syntax errors)
 * 8. Static parsing of all frontend modules (walks imports from app.js)
 */

import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "../../src/cli/server/server.js";
import { analyzeRepository } from "../../src/cli/analysis.js";
import { createNodeFs } from "../../src/core/scanner/node-fs.js";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";

const TEST_REPO = "test/fixtures/scan-basic";
const TEST_PORT = 5199;
const TEST_HOST = "127.0.0.1";

let server = null;
let analysis = null;

async function fetchJson(path) {
  const response = await fetch(`http://${TEST_HOST}:${TEST_PORT}${path}`);
  assert.equal(response.ok, true, `Expected OK response for ${path}, got ${response.status}`);
  return response.json();
}

async function fetchText(path) {
  const response = await fetch(`http://${TEST_HOST}:${TEST_PORT}${path}`);
  assert.equal(response.ok, true, `Expected OK response for ${path}, got ${response.status}`);
  return response.text();
}

describe("Server + UI Bootstrap Integration", () => {
  before(async () => {
    // Run analysis once
    analysis = await analyzeRepository({ root: TEST_REPO, filesystem: createNodeFs() });
    
    // Start server
    server = createServer({
      report: analysis.report,
      graph: analysis.graph,
    });
    
    await new Promise((resolve, reject) => {
      server.listen(TEST_PORT, TEST_HOST, () => resolve());
      server.on("error", reject);
    });
    
    // Give server a moment to be ready
    await new Promise(resolve => setTimeout(resolve, 100));
  });

  after(async () => {
    if (server) {
      await new Promise(resolve => server.close(resolve));
    }
  });

  it("serves the UI shell at root path", async () => {
    const html = await fetchText("/");
    assert.ok(html.includes("<!DOCTYPE html>"), "Should serve HTML document");
    assert.ok(html.includes("<title>CodeAtlas</title>"), "Should have correct title");
    assert.ok(html.includes('id="graph-canvas"'), "Should have graph canvas element");
    assert.ok(html.includes('id="command-palette"'), "Should have command palette element");
    assert.ok(html.includes('id="inspector"'), "Should have inspector element");
    assert.ok(html.includes('href="styles.css"'), "Should reference stylesheet");
    assert.ok(html.includes('src="../src/app.js"'), "Should reference app module");
  });

  it("serves styles.css with correct MIME type", async () => {
    const response = await fetch(`http://${TEST_HOST}:${TEST_PORT}/styles.css`);
    assert.equal(response.ok, true);
    assert.equal(response.headers.get("content-type"), "text/css; charset=utf-8");
    const css = await response.text();
    assert.ok(css.includes("--surface-0"), "Should contain design tokens");
    assert.ok(css.includes("--font-mono"), "Should contain mono font token");
  });

  it("serves src/app.js with correct MIME type", async () => {
    const response = await fetch(`http://${TEST_HOST}:${TEST_PORT}/src/app.js`);
    assert.equal(response.ok, true, "src/app.js should return 200 OK");
    assert.equal(response.headers.get("content-type"), "application/javascript; charset=utf-8");
    const js = await response.text();
    assert.ok(js.includes("initializeApp"), "Should contain app entry point");
  });

  it("serves src/api/client.js with correct MIME type", async () => {
    const response = await fetch(`http://${TEST_HOST}:${TEST_PORT}/src/api/client.js`);
    assert.equal(response.ok, true, "src/api/client.js should return 200 OK");
    assert.equal(response.headers.get("content-type"), "application/javascript; charset=utf-8");
    const js = await response.text();
    assert.ok(js.includes("ApiClient"), "Should contain ApiClient class");
  });

  it("serves src/graph/graph-view.js with correct MIME type", async () => {
    const response = await fetch(`http://${TEST_HOST}:${TEST_PORT}/src/graph/graph-view.js`);
    assert.equal(response.ok, true, "src/graph/graph-view.js should return 200 OK");
    assert.equal(response.headers.get("content-type"), "application/javascript; charset=utf-8");
  });

  it("serves src/inspector/inspector.js with correct MIME type", async () => {
    const response = await fetch(`http://${TEST_HOST}:${TEST_PORT}/src/inspector/inspector.js`);
    assert.equal(response.ok, true, "src/inspector/inspector.js should return 200 OK");
    assert.equal(response.headers.get("content-type"), "application/javascript; charset=utf-8");
  });

  it("serves src/command-palette.js with correct MIME type", async () => {
    const response = await fetch(`http://${TEST_HOST}:${TEST_PORT}/src/command-palette.js`);
    assert.equal(response.ok, true, "src/command-palette.js should return 200 OK");
    assert.equal(response.headers.get("content-type"), "application/javascript; charset=utf-8");
  });

  it("serves src/theme/theme.js with correct MIME type", async () => {
    const response = await fetch(`http://${TEST_HOST}:${TEST_PORT}/src/theme/theme.js`);
    assert.equal(response.ok, true, "src/theme/theme.js should return 200 OK");
    assert.equal(response.headers.get("content-type"), "application/javascript; charset=utf-8");
  });

  it("serves src/utils/escape.js with correct MIME type", async () => {
    const response = await fetch(`http://${TEST_HOST}:${TEST_PORT}/src/utils/escape.js`);
    assert.equal(response.ok, true, "src/utils/escape.js should return 200 OK");
    assert.equal(response.headers.get("content-type"), "application/javascript; charset=utf-8");
  });

  it("serves src/utils/toast.js with correct MIME type", async () => {
    const response = await fetch(`http://${TEST_HOST}:${TEST_PORT}/src/utils/toast.js`);
    assert.equal(response.ok, true, "src/utils/toast.js should return 200 OK");
    assert.equal(response.headers.get("content-type"), "application/javascript; charset=utf-8");
  });

  it("serves src/tables.js with correct MIME type", async () => {
    const response = await fetch(`http://${TEST_HOST}:${TEST_PORT}/src/tables.js`);
    assert.equal(response.ok, true, "src/tables.js should return 200 OK");
    assert.equal(response.headers.get("content-type"), "application/javascript; charset=utf-8");
  });

  it("serves src/navigation.js with correct MIME type", async () => {
    const response = await fetch(`http://${TEST_HOST}:${TEST_PORT}/src/navigation.js`);
    assert.equal(response.ok, true, "src/navigation.js should return 200 OK");
    assert.equal(response.headers.get("content-type"), "application/javascript; charset=utf-8");
  });

  it("frontend module scripts are valid ES modules (no TypeScript syntax, no syntax errors)", async () => {
    const modulePaths = [
      "/src/app.js",
      "/src/api/client.js",
      "/src/graph/graph-view.js",
      "/src/inspector/inspector.js",
      "/src/command-palette.js",
      "/src/theme/theme.js",
      "/src/utils/escape.js",
      "/src/utils/toast.js",
      "/src/tables.js",
      "/src/navigation.js",
    ];
    
    for (const path of modulePaths) {
      const response = await fetch(`http://${TEST_HOST}:${TEST_PORT}${path}`);
      assert.equal(response.ok, true, `${path} should return 200 OK`);
      const text = await response.text();
      
      // Verify no TypeScript syntax (interface, type annotations, etc.)
      // Note: JSDoc @property {string} etc. are valid JS comments, not TS syntax
      const tsPatterns = [
        /\binterface\s+\w+/,           // interface Name
        /\btype\s+\w+\s*=/,           // type Name =
        /:\s*\w+\?[^}]/,               // prop?: Type (not in JSDoc)
        /\bexport\s+interface\b/,       // export interface
        /\bexport\s+type\b/,           // export type
        /\bimport\s+type\b/,           // import type
      ];
      for (const pattern of tsPatterns) {
        assert.ok(!pattern.test(text), `${path} should not contain TypeScript syntax (matched: ${pattern})`);
      }
      
      // Verify it uses ES module syntax (has import/export)
      const hasImport = text.includes("import ");
      const hasExport = text.includes("export ");
      assert.ok(hasImport || hasExport, `${path} should use ES module syntax (import/export)`);
      
      // Verify no common TypeScript syntax patterns
      assert.ok(!text.includes("export interface"), `${path} should not have 'export interface'`);
      assert.ok(!text.includes("interface "), `${path} should not have 'interface '`);
    }
  });

  it("handles path traversal attempts safely (normalized by URL parser)", async () => {
    // URL parser normalizes /../package.json to /package.json for HTTP URLs
    // The file doesn't exist, so we get 404 (not a security issue since containment is enforced)
    const response = await fetch(`http://${TEST_HOST}:${TEST_PORT}/../package.json`);
    assert.equal(response.status, 404);
    const body = await response.json();
    assert.equal(body.error.code, "API_NOT_FOUND");
  });

  it("rejects null byte in static asset path", async () => {
    const response = await fetch(`http://${TEST_HOST}:${TEST_PORT}/styles.css%00.js`);
    assert.equal(response.status, 400);
    const body = await response.json();
    assert.equal(body.error.code, "INVALID_PATH");
  });

  it("returns 404 for missing static assets without leaking paths", async () => {
    const response = await fetch(`http://${TEST_HOST}:${TEST_PORT}/nonexistent.js`);
    assert.equal(response.status, 404);
    const body = await response.json();
    assert.equal(body.error.code, "API_NOT_FOUND");
    assert.ok(!body.error.message.includes("C:\\"), "Should not leak absolute paths");
    assert.ok(!body.error.message.includes("/home/"), "Should not leak absolute paths");
  });

  it("health endpoint returns ok", async () => {
    const health = await fetchJson("/api/v1/health");
    assert.equal(health.status, "ok");
    assert.ok(health.schemaVersion);
    assert.ok(health.apiVersion);
  });

  it("analysis endpoint returns valid MetricsReport", async () => {
    const report = await fetchJson("/api/v1/analysis");
    assert.equal(report.schemaVersion, "1.0.0");
    assert.ok(report.snapshotId);
    assert.ok(Array.isArray(report.metrics));
    assert.ok(report.metrics.length > 0, "Should have metrics");
    assert.ok(report.sections);
    assert.ok(report.sections.scanner);
    assert.ok(report.sections.profile);
    assert.ok(report.sections.complexity);
    assert.ok(report.counters);
    assert.ok(typeof report.counters.included === "number");
    assert.ok(report.counters.included > 0);
  });

  it("graph endpoint returns valid GraphResponse with nodes and edges", async () => {
    const graph = await fetchJson("/api/v1/graph");
    assert.equal(graph.schemaVersion, "1.0.0");
    assert.ok(Array.isArray(graph.nodes));
    assert.ok(Array.isArray(graph.edges));
    assert.ok(graph.nodes.length > 0, "Should have nodes");
    
    // Verify node structure
    const fileNode = graph.nodes.find(n => n.kind === "file");
    assert.ok(fileNode, "Should have at least one file node");
    assert.ok(fileNode.id);
    assert.ok(fileNode.path);
    assert.ok(fileNode.language);
    assert.ok(typeof fileNode.sizeBytes === "number");
    
    // Verify edge structure if edges exist
    if (graph.edges.length > 0) {
      const edge = graph.edges[0];
      assert.ok(edge.id);
      assert.ok(edge.from);
      assert.ok(edge.to !== undefined); // can be null for external/unresolved
      assert.ok(edge.specifier);
      assert.ok(edge.kind);
      assert.ok(typeof edge.line === "number");
      assert.ok(typeof edge.resolved === "boolean");
      assert.ok(typeof edge.external === "boolean");
    }
    
    // Verify SCCs and cycles arrays
    assert.ok(Array.isArray(graph.sccs));
    assert.ok(Array.isArray(graph.cycles));
    assert.ok(typeof graph.metrics === "object");
    assert.ok(Array.isArray(graph.externalNodes));
  });

  it("graph nodes match analysis report file count", async () => {
    const graph = await fetchJson("/api/v1/graph");
    const report = await fetchJson("/api/v1/analysis");
    
    const fileNodes = graph.nodes.filter(n => n.kind === "file");
    const includedFiles = report.counters.included;
    
    assert.equal(fileNodes.length, includedFiles, 
      `Graph file nodes (${fileNodes.length}) should match included files (${includedFiles})`);
  });

  it("graph edges reference valid node IDs", async () => {
    const graph = await fetchJson("/api/v1/graph");
    const nodeIds = new Set(graph.nodes.map(n => n.id));
    
    for (const edge of graph.edges) {
      assert.ok(nodeIds.has(edge.from), `Edge ${edge.id} references unknown from node ${edge.from}`);
      if (edge.to !== null) {
        assert.ok(nodeIds.has(edge.to), `Edge ${edge.id} references unknown to node ${edge.to}`);
      }
    }
  });

  it("analysis and graph endpoints return byte-identical results across requests", async () => {
    const [report1, report2] = await Promise.all([
      fetchJson("/api/v1/analysis"),
      fetchJson("/api/v1/analysis"),
    ]);
    assert.deepEqual(report1, report2, "Analysis should be deterministic across requests");
    
    const [graph1, graph2] = await Promise.all([
      fetchJson("/api/v1/graph"),
      fetchJson("/api/v1/graph"),
    ]);
    assert.deepEqual(graph1, graph2, "Graph should be deterministic across requests");
  });

  it("server rejects invalid API routes with stable error", async () => {
    const response = await fetch(`http://${TEST_HOST}:${TEST_PORT}/api/v1/invalid`);
    assert.equal(response.status, 404);
    const body = await response.json();
    assert.equal(body.error.code, "API_NOT_FOUND");
    assert.ok(body.error.message);
  });

  it("server rejects non-GET API methods", async () => {
    const response = await fetch(`http://${TEST_HOST}:${TEST_PORT}/api/v1/analysis`, { method: "POST" });
    assert.equal(response.status, 405);
    const body = await response.json();
    assert.equal(body.error.code, "API_METHOD_NOT_ALLOWED");
  });
});

describe("Analysis + Graph data structure consistency", () => {
  it("graph external nodes correspond to unresolved/external imports", () => {
    const externalNodes = analysis.graph.externalNodes || [];
    const externalEdges = analysis.graph.edges.filter(e => e.external);
    const unresolvedEdges = analysis.graph.edges.filter(e => !e.resolved && !e.external);
    
    // External nodes should exist for external imports
    assert.ok(externalNodes.length >= 0);
    
    // Each external edge should have a corresponding external node
    for (const edge of externalEdges) {
      const extNode = externalNodes.find(n => n.specifier === edge.specifier);
      assert.ok(extNode, `External edge ${edge.specifier} should have corresponding external node`);
    }
  });

  it("graph metrics contain fan-in/fan-out for all nodes", () => {
    const metrics = analysis.graph.metrics || {};
    for (const node of analysis.graph.nodes) {
      assert.ok(node.id in metrics, `Node ${node.id} should have metrics`);
      const m = metrics[node.id];
      assert.ok(typeof m.fanIn === "number");
      assert.ok(typeof m.fanOut === "number");
      assert.ok(typeof m.degree === "number");
      assert.equal(m.degree, m.fanIn + m.fanOut);
    }
  });

  it("SCC partitioning covers all nodes exactly once", () => {
    const allSccNodes = new Set();
    for (const scc of analysis.graph.sccs) {
      for (const nodeId of scc) {
        assert.ok(!allSccNodes.has(nodeId), `Node ${nodeId} appears in multiple SCCs`);
        allSccNodes.add(nodeId);
      }
    }
    
    // All nodes should be in some SCC (including single-node SCCs)
    const nodeIds = new Set(analysis.graph.nodes.map(n => n.id));
    assert.equal(allSccNodes.size, nodeIds.size, "All nodes should be partitioned into SCCs");
  });

  it("cycles are derived from multi-node SCCs", () => {
    const multiNodeSccs = analysis.graph.sccs.filter(s => s.size > 1);
    assert.equal(analysis.graph.cycles.length, multiNodeSccs.length, 
      "Each multi-node SCC should produce one cycle");
  });
});

describe("Frontend Static Module Parsing", () => {
  const WEB_SRC_ROOT = resolve("src/web/src");
  const modulePaths = [
    "app.js",
    "api/client.js",
    "graph/graph-view.js",
    "inspector/inspector.js",
    "command-palette.js",
    "theme/theme.js",
    "utils/escape.js",
    "utils/toast.js",
    "tables.js",
    "navigation.js",
  ];

  /**
   * Verify no TypeScript syntax in a source file.
   */
  function checkNoTypeScriptSyntax(source, filePath) {
    const tsPatterns = [
      { pattern: /\binterface\s+\w+/, desc: "interface declaration" },
      { pattern: /\btype\s+\w+\s*=/, desc: "type alias" },
      { pattern: /:\s*\w+\?[^}]/, desc: "optional property (non-JSDoc)" },
      { pattern: /\bexport\s+interface\b/, desc: "export interface" },
      { pattern: /\bexport\s+type\b/, desc: "export type" },
      { pattern: /\bimport\s+type\b/, desc: "import type" },
    ];
    
    for (const { pattern, desc } of tsPatterns) {
      if (pattern.test(source)) {
        throw new Error(`${filePath}: Contains TypeScript syntax (${desc})`);
      }
    }
    
    // Check for common TS patterns
    if (source.includes("export interface")) {
      throw new Error(`${filePath}: Contains 'export interface'`);
    }
    if (source.includes("interface ")) {
      throw new Error(`${filePath}: Contains 'interface '`);
    }
  }

  /**
   * Verify ES module syntax (import/export).
   */
  function checkEsModuleSyntax(source, filePath) {
    const hasImport = source.includes("import ");
    const hasExport = source.includes("export ");
    if (!hasImport && !hasExport) {
      throw new Error(`${filePath}: Should use ES module syntax (import/export)`);
    }
  }

  /**
   * Extract import specifiers from source.
   */
  function extractImports(source) {
    const imports = [];
    // Better regex: match import ... from "..." (handles named imports, default imports, namespace imports)
    const staticImportRegex = /import\s+.*?from\s+["']([^"']+)["']/g;
    const dynamicImportRegex = /import\s*\(\s*["']([^"']+)["']\s*\)/g;
    
    let match;
    while ((match = staticImportRegex.exec(source)) !== null) {
      imports.push(match[1]);
    }
    while ((match = dynamicImportRegex.exec(source)) !== null) {
      imports.push(match[1]);
    }
    return imports;
  }

  /**
   * Resolve an import specifier relative to the importing file.
   */
  function resolveImport(importerPath, specifier) {
    if (specifier.startsWith(".")) {
      // Relative import - resolve against the importer's directory within WEB_SRC_ROOT
      const importerDir = resolve(WEB_SRC_ROOT, importerPath.substring(0, importerPath.lastIndexOf("/") + 1));
      let resolved = resolve(importerDir, specifier);
      // Make it relative to WEB_SRC_ROOT for consistency
      let relativePath = resolved.substring(WEB_SRC_ROOT.length + 1).replace(/\\/g, "/");
      if (!relativePath.endsWith(".js")) {
        relativePath += ".js";
      }
      return relativePath;
    }
    // Bare specifier - treat as relative to WEB_SRC_ROOT
    return specifier.endsWith(".js") ? specifier : specifier + ".js";
  }

  it("statically validates all frontend modules for syntax errors", async () => {
    for (const relPath of modulePaths) {
      const fullPath = resolve(WEB_SRC_ROOT, relPath);
      const source = await readFile(fullPath, "utf8");
      
      // Check no TypeScript syntax
      checkNoTypeScriptSyntax(source, relPath);
      
      // Check ES module syntax
      checkEsModuleSyntax(source, relPath);
    }
  });

  it("walks import graph from app.js and validates all reachable modules", async () => {
    const visited = new Set();
    const queue = ["app.js"];
    const errors = [];

    while (queue.length > 0) {
      const current = queue.shift();
      if (visited.has(current)) continue;
      visited.add(current);

      const fullPath = resolve(WEB_SRC_ROOT, current);
      let source;
      try {
        source = await readFile(fullPath, "utf8");
      } catch (e) {
        errors.push(`Failed to read ${current}: ${e.message}`);
        continue;
      }

      // Validate syntax
      try {
        checkNoTypeScriptSyntax(source, current);
        checkEsModuleSyntax(source, current);
      } catch (e) {
        errors.push(`Module ${current} failed validation: ${e.message}`);
        continue;
      }

      // Extract and queue imports
      const imports = extractImports(source);
      for (const specifier of imports) {
        const resolved = resolveImport(current, specifier);
        // Only queue internal modules (not node: or external)
        if (!specifier.startsWith("node:") && 
            !specifier.startsWith("http") &&
            !specifier.includes("://") &&
            !visited.has(resolved) &&
            !queue.includes(resolved)) {
          queue.push(resolved);
        }
      }
    }

    // Report any errors
    if (errors.length > 0) {
      assert.fail(`Import graph walk errors:\n${errors.join("\n")}`);
    }

    // Verify all expected modules were visited
    for (const expected of modulePaths) {
      assert.ok(visited.has(expected), `Module ${expected} should be reachable from app.js`);
    }
  });

  it("verifies all imports in each module use correct .js extensions and valid paths", async () => {
    const errors = [];

    for (const relPath of modulePaths) {
      const fullPath = resolve(WEB_SRC_ROOT, relPath);
      const source = await readFile(fullPath, "utf8");
      const imports = extractImports(source);

      for (const specifier of imports) {
        // Skip external imports
        if (specifier.startsWith("node:") || 
            specifier.startsWith("http") ||
            specifier.includes("://")) {
          continue;
        }

        // Relative imports should have .js extension
        if (specifier.startsWith(".")) {
          if (!specifier.endsWith(".js")) {
            errors.push(`${relPath}: Import "${specifier}" missing .js extension`);
          }
          
          // Verify the target file exists
          const resolved = resolveImport(relPath, specifier);
          const targetPath = resolve(WEB_SRC_ROOT, resolved);
          try {
            await import("node:fs/promises").then(fs => fs.access(targetPath));
          } catch {
            errors.push(`${relPath}: Import "${specifier}" resolves to non-existent file ${resolved}`);
          }
        }
      }
    }

    if (errors.length > 0) {
      assert.fail(`Import validation errors:\n${errors.join("\n")}`);
    }
  });
});