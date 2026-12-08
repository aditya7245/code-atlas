/**
 * Versioned JSON API routes for the local HTTP server.
 *
 * Routes:
 *   GET /api/v1/health          -> { schemaVersion, status: "ok" }
 *   GET /api/v1/analysis        -> the full MetricsReport
 *   GET /api/v1/graph           -> Dependency graph for visualization
 *
 * Responses are JSON with stable, versioned shapes. Errors use a stable
 * error shape and never leak absolute paths or repository contents.
 *
 * This module is pure: it builds response bodies from the supplied report
 * and performs no I/O.
 */

import { METRICS_SCHEMA_VERSION } from "../../core/metrics/metrics.js";
import { GRAPH_SCHEMA_VERSION } from "../../core/graph/graph.js";

export const API_SCHEMA_VERSION = "1.0.0";

export const API_ERROR_CODES = Object.freeze({
  NOT_FOUND: "API_NOT_FOUND",
  METHOD_NOT_ALLOWED: "API_METHOD_NOT_ALLOWED",
  NOT_IMPLEMENTED: "API_NOT_IMPLEMENTED",
  INTERNAL: "API_INTERNAL",
});

function json(status, body) {
  return {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
    },
    body: JSON.stringify(body, null, 2),
  };
}

function errorResponse(code, message, status = 400) {
  return json(status, {
    error: {
      code,
      message,
      apiVersion: API_SCHEMA_VERSION,
    },
  });
}

function transformGraphForApi(graph) {
  if (!graph) return null;

  return {
    schemaVersion: GRAPH_SCHEMA_VERSION || "1.0.0",
    nodes: (graph.nodes || []).map(n => ({
      id: n.id,
      kind: n.kind,
      path: n.path,
      name: n.name,
      language: n.language,
      sizeBytes: n.sizeBytes,
      complexity: n.complexity?.score,
    })),
    edges: (graph.edges || []).map(e => ({
      id: e.id,
      from: e.from,
      to: e.to,
      specifier: e.specifier,
      kind: e.kind,
      line: e.line,
      resolved: e.resolved,
      external: e.external,
    })),
    sccs: (graph.sccs || []).map(scc => [...scc].sort()),
    cycles: (graph.cycles || []).map(c => ({
      id: c.nodes.join("|"),
      nodes: [...c.nodes],
      kind: c.kind || (c.nodes.length === 1 ? "self-loop" : "cycle"),
    })),
    metrics: graph.metrics || {},
    externalNodes: (graph.externalNodes || []).map(n => ({
      id: n.id,
      kind: n.kind,
      specifier: n.specifier,
      language: n.language,
      unresolved: n.unresolved,
    })),
  };
}

/**
 * Build a response object for an API request.
 *
 * @param {string} method
 * @param {string} path
 * @param {object} report the deterministic MetricsReport to serve
 * @param {object} graph the DependencyGraph to serve
 * @returns {{ status: number, headers: object, body: string }}
 */
export function handleApi(method, path, report, graph) {
  if (method !== "GET") {
    return errorResponse(
      API_ERROR_CODES.METHOD_NOT_ALLOWED,
      `method ${method} is not allowed`,
      405,
    );
  }

  if (path === "/api/v1/health") {
    return json(200, {
      status: "ok",
      schemaVersion: METRICS_SCHEMA_VERSION,
      apiVersion: API_SCHEMA_VERSION,
    });
  }

  if (path === "/api/v1/analysis") {
    if (report === undefined || report === null) {
      return errorResponse(
        API_ERROR_CODES.NOT_IMPLEMENTED,
        "analysis is not available",
        503,
      );
    }
    return json(200, report);
  }

  if (path === "/api/v1/graph") {
    if (graph === undefined || graph === null) {
      return errorResponse(
        API_ERROR_CODES.NOT_IMPLEMENTED,
        "graph is not available",
        503,
      );
    }
    return json(200, transformGraphForApi(graph));
  }

  return errorResponse(
    API_ERROR_CODES.NOT_FOUND,
    `no API route at ${path}`,
    404,
  );
}