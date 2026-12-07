/**
 * JavaScript/TypeScript import and symbol extraction.
 *
 * Uses lexical scanning with comment and string masking to extract imports,
 * exports, and symbols without a full AST. Deterministic and dependency-free.
 *
 * Supported patterns:
 * - ESM: import ... from ..., import ..., export ... from ..., export ...
 * - CommonJS: require(...), module.exports, exports.x
 * - Dynamic: import(...) with literal specifiers
 * - Re-exports: export { ... } from ..., export * from ...
 * - Symbols: function, class, const/let/var, interface, type, enum (TS)
 */

import { BaseAdapter, SYMBOL_KINDS, IMPORT_KINDS, createDiagnostic, DIAGNOSTIC_SEVERITY } from "./adapter.js";

/**
 * Mask comments and strings in source text, returning masked text and a map
 * from masked positions to original positions for line number recovery.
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
      // Handle block comment end
      if (inBlockComment) {
        const endIdx = line.indexOf("*/", j);
        if (endIdx !== -1) {
          inBlockComment = false;
          j = endIdx + 2;
          continue;
        } else {
          // Entire rest of line is in block comment
          masked += " ".repeat(line.length - j);
          break;
        }
      }

      // Check for line comment
      const lineCommentIdx = line.indexOf("//", j);
      // Check for block comment start
      const blockCommentIdx = line.indexOf("/*", j);
      // Check for string literals
      const singleQuoteIdx = line.indexOf("'", j);
      const doubleQuoteIdx = line.indexOf('"', j);
      const backtickIdx = line.indexOf("`", j);

      // Find the earliest token
      const tokens = [
        { type: "lineComment", idx: lineCommentIdx },
        { type: "blockComment", idx: blockCommentIdx },
        { type: "singleQuote", idx: singleQuoteIdx },
        { type: "doubleQuote", idx: doubleQuoteIdx },
        { type: "backtick", idx: backtickIdx },
      ].filter(t => t.idx !== -1).sort((a, b) => a.idx - b.idx);

      if (tokens.length === 0) {
        masked += line.slice(j);
        break;
      }

      const first = tokens[0];
      masked += line.slice(j, first.idx);

      if (first.type === "lineComment") {
        // Rest of line is comment
        masked += " ".repeat(line.length - first.idx);
        break;
      } else if (first.type === "blockComment") {
        inBlockComment = true;
        masked += "  "; // Replace /* with spaces
        j = first.idx + 2;
        // Check if block comment ends on same line
        const endIdx = line.indexOf("*/", j);
        if (endIdx !== -1) {
          inBlockComment = false;
          masked += " ".repeat(endIdx - j + 2);
          j = endIdx + 2;
        } else {
          masked += " ".repeat(line.length - j);
          break;
        }
      } else if (first.type === "singleQuote" || first.type === "doubleQuote" || first.type === "backtick") {
        const quote = line[first.idx];
        masked += quote;
        j = first.idx + 1;
        // Find closing quote, handling escapes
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
        // If we didn't find closing quote, rest of line is masked as string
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
    return lineMap[idx] + 1; // Convert to 1-based
  }
  return maskedLine; // Fallback
}

/**
 * Extract the leading indentation of a line.
 *
 * @param {string} line
 * @returns {number}
 */
function getIndent(line) {
  let indent = 0;
  for (const ch of line) {
    if (ch === " " || ch === "\t") indent++;
    else break;
  }
  return indent;
}

/**
 * Check if a line contains an export keyword at the start (after whitespace).
 *
 * @param {string} line
 * @returns {boolean}
 */
function hasExportPrefix(line) {
  return /^\s*export\s+/.test(line);
}

/**
 * Extract named exports from `export { a, b as c }` or `export { a, b }`.
 *
 * @param {string} line
 * @returns {string[]}
 */
function extractNamedExports(line) {
  const match = line.match(/\{\s*([^}]+)\s*\}/);
  if (!match) return [];
  const content = match[1];
  return content.split(",").map(s => s.trim().split(/\s+as\s+/)[0].trim()).filter(Boolean);
}

/**
 * JavaScript/TypeScript adapter implementation.
 */
export class JavaScriptAdapter extends BaseAdapter {
  constructor() {
    super("javascript", ["js", "jsx", "mjs", "cjs", "ts", "tsx"]);
  }

  /**
   * Extract symbols and imports from JavaScript/TypeScript source.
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

    // Mask comments and strings
    const { masked, lineMap } = maskCommentsAndStrings(text);
    const maskedLines = masked.split("\n");

    // First pass: collect explicit exports (re-exports and named exports)
    const exportedNames = new Set();

    for (let i = 0; i < maskedLines.length; i++) {
      const line = maskedLines[i];
      const originalLineNum = mapLine(i + 1, lineMap);

      // export { ... } from '...' (re-export named)
      const reexportNamedMatch = line.match(/^\s*export\s+\{([^}]+)\}\s+from\s+(['"`])([^'"`]+)\2/);
      if (reexportNamedMatch) {
        const specifier = reexportNamedMatch[3];
        const namedExports = extractNamedExports(line);

        for (const name of namedExports) {
          imports.push({
            id: this.makeImportId(filePath, `${specifier}:${name}`, originalLineNum),
            from: filePath,
            to: null,
            specifier: `${specifier}:${name}`,
            kind: IMPORT_KINDS.REEXPORT,
            line: originalLineNum,
            resolved: false,
            external: !specifier.startsWith(".") && !specifier.startsWith("/"),
            resolution: { strategy: "esm", candidates: [specifier] },
          });
        }
        continue;
      }

      // export * from '...' (re-export all)
      const reexportStarMatch = line.match(/^\s*export\s+\*\s+from\s+(['"`])([^'"`]+)\1/);
      if (reexportStarMatch) {
        const specifier = reexportStarMatch[2];
        imports.push({
          id: this.makeImportId(filePath, specifier, originalLineNum),
          from: filePath,
          to: null,
          specifier,
          kind: IMPORT_KINDS.REEXPORT,
          line: originalLineNum,
          resolved: false,
          external: !specifier.startsWith(".") && !specifier.startsWith("/"),
          resolution: { strategy: "esm", candidates: [specifier] },
        });
        continue;
      }

      // export { name } (named export without from) - track for symbol marking
      const namedExportMatch = line.match(/^\s*export\s+\{([^}]+)\}\s*;/);
      if (namedExportMatch) {
        const names = extractNamedExports(line);
        for (const name of names) {
          exportedNames.add(name);
        }
      }
    }

    // Second pass: extract imports
    for (let i = 0; i < maskedLines.length; i++) {
      const line = maskedLines[i];
      const originalLineNum = mapLine(i + 1, lineMap);

      // ESM imports - order matters: most specific first
      // import default, { named } from 'specifier'
      let match = line.match(/^\s*import\s+([A-Za-z_$][\w$]*)\s*,\s*\{([^}]+)\}\s+from\s+(['"`])([^'"`]+)\3/);
      if (match) {
        const specifier = match[4];
        const isExternal = !specifier.startsWith(".") && !specifier.startsWith("/");
        const defaultName = match[1];
        const named = match[2].split(",").map(s => s.trim().split(/\s+as\s+/)[0].trim()).filter(Boolean);

        imports.push({
          id: this.makeImportId(filePath, `${specifier}:default`, originalLineNum),
          from: filePath,
          to: null,
          specifier: `${specifier}:default`,
          kind: IMPORT_KINDS.STATIC,
          line: originalLineNum,
          resolved: false,
          external: isExternal,
          resolution: { strategy: "esm", candidates: [specifier] },
        });

        for (const name of named) {
          imports.push({
            id: this.makeImportId(filePath, `${specifier}:${name}`, originalLineNum),
            from: filePath,
            to: null,
            specifier: `${specifier}:${name}`,
            kind: IMPORT_KINDS.STATIC,
            line: originalLineNum,
            resolved: false,
            external: isExternal,
            resolution: { strategy: "esm", candidates: [specifier] },
          });
        }
        continue;
      }

      // import { a, b } from 'specifier'
      match = line.match(/^\s*import\s+\{([^}]+)\}\s+from\s+(['"`])([^'"`]+)\2/);
      if (match) {
        const specifier = match[3];
        const isExternal = !specifier.startsWith(".") && !specifier.startsWith("/");
        const named = match[1].split(",").map(s => s.trim().split(/\s+as\s+/)[0].trim()).filter(Boolean);

        // Sort named imports by name for deterministic ordering
        named.sort();

        for (const name of named) {
          imports.push({
            id: this.makeImportId(filePath, `${specifier}:${name}`, originalLineNum),
            from: filePath,
            to: null,
            specifier: `${specifier}:${name}`,
            kind: IMPORT_KINDS.STATIC,
            line: originalLineNum,
            resolved: false,
            external: isExternal,
            resolution: { strategy: "esm", candidates: [specifier] },
          });
        }
        continue;
      }

      // import defaultName from 'specifier'
      match = line.match(/^\s*import\s+([A-Za-z_$][\w$]*)\s+from\s+(['"`])([^'"`]+)\2/);
      if (match) {
        const specifier = match[3];
        const isExternal = !specifier.startsWith(".") && !specifier.startsWith("/");
        imports.push({
          id: this.makeImportId(filePath, `${specifier}:default`, originalLineNum),
          from: filePath,
          to: null,
          specifier: `${specifier}:default`,
          kind: IMPORT_KINDS.STATIC,
          line: originalLineNum,
          resolved: false,
          external: isExternal,
          resolution: { strategy: "esm", candidates: [specifier] },
        });
        continue;
      }

      // import * as name from 'specifier'
      match = line.match(/^\s*import\s+\*\s+as\s+([A-Za-z_$][\w$]*)\s+from\s+(['"`])([^'"`]+)\2/);
      if (match) {
        const specifier = match[3];
        const isExternal = !specifier.startsWith(".") && !specifier.startsWith("/");
        imports.push({
          id: this.makeImportId(filePath, `${specifier}:*`, originalLineNum),
          from: filePath,
          to: null,
          specifier: `${specifier}:*`,
          kind: IMPORT_KINDS.STATIC,
          line: originalLineNum,
          resolved: false,
          external: isExternal,
          resolution: { strategy: "esm", candidates: [specifier] },
        });
        continue;
      }

      // import 'specifier' (side-effect)
      match = line.match(/^\s*import\s+(['"`])([^'"`]+)\1/);
      if (match) {
        const specifier = match[2];
        const isExternal = !specifier.startsWith(".") && !specifier.startsWith("/");
        imports.push({
          id: this.makeImportId(filePath, specifier, originalLineNum),
          from: filePath,
          to: null,
          specifier,
          kind: IMPORT_KINDS.STATIC,
          line: originalLineNum,
          resolved: false,
          external: isExternal,
          resolution: { strategy: "esm", candidates: [specifier] },
        });
        continue;
      }

      // CommonJS require - const/let/var x = require('specifier')
      match = line.match(/(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*require\s*\(\s*(['"`])([^'"`]+)\2\s*\)/);
      if (match) {
        const specifier = match[3];
        const isExternal = !specifier.startsWith(".") && !specifier.startsWith("/");
        imports.push({
          id: this.makeImportId(filePath, specifier, originalLineNum),
          from: filePath,
          to: null,
          specifier,
          kind: IMPORT_KINDS.REQUIRE,
          line: originalLineNum,
          resolved: false,
          external: isExternal,
          resolution: { strategy: "commonjs", candidates: [specifier] },
        });
        continue;
      }

      // CommonJS require - standalone require('specifier')
      // Only match if not already matched as part of assignment
      match = line.match(/(?:^|[^=\w$])require\s*\(\s*(['"`])([^'"`]+)\1\s*\)/);
      if (match) {
        const specifier = match[2];
        const isExternal = !specifier.startsWith(".") && !specifier.startsWith("/");
        imports.push({
          id: this.makeImportId(filePath, specifier, originalLineNum),
          from: filePath,
          to: null,
          specifier,
          kind: IMPORT_KINDS.REQUIRE,
          line: originalLineNum,
          resolved: false,
          external: isExternal,
          resolution: { strategy: "commonjs", candidates: [specifier] },
        });
        continue;
      }

      // Dynamic imports - only literal strings (not template literals, not variables)
      // import('specifier') or await import('specifier')
      // Use a more restrictive pattern that doesn't match template literals
      const dynamicMatches = [...line.matchAll(/import\s*\(\s*(['"])([^'"`]+)\1\s*\)/g)];
      for (const dynMatch of dynamicMatches) {
        const specifier = dynMatch[2];
        const isExternal = !specifier.startsWith(".") && !specifier.startsWith("/");
        imports.push({
          id: this.makeImportId(filePath, specifier, originalLineNum),
          from: filePath,
          to: null,
          specifier,
          kind: IMPORT_KINDS.DYNAMIC,
          line: originalLineNum,
          resolved: false,
          external: isExternal,
          resolution: { strategy: "dynamic", candidates: [specifier] },
        });
      }
    }

    // Third pass: extract symbols
    let braceDepth = 0;
    let inClass = false;
    let classBraceDepth = 0;

    for (let i = 0; i < maskedLines.length; i++) {
      const line = maskedLines[i];
      const originalLineNum = mapLine(i + 1, lineMap);
      const trimmed = line.trimStart();

      // Track brace depth for context (class vs module level)
      const openBraces = (line.match(/\{/g) || []).length;
      const closeBraces = (line.match(/\}/g) || []).length;

      // Detect class context
      if (trimmed.startsWith("class ")) {
        inClass = true;
        classBraceDepth = braceDepth + openBraces;
      }

      if (inClass && braceDepth >= classBraceDepth && closeBraces > 0) {
        if (braceDepth - closeBraces < classBraceDepth) {
          inClass = false;
        }
      }

      braceDepth += openBraces - closeBraces;

      // Check for export prefix
      const isExported = hasExportPrefix(line);

      // Symbol patterns - order matters: most specific first
      // export class / class / abstract class
      let match = trimmed.match(/^(?:export\s+)?(?:abstract\s+)?class\s+([A-Za-z_$][\w$]*)/);
      if (match) {
        const name = match[1];
        const endLine = this.estimateEndLine(maskedLines, i, lineMap, braceDepth - openBraces + closeBraces);
        symbols.push({
          id: this.makeSymbolId(filePath, SYMBOL_KINDS.CLASS, name, originalLineNum),
          file: filePath,
          name,
          kind: SYMBOL_KINDS.CLASS,
          startLine: originalLineNum,
          endLine,
          exported: isExported || exportedNames.has(name),
          language: this.language,
        });
        continue;
      }

      // export interface / interface
      match = trimmed.match(/^(?:export\s+)?interface\s+([A-Za-z_$][\w$]*)/);
      if (match) {
        const name = match[1];
        symbols.push({
          id: this.makeSymbolId(filePath, SYMBOL_KINDS.INTERFACE, name, originalLineNum),
          file: filePath,
          name,
          kind: SYMBOL_KINDS.INTERFACE,
          startLine: originalLineNum,
          endLine: originalLineNum,
          exported: isExported || exportedNames.has(name),
          language: this.language,
        });
        continue;
      }

      // export type / type
      match = trimmed.match(/^(?:export\s+)?type\s+([A-Za-z_$][\w$]*)\s*=/);
      if (match) {
        const name = match[1];
        symbols.push({
          id: this.makeSymbolId(filePath, SYMBOL_KINDS.TYPE, name, originalLineNum),
          file: filePath,
          name,
          kind: SYMBOL_KINDS.TYPE,
          startLine: originalLineNum,
          endLine: originalLineNum,
          exported: isExported || exportedNames.has(name),
          language: this.language,
        });
        continue;
      }

      // export enum / enum
      match = trimmed.match(/^(?:export\s+)?enum\s+([A-Za-z_$][\w$]*)/);
      if (match) {
        const name = match[1];
        const endLine = this.estimateEndLine(maskedLines, i, lineMap, braceDepth - openBraces + closeBraces);
        symbols.push({
          id: this.makeSymbolId(filePath, SYMBOL_KINDS.ENUM, name, originalLineNum),
          file: filePath,
          name,
          kind: SYMBOL_KINDS.ENUM,
          startLine: originalLineNum,
          endLine,
          exported: isExported || exportedNames.has(name),
          language: this.language,
        });
        continue;
      }

      // export function / function / async function
      match = trimmed.match(/^(?:export\s+)?(?:async\s+)?function\s+([A-Za-z_$][\w$]*)\s*\(/);
      if (match) {
        const name = match[1];
        const endLine = this.estimateEndLine(maskedLines, i, lineMap, braceDepth - openBraces + closeBraces);
        symbols.push({
          id: this.makeSymbolId(filePath, SYMBOL_KINDS.FUNCTION, name, originalLineNum),
          file: filePath,
          name,
          kind: SYMBOL_KINDS.FUNCTION,
          startLine: originalLineNum,
          endLine,
          exported: isExported || exportedNames.has(name),
          language: this.language,
        });
        continue;
      }

      // export const/let/var with function expression or arrow function
      // const name = function(...) { }
      match = trimmed.match(/^(?:export\s+)?(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*(?:async\s+)?function\s*\(/);
      if (match) {
        const name = match[1];
        const endLine = this.estimateEndLine(maskedLines, i, lineMap, braceDepth - openBraces + closeBraces);
        symbols.push({
          id: this.makeSymbolId(filePath, SYMBOL_KINDS.FUNCTION, name, originalLineNum),
          file: filePath,
          name,
          kind: SYMBOL_KINDS.FUNCTION,
          startLine: originalLineNum,
          endLine,
          exported: isExported || exportedNames.has(name),
          language: this.language,
        });
        continue;
      }

      // const name = (...) => or const name = async (...) =>
      match = trimmed.match(/^(?:export\s+)?(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*(?:async\s+)?\([^)]*\)\s*=>/);
      if (match) {
        const name = match[1];
        const endLine = this.estimateEndLine(maskedLines, i, lineMap, braceDepth - openBraces + closeBraces);
        symbols.push({
          id: this.makeSymbolId(filePath, SYMBOL_KINDS.FUNCTION, name, originalLineNum),
          file: filePath,
          name,
          kind: SYMBOL_KINDS.FUNCTION,
          startLine: originalLineNum,
          endLine,
          exported: isExported || exportedNames.has(name),
          language: this.language,
        });
        continue;
      }

      // export const/let/var (variable)
      match = trimmed.match(/^(?:export\s+)?(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*[=:]/);
      if (match) {
        const name = match[1];
        symbols.push({
          id: this.makeSymbolId(filePath, SYMBOL_KINDS.VARIABLE, name, originalLineNum),
          file: filePath,
          name,
          kind: SYMBOL_KINDS.VARIABLE,
          startLine: originalLineNum,
          endLine: originalLineNum,
          exported: isExported || exportedNames.has(name),
          language: this.language,
        });
        continue;
      }

      // Method definitions in class/object: methodName(...) { or async methodName(...) {
      // Also getter/setter: get name() {, set name(value) {
      if (inClass || braceDepth > 0) {
        match = trimmed.match(/^(?:async\s+)?([A-Za-z_$][\w$]*)\s*\([^)]*\)\s*(?:\{|\:)/);
        if (match) {
          const name = match[1];
          // Skip constructor as it's a special method
          if (name !== "constructor") {
            const endLine = this.estimateEndLine(maskedLines, i, lineMap, braceDepth - openBraces + closeBraces);
            symbols.push({
              id: this.makeSymbolId(filePath, SYMBOL_KINDS.METHOD, name, originalLineNum),
              file: filePath,
              name,
              kind: SYMBOL_KINDS.METHOD,
              startLine: originalLineNum,
              endLine,
              exported: false, // Methods are not directly exported
              language: this.language,
            });
            continue;
          }
        }

        // Getter/setter
        match = trimmed.match(/^(?:get|set)\s+([A-Za-z_$][\w$]*)\s*\(/);
        if (match) {
          const name = match[1];
          const endLine = this.estimateEndLine(maskedLines, i, lineMap, braceDepth - openBraces + closeBraces);
          symbols.push({
            id: this.makeSymbolId(filePath, SYMBOL_KINDS.METHOD, name, originalLineNum),
            file: filePath,
            name,
            kind: SYMBOL_KINDS.METHOD,
            startLine: originalLineNum,
            endLine,
            exported: false,
            language: this.language,
          });
          continue;
        }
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
   * Estimate the end line of a symbol by tracking braces.
   *
   * @param {string[]} maskedLines
   * @param {number} startIdx
   * @param {number[]} lineMap
   * @param {number} initialBraceDepth
   * @returns {number}
   */
  estimateEndLine(maskedLines, startIdx, lineMap, initialBraceDepth) {
    let braceDepth = initialBraceDepth;
    const startLine = lineMap[startIdx];

    // Count braces on the start line
    const startLineText = maskedLines[startIdx];
    braceDepth += (startLineText.match(/\{/g) || []).length;
    braceDepth -= (startLineText.match(/\}/g) || []).length;

    if (braceDepth <= initialBraceDepth) {
      // No opening brace or immediately closed - single line
      return startLine + 1;
    }

    for (let i = startIdx + 1; i < maskedLines.length; i++) {
      const line = maskedLines[i];
      braceDepth += (line.match(/\{/g) || []).length;
      braceDepth -= (line.match(/\}/g) || []).length;

      if (braceDepth <= initialBraceDepth) {
        return lineMap[i] + 1;
      }
    }

    // Fallback: end of file
    return lineMap[lineMap.length - 1] + 1;
  }
}

/**
 * TypeScript-specific patterns (extends JavaScriptAdapter).
 * TypeScript adds: interface, type, enum, namespace, abstract, etc.
 */
export class TypeScriptAdapter extends JavaScriptAdapter {
  constructor() {
    super();
    this.language = "typescript";
    this.extensions = ["ts", "tsx"];
  }
}

// Register adapters
import { adapterRegistry } from "./adapter.js";
adapterRegistry.register(new JavaScriptAdapter());
adapterRegistry.register(new TypeScriptAdapter());