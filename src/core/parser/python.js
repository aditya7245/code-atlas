/**
 * Python import and symbol extraction.
 *
 * Uses lexical scanning with comment and string masking to extract imports
 * and symbols without a full AST. Deterministic and dependency-free.
 *
 * Supported patterns:
 * - import module
 * - import module as alias
 * - from module import name
 * - from module import name as alias
 * - from module import *
 * - from .module import name (relative imports)
 * - from ..module import name (parent package imports)
 * - Symbols: def (functions), class, module-level variables
 * - __all__ export list
 */

import { BaseAdapter, SYMBOL_KINDS, IMPORT_KINDS, createDiagnostic, DIAGNOSTIC_SEVERITY } from "./adapter.js";

/**
 * Mask comments and strings in Python source text.
 * Handles:
 * - Line comments (#)
 * - Triple-quoted strings (""" and ''') - both single and multi-line
 * - Regular strings (" and ')
 * - Escaped quotes within strings
 *
 * @param {string} text
 * @returns {{ masked: string, lineMap: number[] }} lineMap[i] = original line for masked line i
 */
function maskCommentsAndStrings(text) {
  const lines = text.split(/\r?\n/);
  const maskedLines = [];
  const lineMap = [];

  let inTripleQuote = false;
  let tripleQuoteChar = null; // '"' or "'"
  let inDocstring = false; // Track if we're in a docstring (first statement in module/class/function)

  for (let i = 0; i < lines.length; i++) {
    const originalLine = lines[i];
    lineMap.push(i);
    let line = originalLine;
    let masked = "";
    let j = 0;

    while (j < line.length) {
      // Handle triple-quoted string continuation
      if (inTripleQuote) {
        const endIdx = line.indexOf(tripleQuoteChar.repeat(3), j);
        if (endIdx !== -1) {
          // End of triple-quoted string
          masked += " ".repeat(endIdx - j + 3);
          inTripleQuote = false;
          tripleQuoteChar = null;
          j = endIdx + 3;
          continue;
        } else {
          // Entire rest of line is in triple-quoted string
          masked += " ".repeat(line.length - j);
          break;
        }
      }

      // Check for tokens
      const hashIdx = line.indexOf("#", j);
      const tripleDoubleIdx = line.indexOf('"""', j);
      const tripleSingleIdx = line.indexOf("'''", j);
      const singleQuoteIdx = line.indexOf('"', j);
      const doubleQuoteIdx = line.indexOf("'", j);

      // Find the earliest token
      const tokens = [
        { type: "comment", idx: hashIdx },
        { type: "tripleDouble", idx: tripleDoubleIdx },
        { type: "tripleSingle", idx: tripleSingleIdx },
        { type: "doubleQuote", idx: singleQuoteIdx },
        { type: "singleQuote", idx: doubleQuoteIdx },
      ].filter(t => t.idx !== -1).sort((a, b) => a.idx - b.idx);

      if (tokens.length === 0) {
        masked += line.slice(j);
        break;
      }

      const first = tokens[0];
      masked += line.slice(j, first.idx);

      if (first.type === "comment") {
        // Rest of line is comment
        masked += " ".repeat(line.length - first.idx);
        break;
      } else if (first.type === "tripleDouble" || first.type === "tripleSingle") {
        // Triple-quoted string (docstring or multi-line string)
        inTripleQuote = true;
        tripleQuoteChar = first.type === "tripleDouble" ? '"' : "'";
        masked += " ".repeat(3); // Replace """ or ''' with spaces
        j = first.idx + 3;
        // Check if it ends on the same line
        const endIdx = line.indexOf(tripleQuoteChar.repeat(3), j);
        if (endIdx !== -1) {
          inTripleQuote = false;
          tripleQuoteChar = null;
          masked += " ".repeat(endIdx - j + 3);
          j = endIdx + 3;
        } else {
          masked += " ".repeat(line.length - j);
          break;
        }
      } else if (first.type === "doubleQuote" || first.type === "singleQuote") {
        // Regular string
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
 * Check if a line has a decorator (starts with @).
 *
 * @param {string} line
 * @returns {boolean}
 */
function hasDecorator(line) {
  return /^\s*@/.test(line);
}

/**
 * Extract the base indent of a line (spaces/tabs).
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
 * Python adapter implementation.
 */
export class PythonAdapter extends BaseAdapter {
  constructor() {
    super("python", ["py", "pyw", "pyi"]);
  }

  /**
   * Extract symbols and imports from Python source.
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

    // Track __all__ exports
    const exportedNames = new Set();
    let inClass = false;
    let classIndent = 0;
    let inFunction = false;
    let functionIndent = 0;

    // First pass: collect imports and __all__
    for (let i = 0; i < maskedLines.length; i++) {
      const line = maskedLines[i];
      const originalLineNum = mapLine(i + 1, lineMap);
      const trimmed = line.trimStart();
      const indent = getIndent(line);

      // Track class/function context for symbol extraction
      if (trimmed.startsWith("class ")) {
        inClass = true;
        classIndent = indent;
      } else if (inClass && indent <= classIndent && trimmed.length > 0) {
        inClass = false;
      }

      if (trimmed.startsWith("def ") || trimmed.startsWith("async def ")) {
        inFunction = true;
        functionIndent = indent;
      } else if (inFunction && indent <= functionIndent && trimmed.length > 0) {
        inFunction = false;
      }

      // Import statements
      // import module
      let match = trimmed.match(/^import\s+([A-Za-z_][\w.]*)(?:\s+as\s+([A-Za-z_][\w]*))?(?:\s*,\s*([A-Za-z_][\w.]*)(?:\s+as\s+([A-Za-z_][\w]*))?)*/);
      if (match) {
        // Handle multiple imports on one line: import a, b as c, d
        const parts = trimmed.slice(7).trim(); // Remove "import "
        const modules = parts.split(",").map(s => s.trim());
        for (const mod of modules) {
          const asMatch = mod.match(/^([A-Za-z_][\w.]*)(?:\s+as\s+([A-Za-z_][\w]*))?$/);
          if (asMatch) {
            const moduleName = asMatch[1];
            const alias = asMatch[2] || moduleName.split(".").pop();
            const isExternal = !moduleName.startsWith(".");
            imports.push({
              id: this.makeImportId(filePath, moduleName, originalLineNum),
              from: filePath,
              to: null,
              specifier: moduleName,
              kind: IMPORT_KINDS.STATIC,
              line: originalLineNum,
              resolved: false,
              external: isExternal,
              resolution: { strategy: "python", candidates: [moduleName] },
            });
          }
        }
        continue;
      }

      // from module import ...
      match = trimmed.match(/^from\s+([A-Za-z_][\w.]*)\s+import\s+(.+)$/);
      if (match) {
        const moduleName = match[1];
        const importList = match[2];
        const isExternal = !moduleName.startsWith(".");

        // Handle: from module import a, b as c, *
        const items = importList.split(",").map(s => s.trim());
        for (const item of items) {
          if (item === "*") {
            // Star import
            imports.push({
              id: this.makeImportId(filePath, `${moduleName}:*`, originalLineNum),
              from: filePath,
              to: null,
              specifier: `${moduleName}:*`,
              kind: IMPORT_KINDS.STATIC,
              line: originalLineNum,
              resolved: false,
              external: isExternal,
              resolution: { strategy: "python", candidates: [moduleName] },
            });
          } else {
            const asMatch = item.match(/^([A-Za-z_][\w]*)(?:\s+as\s+([A-Za-z_][\w]*))?$/);
            if (asMatch) {
              const name = asMatch[1];
              const alias = asMatch[2] || name;
              imports.push({
                id: this.makeImportId(filePath, `${moduleName}:${name}`, originalLineNum),
                from: filePath,
                to: null,
                specifier: `${moduleName}:${name}`,
                kind: IMPORT_KINDS.STATIC,
                line: originalLineNum,
                resolved: false,
                external: isExternal,
                resolution: { strategy: "python", candidates: [moduleName] },
              });
            }
          }
        }
        continue;
      }

      // from .module import ... (relative imports)
      match = trimmed.match(/^from\s+(\.+)([A-Za-z_][\w.]*)?\s+import\s+(.+)$/);
      if (match) {
        const dots = match[1];
        const moduleName = match[2] ? dots + match[2] : dots;
        const importList = match[3];
        const isExternal = false; // Relative imports are never external

        const items = importList.split(",").map(s => s.trim());
        for (const item of items) {
          if (item === "*") {
            imports.push({
              id: this.makeImportId(filePath, `${moduleName}:*`, originalLineNum),
              from: filePath,
              to: null,
              specifier: `${moduleName}:*`,
              kind: IMPORT_KINDS.STATIC,
              line: originalLineNum,
              resolved: false,
              external: isExternal,
              resolution: { strategy: "python", candidates: [moduleName] },
            });
          } else {
            const asMatch = item.match(/^([A-Za-z_][\w]*)(?:\s+as\s+([A-Za-z_][\w]*))?$/);
            if (asMatch) {
              const name = asMatch[1];
              const alias = asMatch[2] || name;
              imports.push({
                id: this.makeImportId(filePath, `${moduleName}:${name}`, originalLineNum),
                from: filePath,
                to: null,
                specifier: `${moduleName}:${name}`,
                kind: IMPORT_KINDS.STATIC,
                line: originalLineNum,
                resolved: false,
                external: isExternal,
                resolution: { strategy: "python", candidates: [moduleName] },
              });
            }
          }
        }
        continue;
      }

      // __all__ = [...] export list
      match = trimmed.match(/^__all__\s*=\s*\[([^\]]+)\]/);
      if (match) {
        const names = match[1].split(",").map(s => s.trim().replace(/['"]/g, ""));
        for (const name of names) {
          if (name) exportedNames.add(name);
        }
      }

      // __all__ = (...) tuple
      match = trimmed.match(/^__all__\s*=\s*\(([^)]+)\)/);
      if (match) {
        const names = match[1].split(",").map(s => s.trim().replace(/['"]/g, ""));
        for (const name of names) {
          if (name) exportedNames.add(name);
        }
      }
    }

    // Second pass: extract symbols
    for (let i = 0; i < maskedLines.length; i++) {
      const line = maskedLines[i];
      const originalLineNum = mapLine(i + 1, lineMap);
      const trimmed = line.trimStart();
      const indent = getIndent(line);

      // Track class context
      if (trimmed.startsWith("class ")) {
        inClass = true;
        classIndent = indent;
      } else if (inClass && indent <= classIndent && trimmed.length > 0) {
        inClass = false;
      }

      // Track function context
      if (trimmed.startsWith("def ") || trimmed.startsWith("async def ")) {
        inFunction = true;
        functionIndent = indent;
      } else if (inFunction && indent <= functionIndent && trimmed.length > 0) {
        inFunction = false;
      }

      // Class definition
      let match = trimmed.match(/^(?:@\w+(?:\([^)]*\))?\s*)*class\s+([A-Za-z_][\w]*)/);
      if (match) {
        const name = match[1];
        const endLine = this.estimateEndLine(maskedLines, i, lineMap, indent);
        symbols.push({
          id: this.makeSymbolId(filePath, SYMBOL_KINDS.CLASS, name, originalLineNum),
          file: filePath,
          name,
          kind: SYMBOL_KINDS.CLASS,
          startLine: originalLineNum,
          endLine,
          exported: exportedNames.has(name),
          language: this.language,
        });
        continue;
      }

      // Function definition (including async)
      match = trimmed.match(/^(?:@\w+(?:\([^)]*\))?\s*)*(?:async\s+)?def\s+([A-Za-z_][\w]*)\s*\(/);
      if (match) {
        const name = match[1];
        const endLine = this.estimateEndLine(maskedLines, i, lineMap, indent);
        const isMethod = inClass && indent > classIndent;
        symbols.push({
          id: this.makeSymbolId(filePath, isMethod ? SYMBOL_KINDS.METHOD : SYMBOL_KINDS.FUNCTION, name, originalLineNum),
          file: filePath,
          name,
          kind: isMethod ? SYMBOL_KINDS.METHOD : SYMBOL_KINDS.FUNCTION,
          startLine: originalLineNum,
          endLine,
          exported: exportedNames.has(name),
          language: this.language,
        });
        continue;
      }

      // Module-level variable assignments (simple pattern: NAME = value)
      // Only at module level (not in class or function)
      if (!inClass && !inFunction && indent === 0) {
        match = trimmed.match(/^([A-Za-z_][\w]*)\s*=/);
        if (match) {
          const name = match[1];
          // Skip all dunder names (__xxx__) - they are special Python names
          if (!(name.startsWith("__") && name.endsWith("__"))) {
            symbols.push({
              id: this.makeSymbolId(filePath, SYMBOL_KINDS.VARIABLE, name, originalLineNum),
              file: filePath,
              name,
              kind: SYMBOL_KINDS.VARIABLE,
              startLine: originalLineNum,
              endLine: originalLineNum,
              exported: exportedNames.has(name),
              language: this.language,
            });
          }
        }
      }

      // Type alias (Python 3.10+): type Name = ...
      match = trimmed.match(/^type\s+([A-Za-z_][\w]*)\s*=/);
      if (match) {
        const name = match[1];
        symbols.push({
          id: this.makeSymbolId(filePath, SYMBOL_KINDS.TYPE, name, originalLineNum),
          file: filePath,
          name,
          kind: SYMBOL_KINDS.TYPE,
          startLine: originalLineNum,
          endLine: originalLineNum,
          exported: exportedNames.has(name),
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
   * Estimate the end line of a symbol by tracking indentation.
   *
   * @param {string[]} maskedLines
   * @param {number} startIdx
   * @param {number[]} lineMap
   * @param {number} baseIndent
   * @returns {number}
   */
  estimateEndLine(maskedLines, startIdx, lineMap, baseIndent) {
    const startLine = lineMap[startIdx];

    for (let i = startIdx + 1; i < maskedLines.length; i++) {
      const line = maskedLines[i];
      const trimmed = line.trimStart();

      // Empty lines and comment-only lines don't end the block
      if (trimmed.length === 0 || trimmed.startsWith("#")) {
        continue;
      }

      const indent = getIndent(line);
      if (indent <= baseIndent) {
        // Found a line at same or less indentation - block ends before this line
        return lineMap[i - 1] + 1;
      }
    }

    // Fallback: end of file
    return lineMap[lineMap.length - 1] + 1;
  }
}

// Register adapter
import { adapterRegistry } from "./adapter.js";
adapterRegistry.register(new PythonAdapter());