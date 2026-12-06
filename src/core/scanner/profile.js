/**
 * Deterministic line profiling.
 *
 * The profiler is the only scanner stage that reads file contents. It enriches
 * the metadata-only `FileRecord[]` produced by discovery with:
 *
 *   - `lines`: total, source, blank, and comment line counts;
 *   - `contentHash`: SHA-256 of the raw bytes for cache invalidation;
 *   - per-file diagnostics for unreadable, missing, binary, or oversized files.
 *
 * The profiler never mutates its input, never follows symbolic links, and never
 * emits absolute paths. Directory rollups are produced by `buildFileTree` from
 * the enriched records, so there is one canonical aggregation implementation.
 *
 * Comment detection is a documented lexical heuristic, not a full parser. It
 * tracks line comments, non-nested and nested block comments, and quoted
 * strings on a single line. It deliberately does not attempt to parse template
 * literals, regular expressions, here-documents, or language-specific grammar.
 */

import { createHash } from "node:crypto";
import { join } from "node:path";
import { classifyFile } from "./language.js";
import { DEFAULT_LIMITS } from "./discovery.js";
import {
  MAX_RELATIVE_PATH_LENGTH,
  compareStrings,
  normalizeRelativePath,
} from "./paths.js";
import { REPOSITORY_ERROR_CODES, RepositoryError } from "./errors.js";
import { createNodeFs } from "./node-fs.js";

export const PROFILE_SCHEMA_VERSION = "1.0.0";

export const PROFILE_DIAGNOSTIC_CODES = Object.freeze({
  INVALID_FILE_RECORD: "PROFILE_INVALID_FILE_RECORD",
  INVALID_PATH: "PROFILE_INVALID_PATH",
  PATH_TOO_LONG: "PROFILE_PATH_TOO_LONG",
  STAT_FAILED: "PROFILE_STAT_FAILED",
  FILE_MISSING: "PROFILE_FILE_MISSING",
  NOT_REGULAR_FILE: "PROFILE_NOT_REGULAR_FILE",
  FILE_TOO_LARGE: "PROFILE_FILE_TOO_LARGE",
  READ_FAILED: "PROFILE_READ_FAILED",
  BINARY_CONTENT: "PROFILE_BINARY_CONTENT",
  SKIPPED_BINARY: "PROFILE_SKIPPED_BINARY",
  SKIPPED_OVERSIZED: "PROFILE_SKIPPED_OVERSIZED",
  UNTERMINATED_BLOCK_COMMENT: "PROFILE_UNTERMINATED_BLOCK_COMMENT",
});

const SEVERITY_RANK = Object.freeze({ error: 0, warning: 1, info: 2 });
const INVALID_PATH_LABEL = "<invalid-path>";

const LINE_COMMENTS = Object.freeze({
  c: Object.freeze(["//"]),
  clojure: Object.freeze([";"]),
  cmake: Object.freeze(["#"]),
  cpp: Object.freeze(["//"]),
  csharp: Object.freeze(["//"]),
  dart: Object.freeze(["//"]),
  dockerfile: Object.freeze(["#"]),
  elixir: Object.freeze(["#"]),
  go: Object.freeze(["//"]),
  haskell: Object.freeze(["--"]),
  java: Object.freeze(["//"]),
  javascript: Object.freeze(["//"]),
  kotlin: Object.freeze(["//"]),
  lua: Object.freeze(["--"]),
  makefile: Object.freeze(["#"]),
  perl: Object.freeze(["#"]),
  php: Object.freeze(["//", "#"]),
  protobuf: Object.freeze(["//"]),
  python: Object.freeze(["#"]),
  r: Object.freeze(["#"]),
  ruby: Object.freeze(["#"]),
  rust: Object.freeze(["//"]),
  scss: Object.freeze(["//"]),
  shell: Object.freeze(["#"]),
  sql: Object.freeze(["--"]),
  svelte: Object.freeze(["//"]),
  swift: Object.freeze(["//"]),
  toml: Object.freeze(["#"]),
  typescript: Object.freeze(["//"]),
  vue: Object.freeze(["//"]),
  yaml: Object.freeze(["#"]),
});

const BLOCK_COMMENTS = Object.freeze({
  c: Object.freeze([Object.freeze({ open: "/*", close: "*/" })]),
  cpp: Object.freeze([Object.freeze({ open: "/*", close: "*/" })]),
  csharp: Object.freeze([Object.freeze({ open: "/*", close: "*/" })]),
  dart: Object.freeze([Object.freeze({ open: "/*", close: "*/" })]),
  go: Object.freeze([Object.freeze({ open: "/*", close: "*/" })]),
  haskell: Object.freeze([Object.freeze({ open: "{-", close: "-}" })]),
  java: Object.freeze([Object.freeze({ open: "/*", close: "*/" })]),
  javascript: Object.freeze([Object.freeze({ open: "/*", close: "*/" })]),
  kotlin: Object.freeze([Object.freeze({ open: "/*", close: "*/" })]),
  lua: Object.freeze([Object.freeze({ open: "--[[", close: "]]" })]),
  markdown: Object.freeze([Object.freeze({ open: "<!--", close: "-->" })]),
  php: Object.freeze([Object.freeze({ open: "/*", close: "*/" })]),
  protobuf: Object.freeze([Object.freeze({ open: "/*", close: "*/" })]),
  rust: Object.freeze([Object.freeze({ open: "/*", close: "*/" })]),
  scss: Object.freeze([Object.freeze({ open: "/*", close: "*/" })]),
  sql: Object.freeze([Object.freeze({ open: "/*", close: "*/" })]),
  svelte: Object.freeze([
    Object.freeze({ open: "<!--", close: "-->" }),
    Object.freeze({ open: "/*", close: "*/" }),
  ]),
  swift: Object.freeze([Object.freeze({ open: "/*", close: "*/" })]),
  typescript: Object.freeze([Object.freeze({ open: "/*", close: "*/" })]),
  vue: Object.freeze([
    Object.freeze({ open: "<!--", close: "-->" }),
    Object.freeze({ open: "/*", close: "*/" }),
  ]),
  xml: Object.freeze([Object.freeze({ open: "<!--", close: "-->" })]),
});

const NESTED_BLOCK_LANGUAGES = Object.freeze(
  new Set(["haskell", "kotlin", "rust", "swift"]),
);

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

function commentProfile(language) {
  const lineComments = LINE_COMMENTS[language] ?? [];
  const blocks = BLOCK_COMMENTS[language] ?? [];
  return {
    lineComments,
    blocks,
    nestedBlocks: NESTED_BLOCK_LANGUAGES.has(language),
  };
}

function skipQuotedString(line, start, quote) {
  let index = start + 1;
  while (index < line.length) {
    const character = line[index];
    if (character === "\\") {
      index += 2;
      continue;
    }
    if (character === quote) return index + 1;
    index += 1;
  }
  return line.length;
}

function classifyLine(line, profile, state) {
  let hasCode = false;
  let sawComment = state.blockDepth > 0;
  let index = 0;

  while (index < line.length) {
    if (state.blockDepth > 0) {
      const block = state.block;
      const closeIndex = line.indexOf(block.close, index);
      if (closeIndex === -1) {
        return { hasCode, sawComment: true };
      }

      if (profile.nestedBlocks) {
        const openIndex = line.indexOf(block.open, index);
        if (openIndex !== -1 && openIndex < closeIndex) {
          state.blockDepth += 1;
          index = openIndex + block.open.length;
          continue;
        }
      }

      state.blockDepth -= 1;
      index = closeIndex + block.close.length;
      if (state.blockDepth === 0) state.block = null;
      sawComment = true;
      continue;
    }

    let matchedBlock = null;
    for (const block of profile.blocks) {
      if (line.startsWith(block.open, index)) {
        matchedBlock = block;
        break;
      }
    }
    if (matchedBlock !== null) {
      state.block = matchedBlock;
      state.blockDepth = 1;
      index += matchedBlock.open.length;
      sawComment = true;
      continue;
    }

    let matchedLineComment = false;
    for (const token of profile.lineComments) {
      if (line.startsWith(token, index)) {
        matchedLineComment = true;
        break;
      }
    }
    if (matchedLineComment) {
      sawComment = true;
      break;
    }

    const character = line[index];
    if (character === '"' || character === "'" || character === "`") {
      index = skipQuotedString(line, index, character);
      hasCode = true;
      continue;
    }

    hasCode = true;
    index += 1;
  }

  return { hasCode, sawComment };
}

function splitLines(text) {
  if (text.length === 0) return [];
  const lines = text.split(/\r\n|\r|\n/);
  if (lines.length > 0 && lines[lines.length - 1] === "") {
    lines.pop();
  }
  return lines;
}

function stripBom(text) {
  return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
}

/**
 * Count total, source, blank, and comment lines in text.
 *
 * A line is a source line when it contains any code or string literal outside a
 * comment. A line is a comment line when it contains only whitespace and/or
 * comment text, including blank-looking lines inside a block comment. A line is
 * blank when it contains only whitespace and no comment. A trailing newline does
 * not create an extra empty line; an empty file has zero lines.
 *
 * @param {string} text
 * @param {string} language
 * @returns {{
 *   total: number,
 *   source: number,
 *   blank: number,
 *   comment: number,
 *   unterminatedBlock: boolean
 * }}
 */
export function countLines(text, language) {
  if (typeof text !== "string") {
    throw new TypeError("countLines expects text to be a string");
  }
  if (typeof language !== "string" || language.length === 0) {
    throw new TypeError("countLines expects a non-empty language string");
  }

  const profile = commentProfile(language);
  const lines = splitLines(stripBom(text));
  const state = { block: null, blockDepth: 0 };
  let source = 0;
  let blank = 0;
  let comment = 0;

  for (const line of lines) {
    const result = classifyLine(line, profile, state);
    if (result.hasCode) {
      source += 1;
    } else if (result.sawComment || line.trim().length > 0) {
      comment += 1;
    } else {
      blank += 1;
    }
  }

  return {
    total: lines.length,
    source,
    blank,
    comment,
    unterminatedBlock: state.blockDepth > 0,
  };
}

function normalizeProfilePath(value) {
  if (typeof value !== "string" || value.length === 0) {
    return {
      error: diagnostic(
        PROFILE_DIAGNOSTIC_CODES.INVALID_PATH,
        "warning",
        "file path must be a non-empty string",
        INVALID_PATH_LABEL,
      ),
    };
  }

  if (value.includes("\u0000")) {
    return {
      error: diagnostic(
        PROFILE_DIAGNOSTIC_CODES.INVALID_PATH,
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
        PROFILE_DIAGNOSTIC_CODES.INVALID_PATH,
        "warning",
        "file path must be repository-relative, not absolute",
        INVALID_PATH_LABEL,
      ),
    };
  }

  if (value.endsWith("/") || value.endsWith("\\")) {
    return {
      error: diagnostic(
        PROFILE_DIAGNOSTIC_CODES.INVALID_PATH,
        "warning",
        "file path must not end with a path separator",
        INVALID_PATH_LABEL,
      ),
    };
  }

  if (value.length > MAX_RELATIVE_PATH_LENGTH) {
    return {
      error: diagnostic(
        PROFILE_DIAGNOSTIC_CODES.PATH_TOO_LONG,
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
        PROFILE_DIAGNOSTIC_CODES.INVALID_PATH,
        "warning",
        "file path contains an invalid path segment",
        INVALID_PATH_LABEL,
      ),
    };
  }

  if (normalized.length === 0) {
    return {
      error: diagnostic(
        PROFILE_DIAGNOSTIC_CODES.INVALID_PATH,
        "warning",
        "file path must name a file, not a directory",
        INVALID_PATH_LABEL,
      ),
    };
  }

  return { path: normalized };
}

function assertFs(fs) {
  if (
    fs === null ||
    typeof fs !== "object" ||
    typeof fs.lstat !== "function" ||
    typeof fs.readFile !== "function"
  ) {
    throw new RepositoryError(
      REPOSITORY_ERROR_CODES.INVALID_CONFIGURATION,
      "fs adapter is missing required methods",
    );
  }
}

function errorCode(error) {
  return error && typeof error.code === "string" ? error.code : "ERROR";
}

function isMissing(error) {
  return error && (error.code === "ENOENT" || error.code === "ENOTDIR");
}

function absolutePath(root, relativePath) {
  return join(root, ...relativePath.split("/"));
}

function copyDiagnostics(value) {
  if (!Array.isArray(value)) return [];
  return value.map((entry) => ({ ...entry }));
}

function sortFileDiagnostics(file) {
  file.diagnostics.sort(compareDiagnostics);
}

function enrichedRecord(raw, path, lines, contentHash, extraDiagnostics) {
  const classification = classifyFile(path);
  const language =
    typeof raw.language === "string" && raw.language.length > 0
      ? raw.language
      : classification.language;
  const extension =
    typeof raw.extension === "string" ? raw.extension : classification.extension;

  const file = {
    ...raw,
    path,
    extension,
    language,
    lines,
    contentHash,
    diagnostics: copyDiagnostics(raw.diagnostics).concat(extraDiagnostics),
  };
  sortFileDiagnostics(file);
  return file;
}

async function profileOne(root, raw, maxFileBytes, fs) {
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) {
    return {
      failed: true,
      diagnostic: diagnostic(
        PROFILE_DIAGNOSTIC_CODES.INVALID_FILE_RECORD,
        "warning",
        "file record must be an object",
        INVALID_PATH_LABEL,
      ),
    };
  }

  const normalized = normalizeProfilePath(raw.path);
  if (normalized.error !== undefined) {
    return { failed: true, diagnostic: normalized.error };
  }
  const path = normalized.path;

  if (raw.isBinary === true) {
    return {
      failed: true,
      file: enrichedRecord(raw, path, null, null, [
        diagnostic(
          PROFILE_DIAGNOSTIC_CODES.SKIPPED_BINARY,
          "warning",
          "file was classified as binary during discovery; line counts are unavailable",
          path,
        ),
      ]),
    };
  }

  if (raw.isOversized === true) {
    return {
      failed: true,
      file: enrichedRecord(raw, path, null, null, [
        diagnostic(
          PROFILE_DIAGNOSTIC_CODES.SKIPPED_OVERSIZED,
          "warning",
          "file was classified as oversized during discovery; line counts are unavailable",
          path,
        ),
      ]),
    };
  }

  const target = absolutePath(root, path);
  let stat;
  try {
    stat = await fs.lstat(target);
  } catch (error) {
    return {
      failed: true,
      file: enrichedRecord(raw, path, null, null, [
        diagnostic(
          isMissing(error)
            ? PROFILE_DIAGNOSTIC_CODES.FILE_MISSING
            : PROFILE_DIAGNOSTIC_CODES.STAT_FAILED,
          "warning",
          isMissing(error)
            ? "file disappeared between discovery and profiling"
            : `file metadata could not be read (${errorCode(error)})`,
          path,
        ),
      ]),
    };
  }

  if (!stat.isFile()) {
    return {
      failed: true,
      file: enrichedRecord(raw, path, null, null, [
        diagnostic(
          PROFILE_DIAGNOSTIC_CODES.NOT_REGULAR_FILE,
          "warning",
          "file is not a regular file; symbolic links are never followed",
          path,
        ),
      ]),
    };
  }

  if (stat.size > maxFileBytes) {
    return {
      failed: true,
      file: enrichedRecord(raw, path, null, null, [
        diagnostic(
          PROFILE_DIAGNOSTIC_CODES.FILE_TOO_LARGE,
          "warning",
          `file exceeds the ${maxFileBytes}-byte profiling limit`,
          path,
        ),
      ]),
    };
  }

  let buffer;
  try {
    buffer = await fs.readFile(target);
  } catch (error) {
    return {
      failed: true,
      file: enrichedRecord(raw, path, null, null, [
        diagnostic(
          PROFILE_DIAGNOSTIC_CODES.READ_FAILED,
          "warning",
          `file content could not be read (${errorCode(error)})`,
          path,
        ),
      ]),
    };
  }

  if (!Buffer.isBuffer(buffer)) {
    buffer = Buffer.from(buffer);
  }

  if (buffer.includes(0)) {
    return {
      failed: true,
      file: enrichedRecord(raw, path, null, null, [
        diagnostic(
          PROFILE_DIAGNOSTIC_CODES.BINARY_CONTENT,
          "warning",
          "file contains a NUL byte and is treated as binary",
          path,
        ),
      ]),
    };
  }

  const contentHash = createHash("sha256").update(buffer).digest("hex");
  const text = buffer.toString("utf8");
  const language =
    typeof raw.language === "string" && raw.language.length > 0
      ? raw.language
      : classifyFile(path).language;
  const counts = countLines(text, language);
  const extraDiagnostics = [];
  if (counts.unterminatedBlock) {
    extraDiagnostics.push(
      diagnostic(
        PROFILE_DIAGNOSTIC_CODES.UNTERMINATED_BLOCK_COMMENT,
        "warning",
        "block comment is not closed before end of file; remaining lines are counted as comments",
        path,
        counts.total > 0 ? counts.total : null,
      ),
    );
  }

  return {
    failed: false,
    file: enrichedRecord(
      raw,
      path,
      {
        total: counts.total,
        source: counts.source,
        blank: counts.blank,
        comment: counts.comment,
      },
      contentHash,
      extraDiagnostics,
    ),
  };
}

/**
 * Enrich discovered file records with line counts and content hashes.
 *
 * @param {object} options
 * @param {string} options.root Absolute repository root used only for file I/O.
 * @param {object[]} options.files Metadata-only records from discovery.
 * @param {object} [options.fs] Filesystem adapter (defaults to `node:fs`).
 * @param {number} [options.maxFileBytes] Profiling size limit.
 * @returns {Promise<{
 *   schemaVersion: string,
 *   files: object[],
 *   counters: object,
 *   configuration: object,
 *   diagnostics: object[]
 * }>}
 */
export async function profileRepositoryLines(options = {}) {
  if (options === null || typeof options !== "object") {
    throw new RepositoryError(
      REPOSITORY_ERROR_CODES.INVALID_CONFIGURATION,
      "options must be an object",
    );
  }

  const {
    root,
    files: input,
    fs = createNodeFs(),
    maxFileBytes = DEFAULT_LIMITS.maxFileBytes,
  } = options;

  if (
    typeof root !== "string" ||
    root.length === 0 ||
    root.includes("\u0000")
  ) {
    throw new RepositoryError(
      REPOSITORY_ERROR_CODES.INVALID_REPOSITORY,
      "repository root must be a non-empty string without null bytes",
    );
  }
  if (!Array.isArray(input)) {
    throw new RepositoryError(
      REPOSITORY_ERROR_CODES.INVALID_CONFIGURATION,
      "files must be an array",
    );
  }
  if (!Number.isSafeInteger(maxFileBytes) || maxFileBytes <= 0) {
    throw new RepositoryError(
      REPOSITORY_ERROR_CODES.INVALID_CONFIGURATION,
      "maxFileBytes must be a positive safe integer",
    );
  }
  assertFs(fs);

  const files = [];
  const diagnostics = [];
  const counters = {
    files: input.length,
    profiled: 0,
    failed: 0,
    total: 0,
    source: 0,
    blank: 0,
    comment: 0,
  };

  for (const raw of input) {
    const result = await profileOne(root, raw, maxFileBytes, fs);
    if (result.failed) {
      counters.failed += 1;
      if (result.diagnostic !== undefined) {
        diagnostics.push(result.diagnostic);
      }
      if (result.file !== undefined) {
        files.push(result.file);
      }
      continue;
    }

    counters.profiled += 1;
    counters.total += result.file.lines.total;
    counters.source += result.file.lines.source;
    counters.blank += result.file.lines.blank;
    counters.comment += result.file.lines.comment;
    files.push(result.file);
  }

  files.sort(
    (a, b) =>
      compareStrings(a.path, b.path) ||
      compareStrings(a.language ?? "", b.language ?? "") ||
      compareStrings(a.extension ?? "", b.extension ?? "") ||
      (a.sizeBytes ?? 0) - (b.sizeBytes ?? 0) ||
      compareStrings(a.contentHash ?? "", b.contentHash ?? "") ||
      compareStrings(JSON.stringify(a), JSON.stringify(b)),
  );
  diagnostics.sort(compareDiagnostics);

  return {
    schemaVersion: PROFILE_SCHEMA_VERSION,
    files,
    counters,
    configuration: { maxFileBytes },
    diagnostics,
  };
}