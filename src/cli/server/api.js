/**
 * Versioned JSON API routes for the local HTTP server.
 *
 * Routes:
 *   GET /api/v1/health          -> { schemaVersion, status: "ok" }
 *   GET /api/v1/analysis        -> the full MetricsReport
 *
 * Responses are JSON with stable, versioned shapes. Errors use a stable
 * error shape and never leak absolute paths or repository contents.
 *
 * This module is pure: it builds response bodies from the supplied report
 * and performs no I/O.
 */

import { METRICS_SCHEMA_VERSION } from "../../core/metrics/metrics.js";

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

/**
 * Build a response object for an API request.
 *
 * @param {string} method
 * @param {string} path
 * @param {object} report the deterministic MetricsReport to serve
 * @returns {{ status: number, headers: object, body: string }}
 */
export function handleApi(method, path, report) {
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

  return errorResponse(
    API_ERROR_CODES.NOT_FOUND,
    `no API route at ${path}`,
    404,
  );
}
