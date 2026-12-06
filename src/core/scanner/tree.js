/**
 * Deterministic file tree construction and directory aggregation.
 *
 * The tree is a pure projection of the metadata-only `FileRecord[]` produced by
 * repository discovery. It does not read the filesystem, re-open files, or
 * invent profiling values. Paths are normalized to repository-relative POSIX
 * form, and every collection is sorted with a code-unit comparator so the same
 * input always serializes byte-for-byte.
 *
 * The builder is iterative: deeply nested paths are supported without relying
 * on the JavaScript call stack. Directory aggregates are computed bottom-up by
 * processing directory nodes in descending depth order.
 */

import { createHash } from "node:crypto";
import { classifyFile } from "./language.js";
import {
  MAX_RELATIVE_PATH_LENGTH,
  compareStrings,
  normalizeRelativePath,
} from "./paths.js";
import { REPOSITORY_ERROR_CODES, RepositoryError } from "./errors.js";

export const FILE_TREE_SCHEMA_VERSION = "1.0.0";

export const TREE_DIAGNOSTIC_CODES = Object.freeze({
  INVALID_INPUT: "TREE_INVALID_INPUT",
  INVALID_FILE_RECORD: "TREE_INVALID_FILE_RECORD",
  INVALID_PATH: "TREE_INVALID_PATH",
  PATH_TOO_LONG: "TREE_PATH_TOO_LONG",
  FILE_DIRECTORY_CONFLICT: "TREE_FILE_DIRECTORY_CONFLICT",
  DUPLICATE_PATH: "TREE_DUPLICATE_PATH",
  INVALID_SIZE: "TREE_INVALID_SIZE",
  SIZE_OVERFLOW: "TREE_SIZE_OVERFLOW",
  LANGUAGE_MISMATCH: "TREE_LANGUAGE_MISMATCH",
  INVALID_LANGUAGE: "TREE_INVALID_LANGUAGE",
  EXTENSION_MISMATCH: "TREE_EXTENSION_MISMATCH",
  INVALID_EXTENSION: "TREE_INVALID_EXTENSION",
  INVALID_LINES: "TREE_INVALID_LINES",
  LINES_MISMATCH: "TREE_LINES_MISMATCH",
  LINE_OVERFLOW: "TREE_LINE_OVERFLOW",
  INVALID_COMPLEXITY: "TREE_INVALID_COMPLEXITY",
});

const SEVERITY_RANK = Object.freeze({ error: 0, warning: 1, info: 2 });
const INVALID_PATH_LABEL = "<invalid-path>";

function diagnostic(code, severity, message, file = null, line = null) {
  return { code, severity, message, file, line };
}

function compareDiagnostics(a, b) {
  return (
    compareStrings(a.code, b.code) ||
    compareStrings(a.file ?? "", b.file ?? "") ||
    (a.line ?? 0) - (b.line ?? 0) ||
    SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity] ||
    compareStrings(a.message, b.message)
  );
}

function addToCounts(counts, key, amount) {
  counts[key] = (counts[key] ?? 0) + amount;
}

function mergeCounts(target, source) {
  for (const [key, value] of Object.entries(source)) {
    addToCounts(target, key, value);
  }
}

function sortedCountObject(counts) {
  const result = {};
  for (const key of Object.keys(counts).sort(compareStrings)) {
    result[key] = counts[key];
  }
  return result;
}

function normalizeTreePath(value) {
  if (typeof value !== "string" || value.length === 0) {
    return {
      error: diagnostic(
        TREE_DIAGNOSTIC_CODES.INVALID_PATH,
        "warning",
        "file path must be a non-empty string",
        INVALID_PATH_LABEL,
      ),
    };
  }

  if (value.includes("\u0000")) {
    return {
      error: diagnostic(
        TREE_DIAGNOSTIC_CODES.INVALID_PATH,
        "warning",
        "file path must not contain a null byte",
        INVALID_PATH_LABEL,
      ),
    };
  }

  if (
    value.startsWith("/") ||
    value.startsWith("\\") ||
    /^[A-Za-z]:/.test(value)
  ) {
    return {
      error: diagnostic(
        TREE_DIAGNOSTIC_CODES.INVALID_PATH,
        "warning",
        "file path must be repository-relative, not absolute",
        INVALID_PATH_LABEL,
      ),
    };
  }

  if (value.endsWith("/") || value.endsWith("\\")) {
    return {
      error: diagnostic(
        TREE_DIAGNOSTIC_CODES.INVALID_PATH,
        "warning",
        "file path must not end with a path separator",
        INVALID_PATH_LABEL,
      ),
    };
  }

  if (value.length > MAX_RELATIVE_PATH_LENGTH) {
    return {
      error: diagnostic(
        TREE_DIAGNOSTIC_CODES.PATH_TOO_LONG,
        "warning",
        `file path exceeds ${MAX_RELATIVE_PATH_LENGTH} characters`,
        INVALID_PATH_LABEL,
      ),
    };
  }

  let normalized;
  try {
    normalized = normalizeRelativePath(value);
  } catch {
    return {
      error: diagnostic(
        TREE_DIAGNOSTIC_CODES.INVALID_PATH,
        "warning",
        "file path contains an invalid path segment",
        INVALID_PATH_LABEL,
      ),
    };
  }

  if (normalized.length === 0) {
    return {
      error: diagnostic(
        TREE_DIAGNOSTIC_CODES.INVALID_PATH,
        "warning",
        "file path must name a file, not a directory",
        INVALID_PATH_LABEL,
      ),
    };
  }

  return { path: normalized };
}

function normalizeSize(value, path) {
  if (value === undefined || value === null) {
    return {
      value: 0,
      error: diagnostic(
        TREE_DIAGNOSTIC_CODES.INVALID_SIZE,
        "warning",
        "file size is missing; using 0",
        path,
      ),
    };
  }
  if (!Number.isSafeInteger(value) || value < 0) {
    return {
      value: 0,
      error: diagnostic(
        TREE_DIAGNOSTIC_CODES.INVALID_SIZE,
        "warning",
        "file size must be a non-negative safe integer; using 0",
        path,
      ),
    };
  }
  return { value, error: null };
}

function normalizeLines(value, path) {
  if (value === undefined || value === null) {
    return { value: null, error: null };
  }
  if (typeof value !== "object" || Array.isArray(value)) {
    return {
      value: null,
      error: diagnostic(
        TREE_DIAGNOSTIC_CODES.INVALID_LINES,
        "warning",
        "line counts must be an object or null",
        path,
      ),
    };
  }

  const fields = ["total", "source", "blank", "comment"];
  for (const field of fields) {
    const candidate = value[field];
    if (!Number.isSafeInteger(candidate) || candidate < 0) {
      return {
        value: null,
        error: diagnostic(
          TREE_DIAGNOSTIC_CODES.INVALID_LINES,
          "warning",
          `line count ${field} must be a non-negative safe integer`,
          path,
        ),
      };
    }
  }

  const normalized = {
    total: value.total,
    source: value.source,
    blank: value.blank,
    comment: value.comment,
  };

  if (
    normalized.total !==
    normalized.source + normalized.blank + normalized.comment
  ) {
    return {
      value: normalized,
      error: diagnostic(
        TREE_DIAGNOSTIC_CODES.LINES_MISMATCH,
        "warning",
        "line total does not equal source + blank + comment",
        path,
      ),
    };
  }

  return { value: normalized, error: null };
}

function normalizeComplexity(value, path) {
  if (value === undefined || value === null) {
    return { value: null, error: null };
  }
  if (typeof value !== "object" || Array.isArray(value)) {
    return {
      value: null,
      error: diagnostic(
        TREE_DIAGNOSTIC_CODES.INVALID_COMPLEXITY,
        "warning",
        "complexity must be an object or null",
        path,
      ),
    };
  }

  if (
    typeof value.score !== "number" ||
    !Number.isFinite(value.score) ||
    value.score < 0
  ) {
    return {
      value: null,
      error: diagnostic(
        TREE_DIAGNOSTIC_CODES.INVALID_COMPLEXITY,
        "warning",
        "complexity score must be a finite non-negative number",
        path,
      ),
    };
  }

  if (!Number.isSafeInteger(value.branchCount) || value.branchCount < 0) {
    return {
      value: null,
      error: diagnostic(
        TREE_DIAGNOSTIC_CODES.INVALID_COMPLEXITY,
        "warning",
        "complexity branchCount must be a non-negative safe integer",
        path,
      ),
    };
  }

  if (
    !Number.isSafeInteger(value.maxNestingDepth) ||
    value.maxNestingDepth < 0
  ) {
    return {
      value: null,
      error: diagnostic(
        TREE_DIAGNOSTIC_CODES.INVALID_COMPLEXITY,
        "warning",
        "complexity maxNestingDepth must be a non-negative safe integer",
        path,
      ),
    };
  }

  const proxyVersion =
    typeof value.proxyVersion === "string" && value.proxyVersion.length > 0
      ? value.proxyVersion
      : null;
  if (proxyVersion === null) {
    return {
      value: null,
      error: diagnostic(
        TREE_DIAGNOSTIC_CODES.INVALID_COMPLEXITY,
        "warning",
        "complexity proxyVersion must be a non-empty string",
        path,
      ),
    };
  }

  return {
    value: {
      score: value.score,
      branchCount: value.branchCount,
      maxNestingDepth: value.maxNestingDepth,
      proxyVersion,
    },
    error: null,
  };
}

function normalizeFileRecord(raw, path, diagnostics) {
  const classification = classifyFile(path);

  if (raw.extension !== undefined && typeof raw.extension !== "string") {
    diagnostics.push(
      diagnostic(
        TREE_DIAGNOSTIC_CODES.INVALID_EXTENSION,
        "warning",
        "file extension must be a string when present",
        path,
      ),
    );
  } else if (
    typeof raw.extension === "string" &&
    raw.extension.toLowerCase() !== classification.extension
  ) {
    diagnostics.push(
      diagnostic(
        TREE_DIAGNOSTIC_CODES.EXTENSION_MISMATCH,
        "info",
        "file extension disagrees with the path-derived extension; using the path-derived value",
        path,
      ),
    );
  }

  if (
    raw.language !== undefined &&
    (typeof raw.language !== "string" || raw.language.length === 0)
  ) {
    diagnostics.push(
      diagnostic(
        TREE_DIAGNOSTIC_CODES.INVALID_LANGUAGE,
        "warning",
        "file language must be a non-empty string when present",
        path,
      ),
    );
  } else if (
    typeof raw.language === "string" &&
    raw.language !== classification.language
  ) {
    diagnostics.push(
      diagnostic(
        TREE_DIAGNOSTIC_CODES.LANGUAGE_MISMATCH,
        "info",
        "file language disagrees with the path-derived language; using the path-derived value",
        path,
      ),
    );
  }

  const size = normalizeSize(raw.sizeBytes, path);
  if (size.error !== null) diagnostics.push(size.error);

  const lines = normalizeLines(raw.lines, path);
  if (lines.error !== null) diagnostics.push(lines.error);

  const complexity = normalizeComplexity(raw.complexity, path);
  if (complexity.error !== null) diagnostics.push(complexity.error);

  return {
    path,
    extension: classification.extension,
    language: classification.language,
    sizeBytes: size.value,
    isBinary: raw.isBinary === true,
    isOversized: raw.isOversized === true,
    lines: lines.value,
    complexity: complexity.value,
    contentHash:
      typeof raw.contentHash === "string" ? raw.contentHash : null,
    diagnostics: Array.isArray(raw.diagnostics)
      ? raw.diagnostics.map((entry) => ({ ...entry }))
      : [],
  };
}

function createDirectoryNode(path, name, depth) {
  return {
    type: "directory",
    path,
    name,
    depth,
    file: null,
    children: [],
    aggregate: null,
  };
}

function addSize(total, amount) {
  if (total === null || amount === null) return null;
  const next = total + amount;
  return Number.isSafeInteger(next) ? next : null;
}

function addLines(total, amount) {
  if (total === null || amount === null) {
    return { value: null, overflow: false };
  }
  const next = {
    total: total.total + amount.total,
    source: total.source + amount.source,
    blank: total.blank + amount.blank,
    comment: total.comment + amount.comment,
  };
  if (
    !Number.isSafeInteger(next.total) ||
    !Number.isSafeInteger(next.source) ||
    !Number.isSafeInteger(next.blank) ||
    !Number.isSafeInteger(next.comment)
  ) {
    return { value: null, overflow: true };
  }
  return { value: next, overflow: false };
}

function computeAggregates(root, nodes, diagnostics) {
  const directories = [...nodes.values()].sort(
    (a, b) => b.depth - a.depth || compareStrings(a.path, b.path),
  );

  for (const directory of directories) {
    const aggregate = {
      fileCount: 0,
      directFileCount: 0,
      directoryCount: 0,
      directDirectoryCount: 0,
      sizeBytes: 0,
      languages: {},
      extensions: {},
      lines: { total: 0, source: 0, blank: 0, comment: 0 },
    };
    let linesOverflow = false;

    for (const child of directory.children) {
      if (child.type === "file") {
        aggregate.directFileCount += 1;
        aggregate.fileCount += 1;
        aggregate.sizeBytes = addSize(
          aggregate.sizeBytes,
          child.file.sizeBytes,
        );
        addToCounts(aggregate.languages, child.file.language, 1);
        addToCounts(aggregate.extensions, child.file.extension, 1);
        const lines = addLines(aggregate.lines, child.file.lines);
        aggregate.lines = lines.value;
        linesOverflow = linesOverflow || lines.overflow;
        continue;
      }

      const childAggregate = child.aggregate;
      aggregate.directDirectoryCount += 1;
      aggregate.directoryCount += 1 + childAggregate.directoryCount;
      aggregate.fileCount += childAggregate.fileCount;
      aggregate.sizeBytes = addSize(
        aggregate.sizeBytes,
        childAggregate.sizeBytes,
      );
      mergeCounts(aggregate.languages, childAggregate.languages);
      mergeCounts(aggregate.extensions, childAggregate.extensions);
      const lines = addLines(aggregate.lines, childAggregate.lines);
      aggregate.lines = lines.value;
      linesOverflow = linesOverflow || lines.overflow;
    }

    directory.aggregate = {
      fileCount: aggregate.fileCount,
      directFileCount: aggregate.directFileCount,
      directoryCount: aggregate.directoryCount,
      directDirectoryCount: aggregate.directDirectoryCount,
      sizeBytes: aggregate.sizeBytes,
      languages: sortedCountObject(aggregate.languages),
      extensions: sortedCountObject(aggregate.extensions),
      lines: aggregate.lines,
    };
    if (linesOverflow) {
      diagnostics.push(
        diagnostic(
          TREE_DIAGNOSTIC_CODES.LINE_OVERFLOW,
          "warning",
          "directory line total exceeds the safe integer range",
          directory.path,
        ),
      );
    }
  }

  if (root.aggregate.sizeBytes === null) {
    diagnostics.push(
      diagnostic(
        TREE_DIAGNOSTIC_CODES.SIZE_OVERFLOW,
        "warning",
        "directory size total exceeds the safe integer range",
        "",
      ),
    );
  }
}

/**
 * Build a deterministic file tree from metadata-only file records.
 *
 * @param {object[] | { files: object[] }} input File records or a discovery
 *   result containing `files`.
 * @returns {{
 *   schemaVersion: string,
 *   root: object,
 *   counters: object,
 *   diagnostics: object[]
 * }}
 */
export function buildFileTree(input) {
  const files = Array.isArray(input) ? input : input?.files;
  if (!Array.isArray(files)) {
    throw new RepositoryError(
      REPOSITORY_ERROR_CODES.INVALID_CONFIGURATION,
      "file tree input must be an array or an object with a files array",
    );
  }

  const diagnostics = [];
  const records = [];
  let skipped = 0;

  for (const raw of files) {
    if (raw === null || typeof raw !== "object" || Array.isArray(raw)) {
      skipped += 1;
      diagnostics.push(
        diagnostic(
          TREE_DIAGNOSTIC_CODES.INVALID_FILE_RECORD,
          "warning",
          "file record must be an object",
          INVALID_PATH_LABEL,
        ),
      );
      continue;
    }

    const normalized = normalizeTreePath(raw.path);
    if (normalized.error !== undefined) {
      skipped += 1;
      diagnostics.push(normalized.error);
      continue;
    }

    const file = normalizeFileRecord(raw, normalized.path, diagnostics);
    records.push({
      path: normalized.path,
      language: file.language,
      extension: file.extension,
      sizeBytes: file.sizeBytes,
      contentHash: file.contentHash,
      file,
    });
  }

  records.sort(
    (a, b) =>
      compareStrings(a.path, b.path) ||
      compareStrings(a.language, b.language) ||
      compareStrings(a.extension, b.extension) ||
      a.sizeBytes - b.sizeBytes ||
      compareStrings(a.contentHash ?? "", b.contentHash ?? "") ||
      compareStrings(JSON.stringify(a.file), JSON.stringify(b.file)),
  );

  const directoryPrefixes = new Set();
  for (const record of records) {
    const segments = record.path.split("/");
    for (let index = 1; index < segments.length; index += 1) {
      directoryPrefixes.add(segments.slice(0, index).join("/"));
    }
  }

  const seen = new Set();
  const accepted = [];
  for (const record of records) {
    if (directoryPrefixes.has(record.path)) {
      skipped += 1;
      diagnostics.push(
        diagnostic(
          TREE_DIAGNOSTIC_CODES.FILE_DIRECTORY_CONFLICT,
          "warning",
          "file path is also used as a directory by another record; file skipped",
          record.path,
        ),
      );
      continue;
    }

    if (seen.has(record.path)) {
      skipped += 1;
      diagnostics.push(
        diagnostic(
          TREE_DIAGNOSTIC_CODES.DUPLICATE_PATH,
          "warning",
          "duplicate file path; the first record in canonical order was kept",
          record.path,
        ),
      );
      continue;
    }

    seen.add(record.path);
    accepted.push(record);
  }

  const root = createDirectoryNode("", "", 0);
  const nodes = new Map([["", root]]);
  let maxDepth = 0;

  for (const record of accepted) {
    const segments = record.path.split("/");
    let parent = root;
    let prefix = "";

    for (let index = 0; index < segments.length - 1; index += 1) {
      prefix = prefix === "" ? segments[index] : `${prefix}/${segments[index]}`;
      let directory = nodes.get(prefix);
      if (directory === undefined) {
        directory = createDirectoryNode(prefix, segments[index], index + 1);
        nodes.set(prefix, directory);
        parent.children.push(directory);
        if (directory.depth > maxDepth) maxDepth = directory.depth;
      }
      parent = directory;
    }

    if (segments.length > maxDepth) maxDepth = segments.length;
    parent.children.push({
      type: "file",
      path: record.path,
      name: segments[segments.length - 1],
      depth: segments.length,
      file: record.file,
      children: [],
    });
  }

  for (const node of nodes.values()) {
    node.children.sort((a, b) => compareStrings(a.name, b.name));
  }

  computeAggregates(root, nodes, diagnostics);

  diagnostics.sort(compareDiagnostics);

  return {
    schemaVersion: FILE_TREE_SCHEMA_VERSION,
    root,
    counters: {
      files: accepted.length,
      directories: nodes.size,
      skipped,
      totalSizeBytes: root.aggregate.sizeBytes,
      maxDepth,
    },
    diagnostics,
  };
}

/**
 * Stable content fingerprint for a file tree. The tree contains no run
 * metadata, so this is suitable for cache invalidation and determinism tests.
 *
 * @param {object} tree
 * @returns {string}
 */
export function fingerprintFileTree(tree) {
  return createHash("sha256")
    .update(JSON.stringify(tree))
    .digest("hex");
}