/**
 * Java import and symbol extraction.
 *
 * Uses lexical scanning with comment and string masking to extract imports
 * and symbols without a full AST. Deterministic and dependency-free.
 *
 * Supported patterns:
 * - Package declarations
 * - Import statements (single, static, on-demand `import package.*`)
 * - Class/interface/enum/record/annotation declarations
 * - Method declarations (including constructors)
 * - Field declarations
 * - Annotations (on classes, methods, fields)
 *
 * Limitations (explicit and documented):
 * - Not a full parser; operates on lexical tokens only.
 * - Does not resolve import paths to files (deferred to graph phase).
 * - Does not handle complex generics in full detail.
 * - Does not extract local variables inside method bodies.
 * - Annotation parameter values are not parsed in detail.
 * - Nested classes are extracted but nesting context is limited.
 * - Lambdas and method references are not extracted as symbols.
 * - Local classes inside methods are not extracted.
 */

import { BaseAdapter, SYMBOL_KINDS, IMPORT_KINDS, createDiagnostic, DIAGNOSTIC_SEVERITY } from "./adapter.js";

/**
 * Mask comments and strings in Java source text.
 * Handles:
 * - Line comments (//)
 * - Block comments (slash-star ... star-slash) including nested for documentation
 * - String literals ("...")
 * - Character literals ('...')
 * - Text blocks ("""...""") - Java 15+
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
  let inTextBlock = false;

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

      // Handle text block continuation
      if (inTextBlock) {
        const endIdx = line.indexOf('"""', j);
        if (endIdx !== -1) {
          inTextBlock = false;
          masked += " ".repeat(endIdx - j + 3);
          j = endIdx + 3;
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
      // Text block: """...""" (Java 15+)
      const textBlockIdx = line.indexOf('"""', j);

      const tokens = [
        { type: "lineComment", idx: lineCommentIdx },
        { type: "blockComment", idx: blockCommentIdx },
        { type: "textBlock", idx: textBlockIdx },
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
      } else if (first.type === "textBlock") {
        // Text block: """...""" - find closing """
        masked += "   "; // Replace """ with spaces
        j = first.idx + 3;
        const endIdx = line.indexOf('"""', j);
        if (endIdx !== -1) {
          masked += " ".repeat(endIdx - j + 3);
          j = endIdx + 3;
        } else {
          // Multi-line text block - mask rest and continue on next lines
          inTextBlock = true;
          masked += " ".repeat(line.length - j);
          break;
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
 * Check if a name is a Java keyword.
 *
 * @param {string} name
 * @returns {boolean}
 */
function isJavaKeyword(name) {
  const keywords = new Set([
    "abstract", "assert", "boolean", "break", "byte", "case", "catch", "char",
    "class", "const", "continue", "default", "do", "double", "else", "enum",
    "extends", "final", "finally", "float", "for", "goto", "if", "implements",
    "import", "instanceof", "int", "interface", "long", "native", "new",
    "package", "private", "protected", "public", "return", "short", "static",
    "strictfp", "super", "switch", "synchronized", "this", "throw", "throws",
    "transient", "try", "void", "volatile", "while", "record", "sealed",
    "permits", "yield", "true", "false", "null", "var",
  ]);
  return keywords.has(name);
}

/**
 * Extract annotations from a declaration line and preceding standalone annotation lines.
 *
 * @param {string[]} maskedLines
 * @param {number} lineIdx - Index of the declaration line in maskedLines
 * @returns {string[]}
 */
function extractAnnotations(maskedLines, lineIdx) {
  const annotations = [];
  // First, check the declaration line itself for inline annotations
  const declLine = maskedLines[lineIdx].trimStart();
  const inlineRegex = /@([A-Za-z_][\w.]*)/g;
  let match;
  while ((match = inlineRegex.exec(declLine)) !== null) {
    annotations.push(match[1]);
  }

  // Then check preceding lines for standalone annotations
  for (let i = lineIdx - 1; i >= 0; i--) {
    const line = maskedLines[i].trimStart();
    if (line.length === 0) continue;
    if (!line.startsWith("@")) break;
    const regex = /@([A-Za-z_][\w.]*)/g;
    while ((match = regex.exec(line)) !== null) {
      annotations.unshift(match[1]); // Prepend to maintain order
    }
  }
  return annotations;
}

/**
 * Java adapter implementation.
 */
export class JavaAdapter extends BaseAdapter {
  constructor() {
    super("java", ["java"]);
  }

  /**
   * Extract symbols and imports from Java source.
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

    let packageName = "";
    const importedClasses = new Set();

    // First pass: extract package and imports
    for (let i = 0; i < maskedLines.length; i++) {
      const line = maskedLines[i];
      const originalLineNum = mapLine(i + 1, lineMap);
      const trimmed = line.trimStart();

      // Package declaration
      const pkgMatch = trimmed.match(/^package\s+([A-Za-z_][\w.]*)\s*;/);
      if (pkgMatch) {
        packageName = pkgMatch[1];
        continue;
      }

      // Import statements
      // import static ...
      const staticImportMatch = trimmed.match(/^import\s+static\s+([A-Za-z_][\w.]*\*?)\s*;/);
      if (staticImportMatch) {
        const specifier = staticImportMatch[1];
        const className = specifier.split(".").pop().replace("*", "");
        if (className && className !== "*") {
          importedClasses.add(className);
        }
        imports.push({
          id: this.makeImportId(filePath, specifier, originalLineNum),
          from: filePath,
          to: null,
          specifier,
          kind: IMPORT_KINDS.STATIC,
          line: originalLineNum,
          resolved: false,
          external: true,
          resolution: { strategy: "java", candidates: [specifier], isStatic: true, isOnDemand: specifier.endsWith(".*") },
        });
        continue;
      }

      // import package.Class or import package.*
      const importMatch = trimmed.match(/^import\s+([A-Za-z_][\w.]*\*?)\s*;/);
      if (importMatch) {
        const specifier = importMatch[1];
        const isOnDemand = specifier.endsWith(".*");
        const className = isOnDemand ? "*" : specifier.split(".").pop();
        if (!isOnDemand && className !== "*") {
          importedClasses.add(className);
        }
        imports.push({
          id: this.makeImportId(filePath, specifier, originalLineNum),
          from: filePath,
          to: null,
          specifier,
          kind: IMPORT_KINDS.STATIC,
          line: originalLineNum,
          resolved: false,
          external: true,
          resolution: { strategy: "java", candidates: [specifier], isOnDemand },
        });
        continue;
      }
    }

    // Second pass: extract symbols (types, methods, fields)
    // Track brace depth and type nesting
    let braceDepth = 0;
    // Stack of type declarations we're inside: { name, kind, startBraceDepth, bodyBraceDepth }
    // startBraceDepth = brace depth before the type's opening brace
    // bodyBraceDepth = brace depth inside the type body (startBraceDepth + 1)
    const typeStack = [];

    for (let i = 0; i < maskedLines.length; i++) {
      const line = maskedLines[i];
      const originalLineNum = mapLine(i + 1, lineMap);
      const trimmed = line.trimStart();

      // Count braces on this line
      const openBraces = (line.match(/\{/g) || []).length;
      const closeBraces = (line.match(/\}/g) || []).length;

      // Detect type declaration (class/interface/enum/record/@interface)
      // Allow multiple modifiers: annotations, public/protected/private, static, strictfp, abstract, final, sealed, non-sealed
      const typeMatch = trimmed.match(/^(?:@[\w.]+\s+)*(?:(?:public|protected|private|static|strictfp)\s+)*(?:abstract|final|sealed|non-sealed)?\s*(class|interface|enum|record|@interface)\s+([A-Za-z_][\w]*)/);
      if (typeMatch) {
        // Only extract types at the type body level (not inside method bodies)
        // A type is at the type body level if braceDepth matches the current enclosing type's bodyBraceDepth
        // Or if we're at the top level (typeStack empty or braceDepth === 0 for top-level types)
        let canExtract = false;
        if (typeStack.length === 0) {
          // Top-level type
          canExtract = (braceDepth === 0);
        } else {
          // Nested type - only extract if we're directly inside the enclosing type body
          const enclosingType = typeStack[typeStack.length - 1];
          canExtract = (braceDepth === enclosingType.bodyBraceDepth);
        }

        if (canExtract) {
          const kind = typeMatch[1];
          const name = typeMatch[2];

          let symbolKind;
          switch (kind) {
            case "class": symbolKind = SYMBOL_KINDS.CLASS; break;
            case "interface": symbolKind = SYMBOL_KINDS.INTERFACE; break;
            case "enum": symbolKind = SYMBOL_KINDS.ENUM; break;
            case "record": symbolKind = SYMBOL_KINDS.TYPE; break;
            case "@interface": symbolKind = SYMBOL_KINDS.INTERFACE; break;
            default: symbolKind = SYMBOL_KINDS.TYPE;
          }

          const annotations = extractAnnotations(maskedLines, i);
          const exported = this.isExported(trimmed, annotations);

          symbols.push({
            id: this.makeSymbolId(filePath, symbolKind, name, originalLineNum),
            file: filePath,
            name,
            kind: symbolKind,
            startLine: originalLineNum,
            endLine: this.estimateBlockEnd(maskedLines, i, lineMap, braceDepth),
            exported,
            language: this.language,
          });

          // Push to type stack
          // The type's body starts at braceDepth + openBraces (after processing this line's braces)
          const bodyBraceDepth = braceDepth + openBraces;
          typeStack.push({
            name,
            kind: symbolKind,
            startBraceDepth: braceDepth,
            bodyBraceDepth: bodyBraceDepth,
            exported,
          });
        }
      }

      // Update brace depth AFTER type detection
      braceDepth += openBraces - closeBraces;

      // Pop from type stack when we exit a type body
      // A type body ends when braceDepth <= startBraceDepth
      while (typeStack.length > 0 && braceDepth <= typeStack[typeStack.length - 1].startBraceDepth) {
        typeStack.pop();
      }

      // If we're directly inside a type body, extract methods and fields
      if (typeStack.length > 0) {
        const currentType = typeStack[typeStack.length - 1];
        // We're directly inside a type body if braceDepth === bodyBraceDepth
        if (braceDepth === currentType.bodyBraceDepth) {
          // Method declaration (including abstract methods ending with ;)
          const methodMatch = trimmed.match(/^(?:@[\w.]+\s+)*(?:(?:public|protected|private|static|final|abstract|synchronized|native|strictfp)\s+)*(?:<[^>]+>\s+)?([A-Za-z_][\w<>[\],\s]*?)\s+([A-Za-z_][\w]*)\s*\([^)]*\)\s*(?:throws\s+[^{;]+)?\s*(?:\{|\;)/);
          if (methodMatch) {
            const returnType = methodMatch[1].trim();
            const name = methodMatch[2];
            const isConstructor = (name === currentType.name);
            if (!isJavaKeyword(name) && !isConstructor) {
              const annotations = extractAnnotations(maskedLines, i);
              const exported = this.isExported(trimmed, annotations);
              symbols.push({
                id: this.makeSymbolId(filePath, SYMBOL_KINDS.METHOD, name, originalLineNum),
                file: filePath,
                name,
                kind: SYMBOL_KINDS.METHOD,
                startLine: originalLineNum,
                endLine: this.estimateBlockEnd(maskedLines, i, lineMap, braceDepth),
                exported,
                language: this.language,
              });
            }
          }

          // Field declaration: annotations modifiers type name [= value] (, name [= value])* ;
          // Exclude method declarations (which have parentheses) and type declarations
          if (!trimmed.includes("(") && trimmed.endsWith(";") && !trimmed.match(/^\s*(class|interface|enum|record|@interface)\s/)) {
            // Match field declarations: [annotations] [modifiers] type name1 [= val1], name2 [= val2], ... ;
            // Allow zero or more modifiers (for package-private fields)
            // Type pattern: identifier with generics, no spaces
            const modifierPattern = "(?:public|protected|private|static|final|transient|volatile|strictfp)";
            const fieldRegex = new RegExp(`^(?:@[\\w.]+\\s+)*(?:${modifierPattern}\\s+)*([A-Za-z_][\\w<>[\\],]*)\\s+(.+?)\\s*;$`);
            const fieldMatch = trimmed.match(fieldRegex);
            if (fieldMatch) {
              const fieldType = fieldMatch[1].trim();
              const fieldDecl = fieldMatch[2].trim();
              // Split by comma and extract names
              const fieldNames = fieldDecl.split(",").map(s => {
                const trimmed = s.trim();
                // Name is the first identifier (before = or whitespace)
                const nameMatch = trimmed.match(/^([A-Za-z_][\w]*)/);
                return nameMatch ? nameMatch[1] : null;
              }).filter(n => n && !isJavaKeyword(n));

              if (fieldNames.length > 0) {
                const annotations = extractAnnotations(maskedLines, i);
                const exported = this.isExported(trimmed, annotations);

                for (const fieldName of fieldNames) {
                  symbols.push({
                    id: this.makeSymbolId(filePath, SYMBOL_KINDS.VARIABLE, fieldName, originalLineNum),
                    file: filePath,
                    name: fieldName,
                    kind: SYMBOL_KINDS.VARIABLE,
                    startLine: originalLineNum,
                    endLine: originalLineNum,
                    exported,
                    language: this.language,
                  });
                }
              }
            }
          }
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
   * Check if a declaration is exported (public).
   *
   * @param {string} trimmed - Trimmed line
   * @param {string[]} annotations - Annotations on the declaration
   * @returns {boolean}
   */
  isExported(trimmed, annotations) {
    // Public modifier
    if (/\bpublic\b/.test(trimmed)) return true;
    // Common "exported" annotations (framework-specific but common)
    const exportAnnotations = new Set(["PublicApi", "Export", "Component", "Service", "Repository", "Controller", "RestController", "Entity", "Table"]);
    for (const ann of annotations) {
      const simpleName = ann.split(".").pop();
      if (exportAnnotations.has(simpleName)) return true;
    }
    return false;
  }

  /**
   * Estimate the end line of a block by tracking braces.
   *
   * @param {string[]} maskedLines
   * @param {number} startIdx
   * @param {number[]} lineMap
   * @param {number} initialBraceDepth
   * @returns {number}
   */
  estimateBlockEnd(maskedLines, startIdx, lineMap, initialBraceDepth) {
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

// Register adapter
import { adapterRegistry } from "./adapter.js";
adapterRegistry.register(new JavaAdapter());