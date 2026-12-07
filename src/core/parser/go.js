/**
 * Go import and symbol extraction.
 *
 * Uses lexical scanning with comment and string masking to extract imports
 * and symbols without a full AST. Deterministic and dependency-free.
 *
 * Supported patterns:
 * - Package declarations: package name
 * - Import statements: import "path" and import ( "path1" "path2" )
 * - Function declarations: func name(...) ...
 * - Method declarations: func (receiver) name(...) ...
 * - Type declarations: struct, interface, type alias
 * - Variable declarations: var name = ..., var ( ... )
 * - Constant declarations: const name = ..., const ( ... )
 * - Package-level symbols only (no local variables inside functions)
 *
 * Limitations (explicit and documented):
 * - Not a full parser; operates on lexical tokens only.
 * - Does not resolve import paths to files (deferred to graph phase).
 * - Does not extract local variables inside function bodies.
 * - Does not handle generics (Go 1.18+) in full detail for type parameters.
 * - Does not extract init() functions as distinct from other functions.
 * - Embedded struct fields are extracted as variables.
 */

import { BaseAdapter, SYMBOL_KINDS, IMPORT_KINDS, createDiagnostic, DIAGNOSTIC_SEVERITY } from "./adapter.js";

/**
 * Mask comments and strings in Go source text.
 * Handles:
 * - Line comments (//)
 * - Block comments (slash-star ... star-slash) including nested block comments
 * - String literals ("..." with escapes)
 * - Raw string literals (`...`) - can span multiple lines
 * - Rune literals ('...') with escapes
 * - Escaped characters within strings/runes
 *
 * @param {string} text
 * @returns {{ masked: string, lineMap: number[] }} lineMap[i] = original line for masked line i
 */
function maskCommentsAndStrings(text) {
  const lines = text.split(/\r?\n/);
  const maskedLines = [];
  const lineMap = [];

  let inBlockComment = false;
  let inRawString = false;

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

      // Handle raw string literal continuation
      if (inRawString) {
        const endIdx = line.indexOf("`", j);
        if (endIdx !== -1) {
          inRawString = false;
          masked += " ".repeat(endIdx - j + 1);
          j = endIdx + 1;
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
      const backtickIdx = line.indexOf("`", j);

      const tokens = [
        { type: "lineComment", idx: lineCommentIdx },
        { type: "blockComment", idx: blockCommentIdx },
        { type: "doubleQuote", idx: doubleQuoteIdx },
        { type: "singleQuote", idx: singleQuoteIdx },
        { type: "backtick", idx: backtickIdx },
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
      } else if (first.type === "doubleQuote") {
        // String literal with escapes
        masked += '"';
        j = first.idx + 1;
        let escaped = false;
        while (j < line.length) {
          const ch = line[j];
          masked += ch;
          if (escaped) {
            escaped = false;
          } else if (ch === "\\") {
            escaped = true;
          } else if (ch === '"') {
            j++;
            break;
          }
          j++;
        }
        if (j >= line.length && line[j - 1] !== '"') {
          masked += " ".repeat(line.length - j);
          break;
        }
      } else if (first.type === "singleQuote") {
        // Rune literal with escapes
        masked += "'";
        j = first.idx + 1;
        let escaped = false;
        while (j < line.length) {
          const ch = line[j];
          masked += ch;
          if (escaped) {
            escaped = false;
          } else if (ch === "\\") {
            escaped = true;
          } else if (ch === "'") {
            j++;
            break;
          }
          j++;
        }
        if (j >= line.length && line[j - 1] !== "'") {
          masked += " ".repeat(line.length - j);
          break;
        }
      } else if (first.type === "backtick") {
        // Raw string literal - continues until next backtick (can span lines)
        inRawString = true;
        masked += "`";
        j = first.idx + 1;
        const endIdx = line.indexOf("`", j);
        if (endIdx !== -1) {
          inRawString = false;
          masked += " ".repeat(endIdx - j + 1);
          j = endIdx + 1;
        } else {
          // Multi-line raw string - mask rest of line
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
 * Check if a name is a Go keyword.
 *
 * @param {string} name
 * @returns {boolean}
 */
function isGoKeyword(name) {
  const keywords = new Set([
    "break", "case", "chan", "const", "continue", "default", "defer", "else",
    "fallthrough", "for", "func", "go", "goto", "if", "import", "interface",
    "map", "package", "range", "return", "select", "struct", "switch", "type",
    "var", "bool", "byte", "complex64", "complex128", "error", "float32",
    "float64", "int", "int8", "int16", "int32", "int64", "rune", "string",
    "uint", "uint8", "uint16", "uint32", "uint64", "uintptr", "append", "cap",
    "close", "complex", "copy", "delete", "imag", "len", "make", "new", "panic",
    "print", "println", "real", "recover", "iota", "nil", "true", "false",
  ]);
  return keywords.has(name);
}

/**
 * Go adapter implementation.
 */
export class GoAdapter extends BaseAdapter {
  constructor() {
    super("go", ["go"]);
  }

  /**
   * Extract symbols and imports from Go source.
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

    // Track package name
    let packageName = "";

    // First pass: extract package and imports
    for (let i = 0; i < maskedLines.length; i++) {
      const line = maskedLines[i];
      const originalLineNum = mapLine(i + 1, lineMap);
      const trimmed = line.trimStart();

      // Package declaration
      if (!packageName) {
        const pkgMatch = trimmed.match(/^package\s+([A-Za-z_][\w]*)/);
        if (pkgMatch) {
          packageName = pkgMatch[1];
          continue;
        }
      }

      // Import statements
      // Single import: import "path" or import _ "path"
      let importMatch = trimmed.match(/^import\s+(?:_\s+)?"([^"]+)"/);
      if (importMatch) {
        const importPath = importMatch[1];
        const isExternal = !importPath.startsWith(".") && !importPath.startsWith("/");
        imports.push({
          id: this.makeImportId(filePath, importPath, originalLineNum),
          from: filePath,
          to: null,
          specifier: importPath,
          kind: IMPORT_KINDS.STATIC,
          line: originalLineNum,
          resolved: false,
          external: isExternal,
          resolution: { strategy: "go", candidates: [importPath] },
        });
        continue;
      }

      // Import block: import ( ... )
      if (trimmed === "import (") {
        // Parse multi-line import block
        for (let j = i + 1; j < maskedLines.length; j++) {
          const blockLine = maskedLines[j].trimStart();
          const blockLineNum = mapLine(j + 1, lineMap);
          if (blockLine === ")") {
            break;
          }
          if (blockLine.length === 0) continue;

          // Handle aliased imports: alias "path" (including blank identifier _)
          const aliasMatch = blockLine.match(/^([A-Za-z_][\w]*)\s+"([^"]+)"/);
          if (aliasMatch) {
            const alias = aliasMatch[1];
            const importPath = aliasMatch[2];
            const isExternal = !importPath.startsWith(".") && !importPath.startsWith("/");
            imports.push({
              id: this.makeImportId(filePath, `${alias} ${importPath}`, blockLineNum),
              from: filePath,
              to: null,
              specifier: importPath,
              kind: IMPORT_KINDS.STATIC,
              line: blockLineNum,
              resolved: false,
              external: isExternal,
              resolution: { strategy: "go", candidates: [importPath], alias: alias === "_" ? undefined : alias },
            });
            continue;
          }

          // Regular import: "path" or _ "path"
          const blankImportMatch = blockLine.match(/^_\s+"([^"]+)"/);
          if (blankImportMatch) {
            const importPath = blankImportMatch[1];
            const isExternal = !importPath.startsWith(".") && !importPath.startsWith("/");
            imports.push({
              id: this.makeImportId(filePath, `_ ${importPath}`, blockLineNum),
              from: filePath,
              to: null,
              specifier: importPath,
              kind: IMPORT_KINDS.STATIC,
              line: blockLineNum,
              resolved: false,
              external: isExternal,
              resolution: { strategy: "go", candidates: [importPath], alias: "_" },
            });
            continue;
          }

          // Regular import: "path"
          const simpleMatch = blockLine.match(/^"([^"]+)"/);
          if (simpleMatch) {
            const importPath = simpleMatch[1];
            const isExternal = !importPath.startsWith(".") && !importPath.startsWith("/");
            imports.push({
              id: this.makeImportId(filePath, importPath, blockLineNum),
              from: filePath,
              to: null,
              specifier: importPath,
              kind: IMPORT_KINDS.STATIC,
              line: blockLineNum,
              resolved: false,
              external: isExternal,
              resolution: { strategy: "go", candidates: [importPath] },
            });
          }
        }
        continue;
      }
    }

    // Second pass: extract symbols
    let inFunction = false;
    let functionBraceDepth = 0;

    for (let i = 0; i < maskedLines.length; i++) {
      const line = maskedLines[i];
      const originalLineNum = mapLine(i + 1, lineMap);
      const trimmed = line.trimStart();

      // Track function bodies for brace counting
      if (trimmed.startsWith("func ")) {
        inFunction = true;
        functionBraceDepth = 0;
      }

      if (inFunction) {
        functionBraceDepth += (line.match(/\{/g) || []).length;
        functionBraceDepth -= (line.match(/\}/g) || []).length;
        if (functionBraceDepth <= 0) {
          inFunction = false;
        }
      }

      // Skip package and import lines
      if (trimmed.startsWith("package ") || trimmed.startsWith("import ")) {
        continue;
      }

      // Function declarations: func name(...) ...
      // Method declarations: func (receiver) name(...) ...
      const funcMatch = trimmed.match(/^func\s+(?:\([^)]+\)\s+)?([A-Za-z_][\w]*)\s*\(/);
      if (funcMatch) {
        const name = funcMatch[1];
        if (!isGoKeyword(name)) {
          // Check if it's a method (has receiver)
          const isMethod = trimmed.match(/^func\s+\(/);
          const endLine = this.estimateFunctionEnd(maskedLines, i, lineMap);
          symbols.push({
            id: this.makeSymbolId(filePath, isMethod ? SYMBOL_KINDS.METHOD : SYMBOL_KINDS.FUNCTION, name, originalLineNum),
            file: filePath,
            name,
            kind: isMethod ? SYMBOL_KINDS.METHOD : SYMBOL_KINDS.FUNCTION,
            startLine: originalLineNum,
            endLine,
            exported: this.isExported(name),
            language: this.language,
          });
        }
        continue;
      }

      // Type declarations: type Name struct/interface/...
      // type Name Type (alias)
      // type Name = Type (alias, Go 1.9+)
      const typeMatch = trimmed.match(/^type\s+([A-Za-z_][\w]*)/);
      if (typeMatch) {
        const name = typeMatch[1];
        if (!isGoKeyword(name)) {
          let kind = SYMBOL_KINDS.TYPE;
          let endLine = originalLineNum;

          // Check if it's a struct or interface
          if (trimmed.includes("struct")) {
            kind = SYMBOL_KINDS.CLASS; // struct is closest to class
            endLine = this.estimateBlockEnd(maskedLines, i, lineMap);
          } else if (trimmed.includes("interface")) {
            kind = SYMBOL_KINDS.INTERFACE;
            endLine = this.estimateBlockEnd(maskedLines, i, lineMap);
          } else if (trimmed.match(/^type\s+[A-Za-z_][\w]*\s*=\s*interface/)) {
            // Embedded interface
            kind = SYMBOL_KINDS.INTERFACE;
            endLine = this.estimateBlockEnd(maskedLines, i, lineMap);
          }

          symbols.push({
            id: this.makeSymbolId(filePath, kind, name, originalLineNum),
            file: filePath,
            name,
            kind,
            startLine: originalLineNum,
            endLine,
            exported: this.isExported(name),
            language: this.language,
          });
        }
        continue;
      }

      // Variable declarations: var name = ... or var ( ... )
      // Only at package level (not inside functions)
      if (!inFunction && trimmed.startsWith("var ")) {
        // Single line: var name = value
        const singleVarMatch = trimmed.match(/^var\s+([A-Za-z_][\w]*)/);
        if (singleVarMatch && !trimmed.includes("(")) {
          const name = singleVarMatch[1];
          if (!isGoKeyword(name)) {
            symbols.push({
              id: this.makeSymbolId(filePath, SYMBOL_KINDS.VARIABLE, name, originalLineNum),
              file: filePath,
              name,
              kind: SYMBOL_KINDS.VARIABLE,
              startLine: originalLineNum,
              endLine: originalLineNum,
              exported: this.isExported(name),
              language: this.language,
            });
          }
        } else if (trimmed.includes("(")) {
          // Block: var ( ... )
          for (let j = i; j < maskedLines.length; j++) {
            const blockLine = maskedLines[j].trimStart();
            const blockLineNum = mapLine(j + 1, lineMap);
            if (blockLine === ")") break;
            if (blockLine.length === 0) continue;

            // Pattern: name type = value or name = value
            const varMatch = blockLine.match(/^([A-Za-z_][\w]*)/);
            if (varMatch) {
              const name = varMatch[1];
              if (!isGoKeyword(name)) {
                symbols.push({
                  id: this.makeSymbolId(filePath, SYMBOL_KINDS.VARIABLE, name, blockLineNum),
                  file: filePath,
                  name,
                  kind: SYMBOL_KINDS.VARIABLE,
                  startLine: blockLineNum,
                  endLine: blockLineNum,
                  exported: this.isExported(name),
                  language: this.language,
                });
              }
            }
          }
        }
        continue;
      }

      // Constant declarations: const name = ... or const ( ... )
      // Only at package level
      if (!inFunction && trimmed.startsWith("const ")) {
        // Single line: const name = value
        const singleConstMatch = trimmed.match(/^const\s+([A-Za-z_][\w]*)/);
        if (singleConstMatch && !trimmed.includes("(")) {
          const name = singleConstMatch[1];
          if (!isGoKeyword(name)) {
            symbols.push({
              id: this.makeSymbolId(filePath, SYMBOL_KINDS.CONSTANT, name, originalLineNum),
              file: filePath,
              name,
              kind: SYMBOL_KINDS.CONSTANT,
              startLine: originalLineNum,
              endLine: originalLineNum,
              exported: this.isExported(name),
              language: this.language,
            });
          }
        } else if (trimmed.includes("(")) {
          // Block: const ( ... )
          for (let j = i; j < maskedLines.length; j++) {
            const blockLine = maskedLines[j].trimStart();
            const blockLineNum = mapLine(j + 1, lineMap);
            if (blockLine === ")") break;
            if (blockLine.length === 0) continue;

            const constMatch = blockLine.match(/^([A-Za-z_][\w]*)/);
            if (constMatch) {
              const name = constMatch[1];
              if (!isGoKeyword(name)) {
                symbols.push({
                  id: this.makeSymbolId(filePath, SYMBOL_KINDS.CONSTANT, name, blockLineNum),
                  file: filePath,
                  name,
                  kind: SYMBOL_KINDS.CONSTANT,
                  startLine: blockLineNum,
                  endLine: blockLineNum,
                  exported: this.isExported(name),
                  language: this.language,
                });
              }
            }
          }
        }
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
   * Check if a name is exported (starts with uppercase letter).
   *
   * @param {string} name
   * @returns {boolean}
   */
  isExported(name) {
    return name.length > 0 && name[0] >= "A" && name[0] <= "Z";
  }

  /**
   * Estimate the end line of a function by tracking braces.
   *
   * @param {string[]} maskedLines
   * @param {number} startIdx
   * @param {number[]} lineMap
   * @returns {number}
   */
  estimateFunctionEnd(maskedLines, startIdx, lineMap) {
    let braceDepth = 0;
    const startLine = lineMap[startIdx];

    // Find opening brace on the start line or subsequent lines
    for (let i = startIdx; i < maskedLines.length; i++) {
      const line = maskedLines[i];
      braceDepth += (line.match(/\{/g) || []).length;
      braceDepth -= (line.match(/\}/g) || []).length;

      if (braceDepth <= 0 && i > startIdx) {
        return lineMap[i] + 1;
      }
    }

    return lineMap[lineMap.length - 1] + 1;
  }

  /**
   * Estimate the end line of a block (struct/interface) by tracking braces.
   *
   * @param {string[]} maskedLines
   * @param {number} startIdx
   * @param {number[]} lineMap
   * @returns {number}
   */
  estimateBlockEnd(maskedLines, startIdx, lineMap) {
    let braceDepth = 0;
    const startLine = lineMap[startIdx];

    for (let i = startIdx; i < maskedLines.length; i++) {
      const line = maskedLines[i];
      braceDepth += (line.match(/\{/g) || []).length;
      braceDepth -= (line.match(/\}/g) || []).length;

      if (braceDepth <= 0 && i > startIdx) {
        return lineMap[i] + 1;
      }
    }

    return lineMap[lineMap.length - 1] + 1;
  }
}

// Register adapter
import { adapterRegistry } from "./adapter.js";
adapterRegistry.register(new GoAdapter());