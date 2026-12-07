/**
 * Multi-language parser for import and symbol extraction.
 *
 * Public surface:
 *   - parseRepository: run all registered adapters on discovered files
 *   - adapterRegistry: global registry of language adapters
 *   - BaseAdapter: base class for custom adapters
 *   - DIAGNOSTIC_SEVERITY, SYMBOL_KINDS, IMPORT_KINDS: constants
 *   - createDiagnostic: helper for adapter diagnostics
 */

import { adapterRegistry, BaseAdapter, DIAGNOSTIC_SEVERITY, SYMBOL_KINDS, IMPORT_KINDS, createDiagnostic } from "./adapter.js";
import { JavaScriptAdapter, TypeScriptAdapter } from "./javascript.js";
import { PythonAdapter } from "./python.js";
import { CppAdapter } from "./cpp.js";
import { JavaAdapter } from "./java.js";
import { GoAdapter } from "./go.js";

export { adapterRegistry, BaseAdapter, DIAGNOSTIC_SEVERITY, SYMBOL_KINDS, IMPORT_KINDS, createDiagnostic, JavaScriptAdapter, TypeScriptAdapter, PythonAdapter, CppAdapter, JavaAdapter, GoAdapter };

/**
 * Parse all files in a repository using registered adapters.
 *
 * @param {object} options
 * @param {object[]} options.files - FileRecord[] from discovery/profiling
 * @param {object} options.fs - Filesystem adapter with readFile(path) -> Promise<string>
 * @param {string} options.root - Absolute repository root for filesystem access
 * @returns {Promise<{ symbols: object[], imports: object[], diagnostics: object[] }>}
 */
export async function parseRepository({ files, fs, root }) {
  if (!Array.isArray(files)) {
    throw new TypeError("parseRepository requires a files array");
  }
  if (!fs || typeof fs.readFile !== "function") {
    throw new TypeError("parseRepository requires a filesystem adapter with readFile");
  }
  if (typeof root !== "string" || root.length === 0) {
    throw new TypeError("parseRepository requires a non-empty root path");
  }

  const allSymbols = [];
  const allImports = [];
  const allDiagnostics = [];

  for (const file of files) {
    // Skip binary, oversized, or files without content hash (failed profiling)
    if (file.isBinary || file.isOversized || file.contentHash === null) {
      continue;
    }

    // Skip unknown languages
    if (file.language === "unknown") {
      continue;
    }

    const adapter = adapterRegistry.getForFile(file.path);
    if (!adapter) {
      // No adapter for this language - not an error, just skip
      continue;
    }

    try {
      const absolutePath = root + (root.endsWith("/") ? "" : "/") + file.path;
      const content = await fs.readFile(absolutePath);
      const result = adapter.extract(content, file.path);

      allSymbols.push(...result.symbols);
      allImports.push(...result.imports);
      allDiagnostics.push(...result.diagnostics);
    } catch (error) {
      // File read errors become diagnostics, not crashes
      allDiagnostics.push(createDiagnostic({
        code: `PARSE_${adapter.language.toUpperCase()}_READ_FAILED`,
        severity: DIAGNOSTIC_SEVERITY.ERROR,
        message: `Failed to read file: ${error.message}`,
        file: file.path,
        line: null,
      }));
    }
  }

  // Deterministic ordering
  allSymbols.sort((a, b) => {
    if (a.file !== b.file) return a.file.localeCompare(b.file);
    if (a.startLine !== b.startLine) return a.startLine - b.startLine;
    return a.id.localeCompare(b.id);
  });

  allImports.sort((a, b) => {
    if (a.from !== b.from) return a.from.localeCompare(b.from);
    if (a.line !== b.line) return a.line - b.line;
    return a.id.localeCompare(b.id);
  });

  allDiagnostics.sort((a, b) => {
    if (a.code !== b.code) return a.code.localeCompare(b.code);
    if (a.file !== b.file) return a.file.localeCompare(b.file);
    if (a.line !== b.line) return (a.line ?? 0) - (b.line ?? 0);
    return a.message.localeCompare(b.message);
  });

  return Object.freeze({
    symbols: allSymbols,
    imports: allImports,
    diagnostics: allDiagnostics,
  });
}

/**
 * Parse a single file using the appropriate adapter.
 *
 * @param {string} text - File contents
 * @param {string} filePath - Repository-relative file path
 * @returns {Promise<{ symbols: object[], imports: object[], diagnostics: object[] }>}
 */
export async function parseFile(text, filePath) {
  const adapter = adapterRegistry.getForFile(filePath);
  if (!adapter) {
    return { symbols: [], imports: [], diagnostics: [] };
  }

  const result = adapter.extract(text, filePath);

  result.symbols.sort((a, b) => {
    if (a.startLine !== b.startLine) return a.startLine - b.startLine;
    return a.id.localeCompare(b.id);
  });

  result.imports.sort((a, b) => {
    if (a.line !== b.line) return a.line - b.line;
    return a.id.localeCompare(b.id);
  });

  result.diagnostics.sort((a, b) => a.code.localeCompare(b.code));

  return Object.freeze(result);
}