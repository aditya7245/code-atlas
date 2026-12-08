/**
 * Local HTTP server for CodeAtlas.
 *
 * The server binds to `127.0.0.1` by default, serves a versioned JSON API
 * over `/api/v1/`, and serves static visualizer assets from a document root
 * with path-traversal, null-byte, and symlink-escape protections. It is a
 * single-user developer tool, not a multi-tenant service.
 *
 * The server accepts a pre-computed `MetricsReport` and `DependencyGraph` so the analysis runs
 * once and every request is served from the deterministic snapshot. This
 * keeps the HTTP layer free of analysis concerns and keeps output
 * byte-identical across requests.
 */

import { createServer as createHttpServer } from "node:http";
import { createReadStream } from "node:fs";
import { resolve } from "node:path";
import { handleApi, API_ERROR_CODES, API_SCHEMA_VERSION } from "./api.js";
import {
  normalizeStaticPath,
  resolveSafePath,
  STATIC_REJECT_REASONS,
  mimeType,
} from "./static.js";

/** Default document root for static assets (src/web contains both public/ and src/). */
function resolveStaticRoot() {
  const url = new URL("../../web", import.meta.url);
  let path = url.pathname;
  // On Windows, URL.pathname includes a leading slash before the drive letter.
  if (process.platform === "win32" && path.startsWith("/")) {
    path = path.slice(1);
  }
  return path;
}
export const DEFAULT_STATIC_ROOT = resolveStaticRoot();

/**
 * Create the HTTP server.
 *
 * @param {object} options
 * @param {object} options.report deterministic MetricsReport to serve
 * @param {object} options.graph deterministic DependencyGraph to serve
 * @param {string} [options.staticRoot] directory of static assets
 * @returns {import("node:http").Server}
 */
export function createServer({ report, graph, staticRoot = DEFAULT_STATIC_ROOT } = {}) {
  return createHttpServer(async (request, response) => {
    const url = new URL(request.url, `http://${request.headers.host ?? "127.0.0.1"}`);
    const pathname = url.pathname;

    // JSON API routes take precedence.
    if (pathname.startsWith("/api/")) {
      const responseBody = handleApi(request.method, pathname, report, graph);
      response.writeHead(responseBody.status, responseBody.headers);
      response.end(responseBody.body);
      return;
    }

    // Serve index.html for root path.
    if (pathname === "/" || pathname === "") {
      const indexPath = resolve(staticRoot, "public/index.html");
      try {
        const stats = await import("node:fs/promises").then(m => m.stat(indexPath));
        if (stats.isFile()) {
          response.writeHead(200, { "content-type": "text/html; charset=utf-8" });
          createReadStream(indexPath).pipe(response);
          return;
        }
      } catch {
        // Fall through to 404
      }
      const responseBody = jsonError(API_ERROR_CODES.NOT_FOUND, "index.html not found", 404);
      response.writeHead(responseBody.status, responseBody.headers);
      response.end(responseBody.body);
      return;
    }

    // Static file serving with safety guards.
    const normalized = normalizeStaticPath(pathname);
    if (normalized.reject) {
      const responseBody = jsonError(...staticRejectResponse(normalized.reject));
      response.writeHead(responseBody.status, responseBody.headers);
      response.end(responseBody.body);
      return;
    }

    // Resolve static file path: try direct, then under public/, then under src/.
    // This allows /styles.css -> public/styles.css and /src/app.js -> src/app.js
    let resolved = await resolveSafePath(staticRoot, normalized.path);
    if (resolved.reject && !normalized.path.startsWith("src/")) {
      // Try under public/ for non-src paths
      resolved = await resolveSafePath(staticRoot, `public/${normalized.path}`);
    }
    if (resolved.reject) {
      const responseBody = jsonError(...staticRejectResponse(resolved.reject));
      response.writeHead(responseBody.status, responseBody.headers);
      response.end(responseBody.body);
      return;
    }

    response.writeHead(200, { "content-type": mimeType(resolved.path) });
    createReadStream(resolved.path).pipe(response);
  });
}

/**
 * Map a static-path rejection reason to a stable HTTP error response.
 * Null bytes, path traversal, and symlink escapes are client errors (400);
 * missing files and non-file targets are not found (404).
 *
 * @param {string} reason
 * @returns {[string, string, number]} [code, message, status]
 */
function staticRejectResponse(reason) {
  switch (reason) {
    case STATIC_REJECT_REASONS.NULL_BYTE:
      return ["INVALID_PATH", "request path contains a null byte", 400];
    case STATIC_REJECT_REASONS.PATH_TRAVERSAL:
      return [
        "PATH_TRAVERSAL",
        "request path escapes the document root",
        400,
      ];
    case STATIC_REJECT_REASONS.SYMLINK_ESCAPE:
      return ["SYMBOLIC_LINK_ESCAPE", "symlink escapes the document root", 400];
    default:
      return [API_ERROR_CODES.NOT_FOUND, "static path not found", 404];
  }
}

function jsonError(code, message, status) {
  const body = JSON.stringify(
    {
      error: {
        code,
        message,
        apiVersion: API_SCHEMA_VERSION,
      },
    },
    null,
    2,
  );
  return {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
    },
    body,
  };
}