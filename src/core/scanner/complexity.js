/**
 * Deterministic complexity proxy.
 *
 * The complexity proxy is a heuristic, not a true cyclomatic complexity
 * calculation. It operates on line-oriented text using language-specific
 * branch keywords and brace/indentation tracking to estimate nesting depth.
 *
 * Limitations (explicit and documented):
 * - Does not parse language grammar; operates on lexical tokens only.
 * - Does not handle ternary operators, short-circuit operators, or
 *   implicit branches (e.g., `&&`/`||` chains) as separate branches.
 * - Does not account for exception handling (try/catch/finally) in languages
 *   where it affects control flow.
 * - Nesting depth is tracked via braces `{}` and indentation for languages
 *   that use significant indentation (Python). It does not track `do/while`,
 *   `switch/case`, or label nesting.
 * - Comment and string masking is best-effort; complex nested strings or
 *   template literals may be misclassified.
 * - The proxy is language-sensitive; unsupported languages fall back to a
 *   generic brace/keyword set.
 * - The score is a dimensionless proxy value, not a cyclomatic complexity
 *   number. It should not be compared across languages or treated as a
 *   precise defect predictor.
 *
 * Formula (version 1.0.0):
 *   branchCount = total occurrences of branch keywords outside comments/strings
 *   maxNestingDepth = maximum brace/indentation nesting level encountered
 *   score = branchCount + maxNestingDepth * 0.1
 *
 * The weighting (0.1 for nesting) keeps branch count as the dominant factor
 * while still surfacing deeply nested code. Both components are reported
 * separately so consumers can apply their own weighting.
 *
 * The formula version is emitted with every result so that changes to the
 * algorithm are detectable and reproducible.
 */

import { baseName, normalizeRelativePath, compareStrings, absolutePath } from "./paths.js";
import { classifyFile } from "./language.js";

export const COMPLEXITY_SCHEMA_VERSION = "1.0.0";
export const COMPLEXITY_FORMULA_VERSION = "1.0.0";

export const COMPLEXITY_DIAGNOSTIC_CODES = Object.freeze({
  INVALID_FILE_RECORD: "COMPLEXITY_INVALID_FILE_RECORD",
  INVALID_PATH: "COMPLEXITY_INVALID_PATH",
  PATH_TOO_LONG: "COMPLEXITY_PATH_TOO_LONG",
  EMPTY_CONTENT: "COMPLEXITY_EMPTY_CONTENT",
});

const SEVERITY_RANK = Object.freeze({ error: 0, warning: 1, info: 2 });

const INVALID_PATH_LABEL = "<invalid-path>";

/**
 * Branch keywords by language. These are control-flow constructs that
 * typically increase cyclomatic complexity. The list is intentionally
 * conservative; it does not include ternary `? :`, `||`/`&&`, or
 * comprehension clauses.
 */
const BRANCH_KEYWORDS = Object.freeze({
  c: Object.freeze([
    "if",
    "else",
    "for",
    "while",
    "do",
    "switch",
    "case",
    "default",
    "catch",
    "finally",
  ]),
  cpp: Object.freeze([
    "if",
    "else",
    "for",
    "while",
    "do",
    "switch",
    "case",
    "default",
    "catch",
    "finally",
    "try",
  ]),
  csharp: Object.freeze([
    "if",
    "else",
    "for",
    "foreach",
    "while",
    "do",
    "switch",
    "case",
    "default",
    "catch",
    "finally",
    "try",
    "lock",
    "using",
  ]),
  dart: Object.freeze([
    "if",
    "else",
    "for",
    "while",
    "do",
    "switch",
    "case",
    "default",
    "catch",
    "finally",
    "try",
  ]),
  go: Object.freeze([
    "if",
    "else",
    "for",
    "switch",
    "case",
    "default",
    "select",
    "defer",
  ]),
  haskell: Object.freeze([
    "if",
    "then",
    "else",
    "case",
    "of",
    "do",
    "let",
    "where",
  ]),
  java: Object.freeze([
    "if",
    "else",
    "for",
    "while",
    "do",
    "switch",
    "case",
    "default",
    "catch",
    "finally",
    "try",
    "synchronized",
  ]),
  javascript: Object.freeze([
    "if",
    "else",
    "for",
    "while",
    "do",
    "switch",
    "case",
    "default",
    "catch",
    "finally",
    "try",
    "with",
  ]),
  kotlin: Object.freeze([
    "if",
    "else",
    "for",
    "while",
    "do",
    "when",
    "catch",
    "finally",
    "try",
  ]),
  lua: Object.freeze(["if", "else", "elseif", "for", "while", "repeat", "until"]),
  php: Object.freeze([
    "if",
    "else",
    "elseif",
    "for",
    "foreach",
    "while",
    "do",
    "switch",
    "case",
    "default",
    "catch",
    "finally",
    "try",
  ]),
  python: Object.freeze([
    "if",
    "elif",
    "else",
    "for",
    "while",
    "try",
    "except",
    "finally",
    "with",
    "match",
    "case",
  ]),
  rust: Object.freeze([
    "if",
    "else",
    "for",
    "while",
    "loop",
    "match",
    "catch",
  ]),
  swift: Object.freeze([
    "if",
    "else",
    "for",
    "while",
    "repeat",
    "switch",
    "case",
    "default",
    "catch",
    "try",
    "defer",
    "guard",
  ]),
  typescript: Object.freeze([
    "if",
    "else",
    "for",
    "while",
    "do",
    "switch",
    "case",
    "default",
    "catch",
    "finally",
    "try",
  ]),
});

/**
 * Languages that use significant indentation for nesting (Python).
 * For these languages, we track indentation level instead of braces.
 */
const INDENTATION_LANGUAGES = Object.freeze(new Set(["python"]));

/**
 * Braces used for nesting tracking.
 */
const OPEN_BRACE = "{";
const CLOSE_BRACE = "}";

/**
 * Line comment tokens by language (reused from profile for masking).
 */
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

/**
 * Block comment pairs by language (reused from profile for masking).
 */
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

function stripBom(text) {
  return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
}

/**
 * Mask comments and string literals in a line, returning a version where
 * comment and string content is replaced with spaces. This allows keyword
 * counting to avoid false positives inside comments and strings.
 *
 * @param {string} line
 * @param {object} profile
 * @param {object} state - mutable state for block comments across lines
 * @returns {string}
 */
function maskCommentsAndStrings(line, profile, state) {
  let result = "";
  let index = 0;

  while (index < line.length) {
    if (state.blockDepth > 0) {
      const block = state.block;
      const closeIndex = line.indexOf(block.close, index);
      if (closeIndex === -1) {
        // Rest of line is inside block comment
        result += " ".repeat(line.length - index);
        return result;
      }

      if (profile.nestedBlocks) {
        const openIndex = line.indexOf(block.open, index);
        if (openIndex !== -1 && openIndex < closeIndex) {
          state.blockDepth += 1;
          result += " ".repeat(openIndex - index + block.open.length);
          index = openIndex + block.open.length;
          continue;
        }
      }

      state.blockDepth -= 1;
      result += " ".repeat(closeIndex - index + block.close.length);
      index = closeIndex + block.close.length;
      if (state.blockDepth === 0) state.block = null;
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
      result += " ".repeat(matchedBlock.open.length);
      index += matchedBlock.open.length;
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
      result += " ".repeat(line.length - index);
      return result;
    }

    const character = line[index];
    if (character === '"' || character === "'" || character === "`") {
      const end = skipQuotedString(line, index, character);
      result += " ".repeat(end - index);
      index = end;
      continue;
    }

    result += line[index];
    index += 1;
  }

  return result;
}

/**
 * Count branch keywords in a masked line using word-boundary matching.
 *
 * @param {string} maskedLine
 * @param {string[]} keywords
 * @returns {number}
 */
function countBranchKeywords(maskedLine, keywords) {
  let count = 0;
  for (const keyword of keywords) {
    // Match keyword as whole word: preceded/followed by non-word char or boundary
    const regex = new RegExp(`\\b${keyword}\\b`, "g");
    const matches = maskedLine.match(regex);
    if (matches) count += matches.length;
  }
  return count;
}

/**
 * Track nesting depth from braces in a masked line.
 *
 * @param {string} maskedLine
 * @param {number} currentDepth
 * @returns {{ depth: number, maxDepth: number }}
 */
function trackBraceDepth(maskedLine, currentDepth) {
  let depth = currentDepth;
  let maxDepth = currentDepth;
  for (const char of maskedLine) {
    if (char === OPEN_BRACE) {
      depth += 1;
      if (depth > maxDepth) maxDepth = depth;
    } else if (char === CLOSE_BRACE) {
      depth = Math.max(0, depth - 1);
    }
  }
  return { depth, maxDepth };
}

/**
 * Track nesting depth from indentation (for Python-like languages).
 *
 * @param {string} line
 * @param {number} currentDepth
 * @returns {{ depth: number, maxDepth: number }}
 */
function trackIndentationDepth(line, currentDepth) {
  // Count leading spaces (tabs are treated as 8 spaces for consistency)
  let indent = 0;
  for (const char of line) {
    if (char === " ") indent += 1;
    else if (char === "\t") indent += 8;
    else break;
  }
  // Each 4 spaces = 1 nesting level (PEP 8 convention)
  const newDepth = Math.floor(indent / 4);
  // Only increase depth on dedent-after-indent patterns typical of Python
  // We track the maximum depth seen
  let maxDepth = currentDepth;
  if (newDepth > currentDepth) {
    maxDepth = newDepth;
  }
  return { depth: newDepth, maxDepth };
}

/**
 * Compute complexity for a single file's content.
 *
 * @param {string} text - File content (UTF-8, BOM already stripped)
 * @param {string} language - Language identifier
 * @returns {{
 *   branchCount: number,
 *   maxNestingDepth: number,
 *   score: number,
 *   formulaVersion: string
 * }}
 */
export function computeComplexity(text, language) {
  if (typeof text !== "string") {
    throw new TypeError("computeComplexity expects text to be a string");
  }
  if (typeof language !== "string" || language.length === 0) {
    throw new TypeError("computeComplexity expects a non-empty language string");
  }

  const profile = commentProfile(language);
  const keywords = BRANCH_KEYWORDS[language] ?? BRANCH_KEYWORDS.javascript;
  const useIndentation = INDENTATION_LANGUAGES.has(language);

  const lines = text.split(/\r\n|\r|\n/);
  const state = { block: null, blockDepth: 0 };
  let branchCount = 0;
  let maxNestingDepth = 0;
  let currentBraceDepth = 0;
  let currentIndentDepth = 0;

  for (const line of lines) {
    // Mask comments and strings
    const masked = maskCommentsAndStrings(line, profile, state);

    // Count branch keywords in masked line
    branchCount += countBranchKeywords(masked, keywords);

    // Track nesting depth
    if (useIndentation) {
      const { depth, maxDepth } = trackIndentationDepth(
        line, // Use original line for indentation
        currentIndentDepth,
      );
      currentIndentDepth = depth;
      if (maxDepth > maxNestingDepth) maxNestingDepth = maxDepth;
    } else {
      const { depth, maxDepth } = trackBraceDepth(masked, currentBraceDepth);
      currentBraceDepth = depth;
      if (maxDepth > maxNestingDepth) maxNestingDepth = maxDepth;
    }
  }

  // Score: branch count + 0.1 * max nesting depth
  // Rounded to 1 decimal place for determinism
  const score = Math.round((branchCount + maxNestingDepth * 0.1) * 10) / 10;

  return {
    branchCount,
    maxNestingDepth,
    score,
    formulaVersion: COMPLEXITY_FORMULA_VERSION,
  };
}

function normalizeComplexityPath(value) {
  if (typeof value !== "string" || value.length === 0) {
    return {
      error: diagnostic(
        COMPLEXITY_DIAGNOSTIC_CODES.INVALID_PATH,
        "warning",
        "file path must be a non-empty string",
        INVALID_PATH_LABEL,
      ),
    };
  }

  if (value.includes("\u0000")) {
    return {
      error: diagnostic(
        COMPLEXITY_DIAGNOSTIC_CODES.INVALID_PATH,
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
        COMPLEXITY_DIAGNOSTIC_CODES.INVALID_PATH,
        "warning",
        "file path must be repository-relative, not absolute",
        INVALID_PATH_LABEL,
      ),
    };
  }

  if (value.endsWith("/") || value.endsWith("\\")) {
    return {
      error: diagnostic(
        COMPLEXITY_DIAGNOSTIC_CODES.INVALID_PATH,
        "warning",
        "file path must not end with a path separator",
        INVALID_PATH_LABEL,
      ),
    };
  }

  if (value.length > 4096) {
    return {
      error: diagnostic(
        COMPLEXITY_DIAGNOSTIC_CODES.PATH_TOO_LONG,
        "warning",
        "file path exceeds 4096 characters",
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
        COMPLEXITY_DIAGNOSTIC_CODES.INVALID_PATH,
        "warning",
        "file path contains an invalid path segment",
        INVALID_PATH_LABEL,
      ),
    };
  }

  if (normalized.length === 0) {
    return {
      error: diagnostic(
        COMPLEXITY_DIAGNOSTIC_CODES.INVALID_PATH,
        "warning",
        "file path must name a file, not a directory",
        INVALID_PATH_LABEL,
      ),
    };
  }

  return { path: normalized };
}

function copyDiagnostics(value) {
  if (!Array.isArray(value)) return [];
  return value.map((entry) => ({ ...entry }));
}

function sortFileDiagnostics(file) {
  file.diagnostics.sort(compareDiagnostics);
}

function enrichedRecord(raw, path, complexity, extraDiagnostics) {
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
    complexity,
    diagnostics: copyDiagnostics(raw.diagnostics).concat(extraDiagnostics),
  };
  sortFileDiagnostics(file);
  return file;
}

/**
 * Enrich profiled file records with complexity metrics.
 *
 * @param {object} options
 * @param {string} options.root Absolute repository root used only for file I/O.
 * @param {object[]} options.files Profiled records from profileRepositoryLines.
 * @param {object} [options.fs] Filesystem adapter (defaults to node:fs).
 * @returns {Promise<{
 *   schemaVersion: string,
 *   files: object[],
 *   counters: object,
 *   configuration: object,
 *   diagnostics: object[]
 * }>}
 */
export async function profileRepositoryComplexity(options = {}) {
  if (options === null || typeof options !== "object") {
    throw new TypeError("options must be an object");
  }

  const { root, files: input, fs } = options;

  if (
    typeof root !== "string" ||
    root.length === 0 ||
    root.includes("\u0000")
  ) {
    throw new TypeError(
      "repository root must be a non-empty string without null bytes",
    );
  }
  if (!Array.isArray(input)) {
    throw new TypeError("files must be an array");
  }

  // Default to node:fs if not provided
  const { createNodeFs } = await import("./node-fs.js");
  const fileSystem = fs ?? createNodeFs();

  if (
    fileSystem === null ||
    typeof fileSystem !== "object" ||
    typeof fileSystem.readFile !== "function"
  ) {
    throw new TypeError("fs adapter is missing required methods");
  }

  const files = [];
  const diagnostics = [];
  const counters = {
    files: input.length,
    profiled: 0,
    failed: 0,
  };

  for (const raw of input) {
    if (raw === null || typeof raw !== "object" || Array.isArray(raw)) {
      diagnostics.push(
        diagnostic(
          COMPLEXITY_DIAGNOSTIC_CODES.INVALID_FILE_RECORD,
          "warning",
          "file record must be an object",
          INVALID_PATH_LABEL,
        ),
      );
      counters.failed += 1;
      continue;
    }

    const normalized = normalizeComplexityPath(raw.path);
    if (normalized.error !== undefined) {
      diagnostics.push(normalized.error);
      counters.failed += 1;
      continue;
    }
    const path = normalized.path;

    // Skip files that already failed profiling (null lines/contentHash)
    if (raw.lines === null || raw.contentHash === null) {
      const file = enrichedRecord(raw, path, null, [
        diagnostic(
          "COMPLEXITY_SKIPPED",
          "warning",
          "file was not successfully profiled; complexity is unavailable",
          path,
        ),
      ]);
      files.push(file);
      counters.failed += 1;
      continue;
    }

    let buffer;
    try {
      const target = absolutePath(root, path);
      buffer = await fileSystem.readFile(target);
    } catch {
      const file = enrichedRecord(raw, path, null, [
        diagnostic(
          "COMPLEXITY_READ_FAILED",
          "warning",
          "file content could not be read for complexity analysis",
          path,
        ),
      ]);
      files.push(file);
      counters.failed += 1;
      continue;
    }

    if (!Buffer.isBuffer(buffer)) {
      buffer = Buffer.from(buffer);
    }

    const text = buffer.toString("utf8");
    if (text.length === 0) {
      const zeroComplexity = {
        branchCount: 0,
        maxNestingDepth: 0,
        score: 0,
        formulaVersion: COMPLEXITY_FORMULA_VERSION,
      };
      const file = enrichedRecord(raw, path, zeroComplexity, [
        diagnostic(
          COMPLEXITY_DIAGNOSTIC_CODES.EMPTY_CONTENT,
          "info",
          "file is empty; complexity is zero",
          path,
        ),
      ]);
      files.push(file);
      counters.profiled += 1;
      continue;
    }

    const language =
      typeof raw.language === "string" && raw.language.length > 0
        ? raw.language
        : classifyFile(path).language;

    const complexity = computeComplexity(text, language);
    const file = enrichedRecord(raw, path, complexity, []);
    files.push(file);
    counters.profiled += 1;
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
    schemaVersion: COMPLEXITY_SCHEMA_VERSION,
    files,
    counters,
    configuration: {},
    diagnostics,
  };
}