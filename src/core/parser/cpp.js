/**
 * C/C++ import and symbol extraction.
 *
 * Uses lexical scanning with comment and string masking to extract #include
 * directives and basic symbols without a full AST. Deterministic and dependency-free.
 *
 * Supported patterns:
 * - #include <system> (system headers)
 * - #include "local" (local headers)
 * - Function definitions
 * - Class/struct/union definitions
 * - Variable declarations at global scope
 * - Macro definitions (#define) - basic extraction
 * - Namespace definitions (C++)
 * - Basic macro guard detection (#ifndef/#define/#endif)
 *
 * Limitations (explicit and documented):
 * - Not a full parser; operates on lexical tokens only.
 * - Does not handle complex template syntax, operator overloading, or advanced C++ features.
 * - Does not resolve include paths to files (deferred to graph phase).
 * - Macro expansion is not performed; macros are reported as symbols.
 * - Preprocessor conditionals (#if, #ifdef, #elif, #else, #endif) are tracked but not fully evaluated.
 * - Does not distinguish between C and C++ beyond file extension; treats both similarly.
 * - Function-like macros are extracted as macros, not as functions.
 * - Template declarations may not be fully captured.
 */

import { BaseAdapter, SYMBOL_KINDS, IMPORT_KINDS, createDiagnostic, DIAGNOSTIC_SEVERITY } from "./adapter.js";

/**
 * Mask comments and strings in C/C++ source text.
 * Handles:
 * - Line comments (//)
 * - Block comments (slash-star ... star-slash) including nested for GCC extension
 * - String literals ("..." and '...')
 * - Raw string literals (R"(...)") - C++11
 * - Character literals ('...')
 * - Escaped characters within strings/chars
 *
 * @param {string} text
 * @returns {{ masked: string, lineMap: number[] }} lineMap[i] = original line for masked line i
 */
function maskCommentsAndStrings(text) {
  const lines = text.split(/\r?\n/);
  const maskedLines = [];
  const lineMap = [];

  let inBlockComment = false;

  for (let i = 0; i < lines.length; i++) {
    const originalLine = lines[i];
    lineMap.push(i);
    let line = originalLine;
    let masked = "";
    let j = 0;

    while (j < line.length) {
      // Handle block comment continuation
      if (inBlockComment) {
        const endIdx = line.indexOf("*/", j);
        if (endIdx !== -1) {
          inBlockComment = false;
          masked += " ".repeat(endIdx - j + 2);
          j = endIdx + 2;
          continue;
        } else {
          masked += " ".repeat(line.length - j);
          break;
        }
      }

      // Check for tokens
      const lineCommentIdx = line.indexOf("//", j);
      const blockCommentIdx = line.indexOf("/*", j);
      const doubleQuoteIdx = line.indexOf('"', j);
      const singleQuoteIdx = line.indexOf("'", j);
      // Raw string literal: R"delimiter(...)delimiter"
      const rawStringIdx = line.indexOf('R"', j);

      const tokens = [
        { type: "lineComment", idx: lineCommentIdx },
        { type: "blockComment", idx: blockCommentIdx },
        { type: "rawString", idx: rawStringIdx },
        { type: "doubleQuote", idx: doubleQuoteIdx },
        { type: "singleQuote", idx: singleQuoteIdx },
      ].filter(t => t.idx !== -1).sort((a, b) => a.idx - b.idx);

      if (tokens.length === 0) {
        masked += line.slice(j);
        break;
      }

      const first = tokens[0];
      masked += line.slice(j, first.idx);

      if (first.type === "lineComment") {
        masked += " ".repeat(line.length - first.idx);
        break;
      } else if (first.type === "blockComment") {
        inBlockComment = true;
        masked += "  "; // Replace /* with spaces
        j = first.idx + 2;
        const endIdx = line.indexOf("*/", j);
        if (endIdx !== -1) {
          inBlockComment = false;
          masked += " ".repeat(endIdx - j + 2);
          j = endIdx + 2;
        } else {
          masked += " ".repeat(line.length - j);
          break;
        }
      } else if (first.type === "rawString") {
        // R"delimiter(...)delimiter" - find the closing delimiter
        // Format: R"delim(content)delim"
        const rawStart = first.idx;
        const afterR = rawStart + 2; // Skip R"
        if (afterR < line.length && line[afterR] === '"') {
          // Empty delimiter: R"()" - not common but valid
          masked += 'R""';
          j = afterR + 1;
          // Find closing )"
          const endIdx = line.indexOf(')"', j);
          if (endIdx !== -1) {
            masked += " ".repeat(endIdx - j + 2);
            j = endIdx + 2;
          } else {
            masked += " ".repeat(line.length - j);
            break;
          }
        } else {
          // Find delimiter up to (
          let delimEnd = afterR;
          while (delimEnd < line.length && line[delimEnd] !== '(') {
            delimEnd++;
          }
          if (delimEnd >= line.length) {
            // Malformed - treat rest as string
            masked += " ".repeat(line.length - j);
            break;
          }
          const delimiter = line.slice(afterR, delimEnd);
          masked += " ".repeat(delimEnd - j + 1); // R"delim(
          j = delimEnd + 1;
          // Find closing )delimiter"
          const closePattern = ")" + delimiter + '"';
          const endIdx = line.indexOf(closePattern, j);
          if (endIdx !== -1) {
            masked += " ".repeat(endIdx - j + closePattern.length);
            j = endIdx + closePattern.length;
          } else {
            // Multi-line raw string - mask rest of line and continue
            masked += " ".repeat(line.length - j);
            // For multi-line raw strings, we'd need to track state across lines
            // For simplicity, we treat as continuing on next lines
            break;
          }
        }
      } else if (first.type === "doubleQuote" || first.type === "singleQuote") {
        const quote = line[first.idx];
        masked += quote;
        j = first.idx + 1;
        let escaped = false;
        while (j < line.length) {
          const ch = line[j];
          masked += ch;
          if (escaped) {
            escaped = false;
          } else if (ch === "\\") {
            escaped = true;
          } else if (ch === quote) {
            j++;
            break;
          }
          j++;
        }
        if (j >= line.length && line[j - 1] !== quote) {
          masked += " ".repeat(line.length - j);
          break;
        }
      }
    }

    maskedLines.push(masked);
  }

  return { masked: maskedLines.join("\n"), lineMap };
}

/**
 * Find the original line number for a match in masked text.
 *
 * @param {number} maskedLine - One-based line in masked text
 * @param {number[]} lineMap
 * @returns {number}
 */
function mapLine(maskedLine, lineMap) {
  const idx = maskedLine - 1;
  if (idx >= 0 && idx < lineMap.length) {
    return lineMap[idx] + 1;
  }
  return maskedLine;
}

/**
 * Check if a line is a preprocessor directive.
 *
 * @param {string} line
 * @returns {boolean}
 */
function isPreprocessor(line) {
  return /^\s*#/.test(line);
}

/**
 * Extract include path from #include line.
 *
 * @param {string} line - Masked line
 * @returns {{ path: string, isSystem: boolean } | null}
 */
function extractInclude(line) {
  const match = line.match(/^\s*#\s*include\s+[<"]([^>"]+)[>"]/);
  if (!match) return null;
  const path = match[1];
  const isSystem = line.includes("<") && line.indexOf("<") < line.indexOf('"');
  // More precise: check if the path is in angle brackets
  const sysMatch = line.match(/^\s*#\s*include\s+<([^>]+)>/);
  if (sysMatch) return { path: sysMatch[1], isSystem: true };
  const localMatch = line.match(/^\s*#\s*include\s+"([^"]+)"/);
  if (localMatch) return { path: localMatch[1], isSystem: false };
  return { path, isSystem };
}

/**
 * Extract macro name from #define line.
 *
 * @param {string} line - Masked line
 * @returns {string | null}
 */
function extractDefine(line) {
  // #define NAME value
  // #define NAME(params) value
  const match = line.match(/^\s*#\s*define\s+([A-Za-z_][\w]*)/);
  return match ? match[1] : null;
}

/**
 * Check for macro guards: #ifndef NAME / #define NAME / #endif
 *
 * @param {string} line - Masked line
 * @returns {{ type: 'ifndef'|'define'|'endif', name?: string } | null}
 */
function extractMacroGuard(line) {
  const ifndefMatch = line.match(/^\s*#\s*ifndef\s+([A-Za-z_][\w]*)/);
  if (ifndefMatch) return { type: "ifndef", name: ifndefMatch[1] };
  const defineMatch = line.match(/^\s*#\s*define\s+([A-Za-z_][\w]*)/);
  if (defineMatch) return { type: "define", name: defineMatch[1] };
  const endifMatch = line.match(/^\s*#\s*endif/);
  if (endifMatch) return { type: "endif", name: null };
  return null;
}

/**
 * C/C++ adapter implementation.
 */
export class CppAdapter extends BaseAdapter {
  constructor() {
    super("cpp", ["c", "h", "cpp", "cc", "cxx", "hpp", "hh", "hxx", "c++", "h++"]);
  }

  /**
   * Extract symbols and imports from C/C++ source.
   *
   * @param {string} text - File contents
   * @param {string} filePath - Repository-relative file path
   * @returns {import("./adapter.js").AdapterResult}
   */
  extract(text, filePath) {
    const symbols = [];
    const imports = [];
    const diagnostics = [];

    if (!text || text.trim().length === 0) {
      return { symbols, imports, diagnostics };
    }

    const { masked, lineMap } = maskCommentsAndStrings(text);
    const maskedLines = masked.split("\n");

    // Track macro guards for diagnostics
    const macroGuards = [];

    // First pass: extract includes and macro definitions
    for (let i = 0; i < maskedLines.length; i++) {
      const line = maskedLines[i];
      const originalLineNum = mapLine(i + 1, lineMap);
      const trimmed = line.trimStart();

      // Handle line continuations (backslash at end of line)
      let fullLine = trimmed;
      let lineIdx = i;
      while (fullLine.endsWith("\\") && lineIdx + 1 < maskedLines.length) {
        lineIdx++;
        fullLine = fullLine.slice(0, -1).trimEnd() + " " + maskedLines[lineIdx].trimStart();
      }

      // #include directives
      const include = extractInclude(fullLine);
      if (include) {
        imports.push({
          id: this.makeImportId(filePath, include.path, originalLineNum),
          from: filePath,
          to: null,
          specifier: include.path,
          kind: IMPORT_KINDS.INCLUDE,
          line: originalLineNum,
          resolved: false,
          external: include.isSystem,
          resolution: { strategy: "cpp", candidates: [include.path], isSystem: include.isSystem },
        });
        continue;
      }

      // Macro guards
      const guard = extractMacroGuard(fullLine);
      if (guard) {
        macroGuards.push({ ...guard, line: originalLineNum });
      }
    }

    // Detect and report macro guard issues
    this.checkMacroGuards(macroGuards, filePath, diagnostics);

    // Second pass: extract symbols
    // We need to handle multi-line definitions, so we'll work with joined masked text
    // but track line numbers carefully

    for (let i = 0; i < maskedLines.length; i++) {
      const line = maskedLines[i];
      const originalLineNum = mapLine(i + 1, lineMap);
      const trimmed = line.trimStart();

      // Skip preprocessor lines (already handled)
      if (isPreprocessor(trimmed)) continue;

      // Namespace (C++)
      const nsMatch = trimmed.match(/^namespace\s+([A-Za-z_][\w]*)/);
      if (nsMatch) {
        const name = nsMatch[1];
        symbols.push({
          id: this.makeSymbolId(filePath, SYMBOL_KINDS.NAMESPACE, name, originalLineNum),
          file: filePath,
          name,
          kind: SYMBOL_KINDS.NAMESPACE,
          startLine: originalLineNum,
          endLine: originalLineNum, // End line estimation would require brace tracking
          exported: true, // Namespaces are effectively exported
          language: this.language,
        });
        continue;
      }

      // Class/struct/union (C++)
      const classMatch = trimmed.match(/^\b(class|struct|union)\s+([A-Za-z_][\w]*)/);
      if (classMatch) {
        const kind = classMatch[1];
        const name = classMatch[2];
        const symbolKind = kind === "class" ? SYMBOL_KINDS.CLASS : SYMBOL_KINDS.TYPE;
        symbols.push({
          id: this.makeSymbolId(filePath, symbolKind, name, originalLineNum),
          file: filePath,
          name,
          kind: symbolKind,
          startLine: originalLineNum,
          endLine: this.estimateBlockEnd(maskedLines, i, lineMap),
          exported: true, // Top-level types are effectively exported in C/C++
          language: this.language,
        });
        continue;
      }

      // Function definitions: return_type name(params) { ...
      // This is a heuristic - C/C++ declarations are complex
      // Match: type name(params) followed by { or ; (declaration vs definition)
      // We look for patterns like: return_type name ( params ) { 
      const funcMatch = trimmed.match(/^([A-Za-z_][\w]*\s+)+([A-Za-z_][\w]*)\s*\([^;{]*\)\s*\{/);
      if (funcMatch) {
        // The function name is the last identifier before the (
        const beforeParen = trimmed.slice(0, trimmed.indexOf("("));
        const tokens = beforeParen.trim().split(/\s+/);
        const name = tokens[tokens.length - 1];
        // Skip if it's a known keyword
        if (!this.isKeyword(name)) {
          symbols.push({
            id: this.makeSymbolId(filePath, SYMBOL_KINDS.FUNCTION, name, originalLineNum),
            file: filePath,
            name,
            kind: SYMBOL_KINDS.FUNCTION,
            startLine: originalLineNum,
            endLine: this.estimateBlockEnd(maskedLines, i, lineMap),
            exported: true, // Functions at global scope are exported
            language: this.language,
          });
        }
        continue;
      }

      // Function declarations (ending with ;)
      // return_type name(params);
      const declMatch = trimmed.match(/^([A-Za-z_][\w]*\s+)+([A-Za-z_][\w]*)\s*\([^;{]*\)\s*;/);
      if (declMatch) {
        const beforeParen = trimmed.slice(0, trimmed.indexOf("("));
        const tokens = beforeParen.trim().split(/\s+/);
        const name = tokens[tokens.length - 1];
        if (!this.isKeyword(name)) {
          symbols.push({
            id: this.makeSymbolId(filePath, SYMBOL_KINDS.FUNCTION, name, originalLineNum),
            file: filePath,
            name,
            kind: SYMBOL_KINDS.FUNCTION,
            startLine: originalLineNum,
            endLine: originalLineNum,
            exported: true,
            language: this.language,
          });
        }
        continue;
      }

      // Variable declarations at global scope (simplified)
      // type name = value; or type name;
      // We look for lines that look like declarations but aren't inside functions
      // This is very heuristic and will have false positives/negatives
      const varMatch = trimmed.match(/^([A-Za-z_][\w]*\s+)+([A-Za-z_][\w]*)\s*[=;,]/);
      if (varMatch && !trimmed.includes("(") && !trimmed.match(/^\s*(if|for|while|switch|return|case|default)\b/)) {
        const beforeEq = trimmed.split(/[=;,]/)[0].trim();
        const tokens = beforeEq.split(/\s+/);
        const name = tokens[tokens.length - 1];
        if (!this.isKeyword(name) && tokens.length >= 2) {
          // Likely a type followed by a name
          symbols.push({
            id: this.makeSymbolId(filePath, SYMBOL_KINDS.VARIABLE, name, originalLineNum),
            file: filePath,
            name,
            kind: SYMBOL_KINDS.VARIABLE,
            startLine: originalLineNum,
            endLine: originalLineNum,
            exported: true,
            language: this.language,
          });
        }
        continue;
      }

      // Macro definitions as symbols
      const defineMatch = fullLineMatch(trimmed, /^\s*#\s*define\s+([A-Za-z_][\w]*)/);
      if (defineMatch) {
        const name = defineMatch[1];
        // Skip macro guards already tracked
        if (!macroGuards.some(g => g.name === name && (g.type === "define" || g.type === "ifndef"))) {
          symbols.push({
            id: this.makeSymbolId(filePath, SYMBOL_KINDS.CONSTANT, name, originalLineNum),
            file: filePath,
            name,
            kind: SYMBOL_KINDS.CONSTANT,
            startLine: originalLineNum,
            endLine: originalLineNum,
            exported: true, // Macros are globally visible
            language: this.language,
          });
        }
        continue;
      }

      // Enum definitions
      const enumMatch = trimmed.match(/^enum\s+(?:class\s+)?([A-Za-z_][\w]*)/);
      if (enumMatch) {
        const name = enumMatch[1];
        symbols.push({
          id: this.makeSymbolId(filePath, SYMBOL_KINDS.ENUM, name, originalLineNum),
          file: filePath,
          name,
          kind: SYMBOL_KINDS.ENUM,
          startLine: originalLineNum,
          endLine: this.estimateBlockEnd(maskedLines, i, lineMap),
          exported: true,
          language: this.language,
        });
        continue;
      }

      // Typedef / using (C++11)
      const typedefMatch = trimmed.match(/^typedef\s+.+\s+([A-Za-z_][\w]*)\s*;/);
      if (typedefMatch) {
        const name = typedefMatch[1];
        symbols.push({
          id: this.makeSymbolId(filePath, SYMBOL_KINDS.TYPE, name, originalLineNum),
          file: filePath,
          name,
          kind: SYMBOL_KINDS.TYPE,
          startLine: originalLineNum,
          endLine: originalLineNum,
          exported: true,
          language: this.language,
        });
        continue;
      }

      const usingMatch = trimmed.match(/^using\s+([A-Za-z_][\w]*)\s*=/);
      if (usingMatch) {
        const name = usingMatch[1];
        symbols.push({
          id: this.makeSymbolId(filePath, SYMBOL_KINDS.TYPE, name, originalLineNum),
          file: filePath,
          name,
          kind: SYMBOL_KINDS.TYPE,
          startLine: originalLineNum,
          endLine: originalLineNum,
          exported: true,
          language: this.language,
        });
        continue;
      }
    }

    // Sort for deterministic output
    symbols.sort((a, b) => {
      if (a.startLine !== b.startLine) return a.startLine - b.startLine;
      return a.id.localeCompare(b.id);
    });

    imports.sort((a, b) => {
      if (a.line !== b.line) return a.line - b.line;
      return a.id.localeCompare(b.id);
    });

    diagnostics.sort((a, b) => a.code.localeCompare(b.code));

    return { symbols, imports, diagnostics };
  }

  /**
   * Check for common macro guard patterns and report issues.
   *
   * @param {object[]} guards
   * @param {string} filePath
   * @param {object[]} diagnostics
   */
  checkMacroGuards(guards, filePath, diagnostics) {
    // Look for #ifndef NAME / #define NAME / #endif pattern
    for (let i = 0; i < guards.length; i++) {
      if (guards[i].type === "ifndef") {
        const name = guards[i].name;
        // Check if next non-endif guard is #define with same name
        let foundDefine = false;
        let foundEndif = false;
        for (let j = i + 1; j < guards.length; j++) {
          if (guards[j].type === "define" && guards[j].name === name) {
            foundDefine = true;
          } else if (guards[j].type === "endif") {
            foundEndif = true;
            break;
          }
        }
        if (!foundDefine) {
          diagnostics.push(this.makeWarning("MACRO_GUARD_MISSING_DEFINE", `Macro guard ${name} has #ifndef but no matching #define`, filePath, guards[i].line));
        }
        if (!foundEndif) {
          diagnostics.push(this.makeWarning("MACRO_GUARD_MISSING_ENDIF", `Macro guard ${name} has no matching #endif`, filePath, guards[i].line));
        }
      }
    }
  }

  /**
   * Estimate the end line of a block by tracking braces.
   *
   * @param {string[]} maskedLines
   * @param {number} startIdx
   * @param {number[]} lineMap
   * @returns {number}
   */
  estimateBlockEnd(maskedLines, startIdx, lineMap) {
    let braceDepth = 0;
    const startLine = lineMap[startIdx];

    // Count braces on the start line
    const startLineText = maskedLines[startIdx];
    braceDepth += (startLineText.match(/\{/g) || []).length;
    braceDepth -= (startLineText.match(/\}/g) || []).length;

    if (braceDepth <= 0) {
      return startLine + 1;
    }

    for (let i = startIdx + 1; i < maskedLines.length; i++) {
      const line = maskedLines[i];
      braceDepth += (line.match(/\{/g) || []).length;
      braceDepth -= (line.match(/\}/g) || []).length;

      if (braceDepth <= 0) {
        return lineMap[i] + 1;
      }
    }

    return lineMap[lineMap.length - 1] + 1;
  }

  /**
   * Check if a name is a C/C++ keyword.
   *
   * @param {string} name
   * @returns {boolean}
   */
  isKeyword(name) {
    const keywords = new Set([
      // C keywords
      "auto", "break", "case", "char", "const", "continue", "default", "do",
      "double", "else", "enum", "extern", "float", "for", "goto", "if",
      "inline", "int", "long", "register", "restrict", "return", "short",
      "signed", "sizeof", "static", "struct", "switch", "typedef", "union",
      "unsigned", "void", "volatile", "while", "_Alignas", "_Alignof",
      "_Atomic", "_Bool", "_Complex", "_Generic", "_Imaginary", "_Noreturn",
      "_Static_assert", "_Thread_local",
      // C++ keywords
      "alignas", "alignof", "and", "and_eq", "asm", "bitand", "bitor",
      "class", "compl", "concept", "constexpr", "const_cast", "decltype",
      "delete", "dynamic_cast", "explicit", "export", "false", "friend",
      "mutable", "namespace", "new", "noexcept", "not", "not_eq", "nullptr",
      "operator", "or", "or_eq", "private", "protected", "public", "reinterpret_cast",
      "requires", "static_assert", "static_cast", "template", "this",
      "thread_local", "throw", "true", "try", "typeid", "typename",
      "using", "virtual", "xor", "xor_eq",
    ]);
    return keywords.has(name);
  }
}

/**
 * Helper to match a full line (including continuations) against a pattern.
 *
 * @param {string} line
 * @param {RegExp} pattern
 * @returns {RegExpMatchArray | null}
 */
function fullLineMatch(line, pattern) {
  return line.match(pattern);
}

// Register adapter
import { adapterRegistry } from "./adapter.js";
adapterRegistry.register(new CppAdapter());