/**
 * Path helpers for repository discovery.
 *
 * Repository-relative paths are the only paths that leave the scanner. They
 * always use POSIX separators, never start with a separator, and never contain
 * `.` or `..` segments. Absolute paths stay inside adapters and are used only
 * for filesystem access and containment checks.
 */

import { isAbsolute, join, relative, sep } from "node:path";

/** Longest repository-relative path accepted by the scanner. */
export const MAX_RELATIVE_PATH_LENGTH = 4096;

/**
 * Compare two strings by UTF-16 code unit. This is a total order and does not
 * depend on locale, ICU collation, or the host operating system.
 *
 * @param {string} a
 * @param {string} b
 * @returns {number}
 */
export function compareStrings(a, b) {
  if (a < b) return -1;
  if (a > b) return 1;
  return 0;
}

/**
 * Normalize a repository-relative path to POSIX form.
 *
 * Backslashes are treated as separators so the same repository produces the
 * same paths on Windows and POSIX. This is a deliberate compatibility choice;
 * a POSIX filename containing a literal backslash is therefore not preserved.
 *
 * @param {string} value
 * @returns {string}
 */
export function normalizeRelativePath(value) {
  if (typeof value !== "string") {
    throw new TypeError("normalizeRelativePath expects a string");
  }
  if (value.includes("\u0000")) {
    throw new TypeError("path must not contain a null byte");
  }

  let normalized = value.replaceAll("\\", "/");
  normalized = normalized.replace(/\/+/g, "/");

  while (normalized.startsWith("./")) {
    normalized = normalized.slice(2);
  }
  normalized = normalized.replace(/^\/+/, "");
  normalized = normalized.replace(/\/+$/, "");

  const segments = normalized.split("/").filter(Boolean);
  for (const segment of segments) {
    if (segment === "." || segment === "..") {
      throw new TypeError(`path must not contain ${segment} segments`);
    }
  }

  return segments.join("/");
}

/**
 * Return the path relative to a base directory, or null when the path is not
 * inside the base. Both inputs must be normalized repository-relative paths.
 *
 * @param {string} relativePath
 * @param {string} baseDirectory
 * @returns {string | null}
 */
export function relativeToBase(relativePath, baseDirectory) {
  const base = normalizeRelativePath(baseDirectory);
  if (base === "") return relativePath;
  if (relativePath === base) return "";
  const prefix = `${base}/`;
  if (!relativePath.startsWith(prefix)) return null;
  return relativePath.slice(prefix.length);
}

/**
 * Return the final segment of a normalized relative path.
 *
 * @param {string} relativePath
 * @returns {string}
 */
export function baseName(relativePath) {
  const normalized = normalizeRelativePath(relativePath);
  if (normalized === "") return "";
  const index = normalized.lastIndexOf("/");
  return index === -1 ? normalized : normalized.slice(index + 1);
}

/**
 * Test whether an absolute candidate path is the root itself or is contained
 * by it. This is used for symlink-escape detection.
 *
 * @param {string} root
 * @param {string} candidate
 * @returns {boolean}
 */
/**
 * Join a root directory with a repository-relative path, returning an absolute
 * path suitable for filesystem access.
 *
 * @param {string} root
 * @param {string} relativePath
 * @returns {string}
 */
export function absolutePath(root, relativePath) {
  return join(root, ...relativePath.split("/"));
}

export function isPathWithin(root, candidate) {
  const rel = relative(root, candidate);
  if (rel === "") return true;
  if (isAbsolute(rel)) return false;
  return rel !== ".." && !rel.startsWith(`..${sep}`);
}