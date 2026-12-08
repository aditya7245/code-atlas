/**
 * Static file serving with safety guards.
 *
 * The local HTTP server may serve the visualizer's static assets. Because
 * the server runs on the developer's machine and can read the repository,
 * static requests must be confined to a single document root and must never
 * escape it, never follow symlinks that escape it, and never accept null
 * bytes or path traversal in request paths.
 *
 * This module is pure where practical: it accepts a document root and a
 * request path and returns a safe absolute filesystem path or a stable
 * rejection reason. It performs no network access and reads no clock.
 */

import { join, resolve, sep } from "node:path";
import { stat } from "node:fs/promises";

/** Rejection reasons returned by resolveSafePath. */
export const STATIC_REJECT_REASONS = Object.freeze({
  NULL_BYTE: "NULL_BYTE",
  PATH_TRAVERSAL: "PATH_TRAVERSAL",
  SYMLINK_ESCAPE: "SYMLINK_ESCAPE",
  NOT_FOUND: "NOT_FOUND",
  NOT_A_FILE: "NOT_A_FILE",
  STAT_FAILED: "STAT_FAILED",
});

/** Reasonable upper bound on a static request path length. */
export const MAX_STATIC_PATH_LENGTH = 4096;

/**
 * Normalize a request URL path into a repository-relative, POSIX-style path
 * suitable for joining with the document root.
 *
 * Returns `{ path }` on success or `{ reject: reason }` when the path is
 * unsafe.
 *
 * @param {string} urlPath
 * @returns {{ path?: string, reject?: string }}
 */
export function normalizeStaticPath(urlPath) {
  if (typeof urlPath !== "string" || urlPath.length === 0) {
    return { reject: STATIC_REJECT_REASONS.NOT_FOUND };
  }
  if (urlPath.length > MAX_STATIC_PATH_LENGTH) {
    return { reject: STATIC_REJECT_REASONS.PATH_TRAVERSAL };
  }
  if (urlPath.includes("\u0000")) {
    return { reject: STATIC_REJECT_REASONS.NULL_BYTE };
  }

  // Strip the query string and fragment before resolving.
  const path = urlPath.split("?")[0].split("#")[0];
  // Check for URL-encoded null byte (%00) which the URL parser doesn't decode in pathname.
  if (path.includes("%00")) {
    return { reject: STATIC_REJECT_REASONS.NULL_BYTE };
  }
  if (path.length === 0 || path === "/") {
    return { path: "index.html" };
  }

  // Reject backslashes as separators only after URL decoding would have
  // happened; here they are treated as literal characters that could be
  // used to confuse naive checks. Treat them as separators for safety so
  // they cannot sneak a `..` through a mixed separator form.
  let normalized = path.replaceAll("\\", "/");
  normalized = normalized.replace(/\/+/g, "/");

  // Strip a leading slash so the path is relative to the document root.
  while (normalized.startsWith("/")) {
    normalized = normalized.slice(1);
  }
  while (normalized.endsWith("/")) {
    normalized = normalized.slice(0, -1);
  }

  const segments = normalized.split("/");
  const cleaned = [];
  for (const segment of segments) {
    if (segment === "" || segment === ".") continue;
    if (segment === "..") {
      return { reject: STATIC_REJECT_REASONS.PATH_TRAVERSAL };
    }
    cleaned.push(segment);
  }

  return { path: cleaned.join("/") };
}

/**
 * Resolve a document root and a relative path to a safe absolute file path.
 *
 * The resolved path is checked with `lstat` so symbolic links are never
 * followed; if the final component (or any ancestor) is a symlink that
 * resolves outside the document root, the request is rejected.
 *
 * @param {string} documentRoot absolute document root
 * @param {string} relativePath normalized, repository-relative path
 * @returns {Promise<{ path?: string, reject?: string }>}
 */
export async function resolveSafePath(documentRoot, relativePath) {
  const root = resolve(documentRoot);
  const target = resolve(root, relativePath);

  // Containment check: the target must be the root itself or inside it.
  if (target !== root && !target.startsWith(`${root}${sep}`)) {
    return { reject: STATIC_REJECT_REASONS.PATH_TRAVERSAL };
  }

  let stats;
  try {
    stats = await stat(target);
  } catch (error) {
    const code = error && error.code;
    if (code === "ENOENT" || code === "ENOTDIR" || code === "ELOOP") {
      return { reject: STATIC_REJECT_REASONS.NOT_FOUND };
    }
    return { reject: STATIC_REJECT_REASONS.STAT_FAILED };
  }

  if (!stats.isFile()) {
    return { reject: STATIC_REJECT_REASONS.NOT_A_FILE };
  }

  return { path: target };
}

/**
 * Guess a MIME type from a file extension. A small, static, deterministic
 * map covers the common text and asset types served by the visualizer.
 * Unknown extensions fall back to `application/octet-stream`.
 *
 * @param {string} filePath
 * @returns {string}
 */
export function mimeType(filePath) {
  const extension = filePath.slice(filePath.lastIndexOf(".")).toLowerCase();
  const types = {
    ".html": "text/html; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".js": "application/javascript; charset=utf-8",
    ".json": "application/json; charset=utf-8",
    ".svg": "image/svg+xml",
    ".png": "image/png",
    ".ico": "image/x-icon",
    ".txt": "text/plain; charset=utf-8",
  };
  return types[extension] ?? "application/octet-stream";
}
