/**
 * Language adapter interface for import and symbol extraction.
 *
 * Adapters are pure functions that operate on file text and return structured
 * data. They never throw; parse problems are returned as diagnostics.
 */

import { LANGUAGE_UNKNOWN } from "../scanner/language.js";

/**
 * Diagnostic severity levels.
 */
export const DIAGNOSTIC_SEVERITY = Object.freeze({
  ERROR: "error",
  WARNING: "warning",
  INFO: "info",
});

/**
 * Create a diagnostic object.
 *
 * @param {object} params
 * @param {string} params.code - Stable diagnostic code.
 * @param {string} params.severity - One of DIAGNOSTIC_SEVERITY values.
 * @param {string} params.message - Human-readable message.
 * @param {string} params.file - Repository-relative file path.
 * @param {number|null} params.line - One-based line number, or null.
 * @returns {object}
 */
export function createDiagnostic({ code, severity, message, file, line }) {
  return Object.freeze({
    code,
    severity,
    message,
    file,
    line,
  });
}

/**
 * Supported symbol kinds.
 */
export const SYMBOL_KINDS = Object.freeze({
  FUNCTION: "function",
  CLASS: "class",
  METHOD: "method",
  VARIABLE: "variable",
  TYPE: "type",
  INTERFACE: "interface",
  ENUM: "enum",
  CONSTANT: "constant",
  MODULE: "module",
  NAMESPACE: "namespace",
});

/**
 * Supported import kinds.
 */
export const IMPORT_KINDS = Object.freeze({
  STATIC: "static",
  DYNAMIC: "dynamic",
  REEXPORT: "reexport",
  REQUIRE: "require",
  INCLUDE: "include",
});

/**
 * Adapter interface contract.
 *
 * Each adapter must implement:
 *   - language: string identifier matching scanner classification
 *   - extensions: string[] of file extensions handled (without leading dot)
 *   - extract(text, filePath): returns { symbols, imports, diagnostics }
 */

/**
 * Symbol record.
 * @typedef {object} SymbolRecord
 * @property {string} id - Stable identifier: file:kind:name:startLine
 * @property {string} file - Repository-relative file path
 * @property {string} name - Symbol name
 * @property {string} kind - One of SYMBOL_KINDS
 * @property {number} startLine - One-based start line
 * @property {number} endLine - One-based end line
 * @property {boolean} exported - Whether the symbol is exported
 * @property {string} language - Source language identifier
 */

/**
 * Import edge record.
 * @typedef {object} ImportEdge
 * @property {string} id - Stable edge identifier
 * @property {string} from - Importing file path
 * @property {string|null} to - Resolved file path, or null if unresolved/external
 * @property {string} specifier - Raw import specifier
 * @property {string} kind - One of IMPORT_KINDS
 * @property {number} line - One-based source line
 * @property {boolean} resolved - Whether `to` is a repository file
 * @property {boolean} external - Whether the specifier is an external package
 * @property {object} resolution - Strategy and candidate order used
 */

/**
 * Adapter result.
 * @typedef {object} AdapterResult
 * @property {SymbolRecord[]} symbols - Extracted symbols
 * @property {ImportEdge[]} imports - Extracted import edges
 * @property {object[]} diagnostics - Per-file diagnostics
 */

/**
 * Base adapter class with shared utilities.
 */
export class BaseAdapter {
  /**
   * @param {string} language - Language identifier
   * @param {string[]} extensions - Handled extensions without leading dot
   */
  constructor(language, extensions) {
    this.language = language;
    this.extensions = extensions;
  }

  /**
   * Extract symbols and imports from file text.
   * Must be implemented by subclasses.
   *
   * @param {string} text - File contents (UTF-8 decoded)
   * @param {string} filePath - Repository-relative file path
   * @returns {AdapterResult}
   */
  extract(text, filePath) {
    throw new Error("extract() must be implemented by subclass");
  }

  /**
   * Generate a stable symbol ID.
   *
   * @param {string} filePath
   * @param {string} kind
   * @param {string} name
   * @param {number} startLine
   * @returns {string}
   */
  makeSymbolId(filePath, kind, name, startLine) {
    return `${filePath}:${kind}:${name}:${startLine}`;
  }

  /**
   * Generate a stable import edge ID.
   *
   * @param {string} fromFile
   * @param {string} specifier
   * @param {number} line
   * @returns {string}
   */
  makeImportId(fromFile, specifier, line) {
    return `${fromFile}:import:${specifier}:${line}`;
  }

  /**
   * Create a parse error diagnostic.
   *
   * @param {string} code
   * @param {string} message
   * @param {string} filePath
   * @param {number|null} line
   * @returns {object}
   */
  makeError(code, message, filePath, line) {
    return createDiagnostic({
      code: `PARSE_${this.language.toUpperCase()}_${code}`,
      severity: DIAGNOSTIC_SEVERITY.ERROR,
      message,
      file: filePath,
      line,
    });
  }

  /**
   * Create a parse warning diagnostic.
   *
   * @param {string} code
   * @param {string} message
   * @param {string} filePath
   * @param {number|null} line
   * @returns {object}
   */
  makeWarning(code, message, filePath, line) {
    return createDiagnostic({
      code: `PARSE_${this.language.toUpperCase()}_${code}`,
      severity: DIAGNOSTIC_SEVERITY.WARNING,
      message,
      file: filePath,
      line,
    });
  }

  /**
   * Create a parse info diagnostic.
   *
   * @param {string} code
   * @param {string} message
   * @param {string} filePath
   * @param {number|null} line
   * @returns {object}
   */
  makeInfo(code, message, filePath, line) {
    return createDiagnostic({
      code: `PARSE_${this.language.toUpperCase()}_${code}`,
      severity: DIAGNOSTIC_SEVERITY.INFO,
      message,
      file: filePath,
      line,
    });
  }
}

/**
 * Adapter registry for language dispatch.
 */
export class AdapterRegistry {
  constructor() {
    this.adapters = new Map();
    this.extensionMap = new Map();
  }

  /**
   * Register an adapter.
   *
   * @param {BaseAdapter} adapter
   */
  register(adapter) {
    this.adapters.set(adapter.language, adapter);
    for (const ext of adapter.extensions) {
      this.extensionMap.set(ext, adapter.language);
    }
  }

  /**
   * Get adapter by language.
   *
   * @param {string} language
   * @returns {BaseAdapter|undefined}
   */
  getByLanguage(language) {
    return this.adapters.get(language);
  }

  /**
   * Get adapter by file extension.
   *
   * @param {string} extension - Without leading dot
   * @returns {BaseAdapter|undefined}
   */
  getByExtension(extension) {
    const lang = this.extensionMap.get(extension);
    return lang ? this.adapters.get(lang) : undefined;
  }

  /**
   * Get adapter for a file path.
   *
   * @param {string} filePath
   * @returns {BaseAdapter|undefined}
   */
  getForFile(filePath) {
    const ext = filePath.split(".").pop()?.toLowerCase() ?? "";
    return this.getByExtension(ext);
  }

  /**
   * Get all registered languages.
   *
   * @returns {string[]}
   */
  getLanguages() {
    return [...this.adapters.keys()].sort();
  }
}

/**
 * Global adapter registry instance.
 */
export const adapterRegistry = new AdapterRegistry();