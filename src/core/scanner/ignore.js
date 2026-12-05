/**
 * Deterministic gitignore-subset matcher.
 *
 * Supported syntax:
 *   - blank lines and `#` comments;
 *   - `!` negation and `\!` / `\#` escapes;
 *   - trailing `/` for directory-only patterns;
 *   - leading `/` or an interior `/` to anchor a pattern to its source
 *     directory;
 *   - `*`, `?`, `**`, and POSIX character classes;
 *   - the last matching rule wins.
 *
 * Deliberately unsupported: global excludes, `core.excludesFile`, and
 * re-inclusion of a file whose parent directory was pruned. The walker never
 * descends into an ignored directory, which matches Git's observable behavior
 * for tracked and untracked paths.
 */

import {
  baseName,
  compareStrings,
  normalizeRelativePath,
  relativeToBase,
} from "./paths.js";

/** Maximum accepted pattern length. Longer patterns are reported and skipped. */
export const MAX_IGNORE_PATTERN_LENGTH = 4096;

export const IGNORE_DIAGNOSTIC_CODES = Object.freeze({
  INVALID_PATTERN: "INVALID_IGNORE_PATTERN",
  PATTERN_TOO_LONG: "IGNORE_PATTERN_TOO_LONG",
});

function escapeRegexCharacter(character) {
  return /[\\^$.*+?()[\]{}|]/.test(character)
    ? `\\${character}`
    : character;
}

function trailingBackslashCount(value, end) {
  let count = 0;
  let index = end;
  while (index > 0 && value[index - 1] === "\\") {
    count += 1;
    index -= 1;
  }
  return count;
}

function stripUnescapedTrailingSpaces(value) {
  let end = value.length;
  while (end > 0 && value[end - 1] === " ") {
    if (trailingBackslashCount(value, end - 1) % 2 === 1) break;
    end -= 1;
  }
  return value.slice(0, end);
}

function translatePattern(pattern) {
  let source = "";
  const diagnostics = [];

  for (let index = 0; index < pattern.length; index += 1) {
    const character = pattern[index];

    if (character === "*") {
      let end = index;
      while (pattern[end] === "*") end += 1;
      const count = end - index;
      const previousIsSlash = index === 0 || pattern[index - 1] === "/";
      const nextIsSlash = pattern[end] === "/";

      if (count >= 2 && previousIsSlash && nextIsSlash) {
        source += "(?:.*/)?";
        index = end;
      } else if (count >= 2 && end === pattern.length) {
        // A trailing `/**` matches everything inside the directory.
        source += ".*";
        index = end - 1;
      } else if (count >= 2) {
        // Consecutive asterisks that are not bounded by slashes behave like a
        // regular `*`: they never cross a directory separator.
        source += "[^/]*";
        index = end - 1;
      } else {
        source += "[^/]*";
        index = end - 1;
      }
      continue;
    }

    if (character === "?") {
      source += "[^/]";
      continue;
    }

    if (character === "[") {
      let end = index + 1;
      let negated = false;
      if (pattern[end] === "!" || pattern[end] === "^") {
        negated = true;
        end += 1;
      }

      let body = "";
      let closed = false;
      if (pattern[end] === "]") {
        body += "\\]";
        end += 1;
      }

      while (end < pattern.length) {
        const classCharacter = pattern[end];
        if (classCharacter === "]") {
          closed = true;
          break;
        }
        if (classCharacter === "\\") {
          if (end + 1 < pattern.length) {
            body += `\\${pattern[end + 1]}`;
            end += 2;
            continue;
          }
          body += "\\\\";
          end += 1;
          continue;
        }
        body += classCharacter === "[" ? "\\[" : classCharacter;
        end += 1;
      }

      if (!closed) {
        diagnostics.push("unterminated character class");
        source += "\\[";
        continue;
      }

      source += `[${negated ? "^" : ""}${body}]`;
      index = end;
      continue;
    }

    if (character === "\\") {
      if (index + 1 < pattern.length) {
        source += escapeRegexCharacter(pattern[index + 1]);
        index += 1;
      } else {
        source += "\\\\";
      }
      continue;
    }

    source += escapeRegexCharacter(character);
  }

  return { source, diagnostics };
}

function createDiagnostic(code, message, source, line, extra = {}) {
  return {
    code,
    severity: "warning",
    message,
    file: source,
    line,
    ...extra,
  };
}

/**
 * Compile one ignore source (a `.gitignore` file or the built-in policy).
 *
 * @param {{ source: string, baseDir?: string, content: string }} input
 * @returns {{ rules: object[], diagnostics: object[] }}
 */
export function parseIgnoreSource({ source, baseDir = "", content }) {
  if (typeof source !== "string" || source.length === 0) {
    throw new TypeError("parseIgnoreSource expects a source label");
  }
  if (typeof content !== "string") {
    throw new TypeError("parseIgnoreSource expects string content");
  }

  const normalizedBase = normalizeRelativePath(baseDir);
  const rules = [];
  const diagnostics = [];
  const lines = content.split(/\r?\n/);

  for (let index = 0; index < lines.length; index += 1) {
    const lineNumber = index + 1;
    let line = lines[index];

    if (line.length > MAX_IGNORE_PATTERN_LENGTH) {
      diagnostics.push(
        createDiagnostic(
          IGNORE_DIAGNOSTIC_CODES.PATTERN_TOO_LONG,
          `ignore pattern exceeds ${MAX_IGNORE_PATTERN_LENGTH} characters and was skipped`,
          source,
          lineNumber,
        ),
      );
      continue;
    }

    line = stripUnescapedTrailingSpaces(line);
    if (line === "") continue;

    let escapedLeading = false;
    if (line.startsWith("\\#") || line.startsWith("\\!")) {
      line = line.slice(1);
      escapedLeading = true;
    } else if (line.startsWith("#")) {
      continue;
    }

    let negated = false;
    if (!escapedLeading && line.startsWith("!")) {
      negated = true;
      line = line.slice(1);
    }

    if (line === "") continue;

    let directoryOnly = false;
    if (line.endsWith("/") && !line.endsWith("\\/")) {
      directoryOnly = true;
      line = line.slice(0, -1);
    }

    if (line === "") continue;

    let anchored = false;
    if (line.startsWith("/")) {
      anchored = true;
      line = line.slice(1);
    } else if (line.includes("/")) {
      anchored = true;
    }

    if (line === "") continue;

    const translated = translatePattern(line);
    for (const reason of translated.diagnostics) {
      diagnostics.push(
        createDiagnostic(
          IGNORE_DIAGNOSTIC_CODES.INVALID_PATTERN,
          `ignore pattern is not fully supported: ${reason}`,
          source,
          lineNumber,
        ),
      );
    }

    let regex;
    try {
      regex = new RegExp(`^${translated.source}$`, "u");
    } catch {
      diagnostics.push(
        createDiagnostic(
          IGNORE_DIAGNOSTIC_CODES.INVALID_PATTERN,
          "ignore pattern could not be compiled and was skipped",
          source,
          lineNumber,
        ),
      );
      continue;
    }

    rules.push({
      source,
      line: lineNumber,
      baseDir: normalizedBase,
      pattern: line,
      negated,
      directoryOnly,
      anchored,
      regex,
    });
  }

  return { rules, diagnostics };
}

/**
 * Immutable matcher over an ordered rule list. Later rules override earlier
 * rules, matching Git's last-match-wins behavior.
 */
export class IgnoreMatcher {
  /** @param {object[]} rules */
  constructor(rules) {
    if (!Array.isArray(rules)) {
      throw new TypeError("IgnoreMatcher expects an array of rules");
    }
    this.rules = Object.freeze([...rules]);
  }

  /**
   * @param {string} relativePath
   * @param {boolean} isDirectory
   * @returns {{ ignored: boolean, rule: object | null }}
   */
  match(relativePath, isDirectory) {
    const normalized = normalizeRelativePath(relativePath);
    let matched = null;

    for (const rule of this.rules) {
      if (rule.directoryOnly && !isDirectory) continue;

      let subject;
      if (rule.anchored) {
        subject = relativeToBase(normalized, rule.baseDir);
        if (subject === null) continue;
      } else {
        const relative = relativeToBase(normalized, rule.baseDir);
        if (relative === null) continue;
        subject = baseName(relative);
      }

      if (rule.regex.test(subject)) {
        matched = rule;
      }
    }

    if (matched === null) return { ignored: false, rule: null };
    return { ignored: !matched.negated, rule: matched };
  }

  /**
   * @param {string} relativePath
   * @param {boolean} isDirectory
   * @returns {boolean}
   */
  isIgnored(relativePath, isDirectory) {
    return this.match(relativePath, isDirectory).ignored;
  }
}

/**
 * Build a matcher from an ordered list of ignore sources.
 *
 * @param {{ source: string, baseDir?: string, content: string }[]} sources
 * @returns {{ matcher: IgnoreMatcher, diagnostics: object[] }}
 */
export function createIgnoreMatcher(sources) {
  if (!Array.isArray(sources)) {
    throw new TypeError("createIgnoreMatcher expects an array of sources");
  }

  const rules = [];
  const diagnostics = [];

  for (const source of sources) {
    const parsed = parseIgnoreSource(source);
    rules.push(...parsed.rules);
    diagnostics.push(...parsed.diagnostics);
  }

  diagnostics.sort(
    (a, b) =>
      compareStrings(a.code, b.code) ||
      compareStrings(a.file ?? "", b.file ?? "") ||
      (a.line ?? 0) - (b.line ?? 0) ||
      compareStrings(a.message, b.message),
  );

  return { matcher: new IgnoreMatcher(rules), diagnostics };
}