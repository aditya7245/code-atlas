/**
 * Module resolver for dependency graph construction.
 *
 * Resolves import specifiers to repository file paths with deterministic
 * fallback and explicit unresolved-edge reporting.
 */

import { pathToFileURL } from "node:url";

/**
 * Resolution strategy identifiers.
 */
export const RESOLUTION_STRATEGY = Object.freeze({
  RELATIVE: "relative",
  ABSOLUTE: "absolute",
  PACKAGE: "package",
  EXTERNAL: "external",
  UNRESOLVED: "unresolved",
  AMBIGUOUS: "ambiguous",
});

/**
 * File extensions by language for resolver fallback.
 */
const EXTENSIONS_BY_LANGUAGE = Object.freeze({
  javascript: [".js", ".jsx", ".mjs", ".cjs", "/index.js", "/index.jsx", "/index.mjs", "/index.cjs"],
  typescript: [".ts", ".tsx", "/index.ts", "/index.tsx"],
  python: [".py", "/__init__.py"],
  java: [".java"],
  go: [".go"],
  cpp: [".h", ".hpp", ".hxx", ".hh", ".c", ".cc", ".cpp", ".cxx"],
  unknown: [],
});

/**
 * Build a file index for fast lookup.
 *
 * @param {object[]} files - FileRecord[] from discovery/profiling
 * @returns {Map<string, object>} Map from normalized path to file record
 */
export function buildFileIndex(files) {
  const index = new Map();
  for (const file of files) {
    index.set(file.path, file);
  }
  return index;
}

/**
 * Normalize a path to POSIX separators and collapse segments.
 * Resolves . and .. segments.
 *
 * @param {string} path
 * @returns {string}
 */
function normalizePath(path) {
  if (!path) return path;
  let normalized = path.replace(/\\/g, "/");
  // Split into segments and resolve . and ..
  const segments = normalized.split("/").filter((s) => s !== "");
  const resolved = [];
  for (const seg of segments) {
    if (seg === ".") continue;
    if (seg === "..") {
      if (resolved.length > 0) resolved.pop();
    } else {
      resolved.push(seg);
    }
  }
  normalized = resolved.join("/");
  // Collapse duplicate slashes (should not be needed but safe)
  normalized = normalized.replace(/\/+/g, "/");
  // Remove trailing slash unless root
  if (normalized.length > 1 && normalized.endsWith("/")) {
    normalized = normalized.slice(0, -1);
  }
  return normalized;
}

/**
 * Resolve a relative import specifier against an importing file.
 *
 * @param {string} specifier - Import specifier (e.g., "./utils", "../lib")
 * @param {string} fromFile - Importing file path (repository-relative)
 * @param {Map<string, object>} fileIndex - File index from buildFileIndex
 * @param {string} language - Language of the importing file
 * @returns {{ resolved: string|null, candidates: string[], strategy: string }}
 */
export function resolveRelative(specifier, fromFile, fileIndex, language) {
  const fromDir = fromFile.includes("/")
    ? fromFile.substring(0, fromFile.lastIndexOf("/"))
    : "";
  let basePath = fromDir ? `${fromDir}/${specifier}` : specifier;
  basePath = normalizePath(basePath);

  // Handle explicit file extensions first
  if (basePath.includes(".") && !basePath.endsWith("/")) {
    const candidate = basePath;
    if (fileIndex.has(candidate)) {
      return {
        resolved: candidate,
        candidates: [candidate],
        strategy: RESOLUTION_STRATEGY.RELATIVE,
      };
    }
    // Explicit extension but file doesn't exist - unresolved, not ambiguous
    return {
      resolved: null,
      candidates: [candidate],
      strategy: RESOLUTION_STRATEGY.RELATIVE,
    };
  }

  // Try language-specific extensions first, then all extensions as fallback
  // Track all candidates checked for diagnostics
  const languageExtensions = EXTENSIONS_BY_LANGUAGE[language] ?? EXTENSIONS_BY_LANGUAGE.unknown;
  const allExtensions = new Set();
  for (const exts of Object.values(EXTENSIONS_BY_LANGUAGE)) {
    for (const ext of exts) {
      allExtensions.add(ext);
    }
  }
  const fallbackExtensions = [...allExtensions].filter((ext) => !languageExtensions.includes(ext));

  const matchingCandidates = [];
  const allCandidates = [];
  const seen = new Set();

  // First try language-specific extensions
  for (const ext of languageExtensions) {
    const candidate = normalizePath(`${basePath}${ext}`);
    if (!seen.has(candidate)) {
      allCandidates.push(candidate);
      seen.add(candidate);
      if (fileIndex.has(candidate)) {
        matchingCandidates.push(candidate);
      }
    }
  }

  // If no matches, try fallback extensions
  if (matchingCandidates.length === 0) {
    for (const ext of fallbackExtensions) {
      const candidate = normalizePath(`${basePath}${ext}`);
      if (!seen.has(candidate)) {
        allCandidates.push(candidate);
        seen.add(candidate);
        if (fileIndex.has(candidate)) {
          matchingCandidates.push(candidate);
        }
      }
    }
  }

  if (matchingCandidates.length === 1) {
    return {
      resolved: matchingCandidates[0],
      candidates: allCandidates,
      strategy: RESOLUTION_STRATEGY.RELATIVE,
    };
  }

  if (matchingCandidates.length > 1) {
    return {
      resolved: null,
      candidates: allCandidates,
      strategy: RESOLUTION_STRATEGY.RELATIVE,
    };
  }

  // No matches found - return only language-specific candidates for diagnostics
  const languageCandidates = allCandidates.filter(c => 
    languageExtensions.some(ext => c.endsWith(ext))
  );
  return {
    resolved: null,
    candidates: languageCandidates.length > 0 ? languageCandidates : allCandidates,
    strategy: RESOLUTION_STRATEGY.RELATIVE,
  };
}

/**
 * Resolve a package/absolute import specifier.
 *
 * @param {string} specifier - Import specifier (e.g., "lodash", "@/utils")
 * @param {string} fromFile - Importing file path
 * @param {Map<string, object>} fileIndex - File index
 * @param {object} options - Resolution options
 * @param {string[]} options.packageRoots - Additional package root directories
 * @param {Map<string, string>} options.aliases - Path aliases (e.g., "@/*" -> "src/*")
 * @param {string} language - Language of the importing file
 * @returns {{ resolved: string|null, candidates: string[], strategy: string }}
 */
export function resolvePackage(specifier, fromFile, fileIndex, options = {}, language) {
  const { packageRoots = [], aliases = new Map() } = options;
  const candidates = [];

  // Check aliases first (e.g., @/utils -> src/utils)
  for (const [alias, target] of aliases) {
    if (specifier.startsWith(alias)) {
      const remainder = specifier.slice(alias.length);
      const aliasedPath = normalizePath(target + remainder);
      // Check if the aliased path exists directly
      if (fileIndex.has(aliasedPath)) {
        return { resolved: aliasedPath, candidates: [aliasedPath], strategy: RESOLUTION_STRATEGY.PACKAGE };
      }
      // Try with extensions
      const extensions = EXTENSIONS_BY_LANGUAGE[language] ?? EXTENSIONS_BY_LANGUAGE.unknown;
      for (const ext of extensions) {
        const candidate = normalizePath(`${aliasedPath}${ext}`);
        if (fileIndex.has(candidate)) {
          return { resolved: candidate, candidates: [candidate], strategy: RESOLUTION_STRATEGY.PACKAGE };
        }
      }
      // Not found, continue to other resolution strategies
    }
  }

  // Check if it's a relative import that wasn't caught (starts with . or /)
  if (specifier.startsWith(".") || specifier.startsWith("/")) {
    return resolveRelative(specifier, fromFile, fileIndex, language);
  }

  // Try package roots (e.g., src/, lib/)
  for (const root of packageRoots) {
    const basePath = normalizePath(`${root}/${specifier}`);
    const extensions = EXTENSIONS_BY_LANGUAGE[language] ?? EXTENSIONS_BY_LANGUAGE.unknown;

    for (const ext of extensions) {
      const candidate = normalizePath(`${basePath}${ext}`);
      candidates.push(candidate);
      if (fileIndex.has(candidate)) {
        return {
          resolved: candidate,
          candidates,
          strategy: RESOLUTION_STRATEGY.PACKAGE,
        };
      }
    }

    // Try as directory with index files
    for (const ext of extensions.filter((e) => e.startsWith("/index."))) {
      const candidate = normalizePath(`${basePath}${ext}`);
      candidates.push(candidate);
      if (fileIndex.has(candidate)) {
        return {
          resolved: candidate,
          candidates,
          strategy: RESOLUTION_STRATEGY.PACKAGE,
        };
      }
    }
  }

  // Heuristic: if specifier has no path separator (bare import like "lodash", "react")
  // and didn't resolve under any package root, treat as unresolved package.
  // This avoids generating many candidates for known external packages.
  const isBareImport = !specifier.includes("/") && !specifier.includes("\\");
  if (isBareImport) {
    return { resolved: null, candidates: [specifier], strategy: RESOLUTION_STRATEGY.PACKAGE };
  }

  // Try repository root for path-like specifiers (e.g., "utils/helper")
  const extensions = EXTENSIONS_BY_LANGUAGE[language] ?? EXTENSIONS_BY_LANGUAGE.unknown;
  for (const ext of extensions) {
    const candidate = normalizePath(`${specifier}${ext}`);
    candidates.push(candidate);
    if (fileIndex.has(candidate)) {
      return {
        resolved: candidate,
        candidates,
        strategy: RESOLUTION_STRATEGY.PACKAGE,
      };
    }
  }

  return {
    resolved: null,
    candidates,
    strategy: RESOLUTION_STRATEGY.PACKAGE,
  };
}

/**
 * Resolve C/C++ #include directives.
 *
 * @param {string} specifier - Include specifier (e.g., "stdio.h", "myheader.h")
 * @param {string} fromFile - Importing file path
 * @param {Map<string, object>} fileIndex - File index
 * @param {object} options - Resolution options
 * @param {string[]} options.includePaths - Additional include directories
 * @param {boolean} options.isSystem - Whether the include uses angle brackets
 * @returns {{ resolved: string|null, candidates: string[], strategy: string }}
 */
export function resolveInclude(specifier, fromFile, fileIndex, options = {}) {
  const { includePaths = [], isSystem = false } = options;
  const candidates = [];

  // System includes are always external - don't search local paths
  if (isSystem) {
    return { resolved: null, candidates: [specifier], strategy: RESOLUTION_STRATEGY.EXTERNAL };
  }

  const fromDir = fromFile.includes("/")
    ? fromFile.substring(0, fromFile.lastIndexOf("/"))
    : "";

  // For local includes, search from the including file's directory first
  const localPath = normalizePath(`${fromDir}/${specifier}`);
  if (fileIndex.has(localPath)) {
    return {
      resolved: localPath,
      candidates: [localPath],
      strategy: RESOLUTION_STRATEGY.RELATIVE,
    };
  }
  candidates.push(localPath);

  // Search include paths
  for (const includePath of includePaths) {
    const candidate = normalizePath(`${includePath}/${specifier}`);
    candidates.push(candidate);
    if (fileIndex.has(candidate)) {
      return {
        resolved: candidate,
        candidates,
        strategy: isSystem ? RESOLUTION_STRATEGY.PACKAGE : RESOLUTION_STRATEGY.RELATIVE,
      };
    }
  }

  // Search repository root
  const rootCandidate = normalizePath(specifier);
  candidates.push(rootCandidate);
  if (fileIndex.has(rootCandidate)) {
    return {
      resolved: rootCandidate,
      candidates,
      strategy: isSystem ? RESOLUTION_STRATEGY.PACKAGE : RESOLUTION_STRATEGY.RELATIVE,
    };
  }

  return {
    resolved: null,
    candidates,
    strategy: isSystem ? RESOLUTION_STRATEGY.PACKAGE : RESOLUTION_STRATEGY.RELATIVE,
  };
}

/**
 * Resolve Python imports.
 *
 * @param {string} specifier - Import specifier (e.g., "os", ".utils", "..pkg.mod")
 * @param {string} fromFile - Importing file path
 * @param {Map<string, object>} fileIndex - File index
 * @param {object} options - Resolution options
 * @param {string[]} options.packageRoots - Package root directories
 * @returns {{ resolved: string|null, candidates: string[], strategy: string }}
 */
export function resolvePython(specifier, fromFile, fileIndex, options = {}) {
  const { packageRoots = [] } = options;
  const candidates = [];

  // Handle relative imports (starting with .)
  if (specifier.startsWith(".")) {
    const fromDir = fromFile.includes("/")
      ? fromFile.substring(0, fromFile.lastIndexOf("/"))
      : "";

    // Count leading dots for relative level
    // In Python: . = current package (level 0), .. = parent (level 1), etc.
    let dotCount = 0;
    while (dotCount < specifier.length && specifier[dotCount] === ".") {
      dotCount++;
    }
    // Single dot means current package (level 0), each additional dot goes up one level.
    // For filesystem-relative resolution (heuristic), use dotCount as levels up.
    const level = dotCount === 1 ? 0 : dotCount;
    const modulePart = specifier.slice(dotCount);

    // Go up `level` directories from fromDir
    let baseDir = fromDir;
    for (let i = 0; i < level; i++) {
      if (baseDir.includes("/")) {
        baseDir = baseDir.substring(0, baseDir.lastIndexOf("/"));
      } else {
        baseDir = "";
      }
    }

    if (modulePart) {
      // Convert module path to file path
      const modulePath = modulePart.replace(/\./g, "/");
      const basePath = baseDir ? `${baseDir}/${modulePath}` : modulePath;

      // Try as file
      for (const ext of [".py", "/__init__.py"]) {
        const candidate = normalizePath(`${basePath}${ext}`);
        candidates.push(candidate);
        if (fileIndex.has(candidate)) {
          return {
            resolved: candidate,
            candidates,
            strategy: RESOLUTION_STRATEGY.RELATIVE,
          };
        }
      }
    } else {
      // Importing the package itself (e.g., from . import x)
      for (const ext of [".py", "/__init__.py"]) {
        const candidate = normalizePath(`${baseDir}${ext}`);
        candidates.push(candidate);
        if (fileIndex.has(candidate)) {
          return {
            resolved: candidate,
            candidates,
            strategy: RESOLUTION_STRATEGY.RELATIVE,
          };
        }
      }
    }

    return { resolved: null, candidates, strategy: RESOLUTION_STRATEGY.RELATIVE };
  }

  // Absolute import - try package roots
  const modulePath = specifier.replace(/\./g, "/");

  for (const root of packageRoots) {
    const basePath = normalizePath(`${root}/${modulePath}`);

    for (const ext of [".py", "/__init__.py"]) {
      const candidate = normalizePath(`${basePath}${ext}`);
      candidates.push(candidate);
      if (fileIndex.has(candidate)) {
        return {
          resolved: candidate,
          candidates,
          strategy: RESOLUTION_STRATEGY.PACKAGE,
        };
      }
    }
  }

  // Try from repository root
  const rootPath = normalizePath(modulePath);
  for (const ext of [".py", "/__init__.py"]) {
    const candidate = normalizePath(`${rootPath}${ext}`);
    candidates.push(candidate);
    if (fileIndex.has(candidate)) {
      return {
        resolved: candidate,
        candidates,
        strategy: RESOLUTION_STRATEGY.PACKAGE,
      };
    }
  }

  return { resolved: null, candidates, strategy: RESOLUTION_STRATEGY.PACKAGE };
}

/**
 * Resolve Java imports.
 *
 * @param {string} specifier - Import specifier (e.g., "com.example.Foo", "com.example.*")
 * @param {string} fromFile - Importing file path
 * @param {Map<string, object>} fileIndex - File index
 * @param {object} options - Resolution options
 * @param {string[]} options.sourceRoots - Source root directories (e.g., ["src/main/java"])
 * @returns {{ resolved: string|null, candidates: string[], strategy: string }}
 */
export function resolveJava(specifier, fromFile, fileIndex, options = {}) {
  const { sourceRoots = [] } = options;
  const candidates = [];

  // Handle on-demand imports (package.*) - these are external/package level
  if (specifier.endsWith(".*")) {
    return { resolved: null, candidates: [specifier], strategy: RESOLUTION_STRATEGY.EXTERNAL };
  }

  // Convert package.class to path
  const className = specifier.substring(specifier.lastIndexOf(".") + 1);
  const packagePath = specifier.substring(0, specifier.lastIndexOf(".")).replace(/\./g, "/");

  for (const root of sourceRoots) {
    const basePath = normalizePath(`${root}/${packagePath}/${className}.java`);
    candidates.push(basePath);
    if (fileIndex.has(basePath)) {
      return {
        resolved: basePath,
        candidates,
        strategy: RESOLUTION_STRATEGY.PACKAGE,
      };
    }
  }

  // Try from repository root
  const rootPath = normalizePath(`${packagePath}/${className}.java`);
  candidates.push(rootPath);
  if (fileIndex.has(rootPath)) {
    return {
      resolved: rootPath,
      candidates,
      strategy: RESOLUTION_STRATEGY.PACKAGE,
    };
  }

  return { resolved: null, candidates, strategy: RESOLUTION_STRATEGY.PACKAGE };
}

/**
 * Resolve Go imports.
 *
 * @param {string} specifier - Import specifier (e.g., "fmt", "github.com/user/pkg", "./local")
 * @param {string} fromFile - Importing file path
 * @param {Map<string, object>} fileIndex - File index
 * @param {object} options - Resolution options
 * @param {string} options.modulePath - Module path from go.mod (e.g., "github.com/user/repo")
 * @param {string[]} options.vendorDirs - Vendor directories
 * @returns {{ resolved: string|null, candidates: string[], strategy: string }}
 */
export function resolveGo(specifier, fromFile, fileIndex, options = {}) {
  const { modulePath = "", vendorDirs = [] } = options;
  const candidates = [];

  // Handle relative imports
  if (specifier.startsWith(".") || specifier.startsWith("/")) {
    const fromDir = fromFile.includes("/")
      ? fromFile.substring(0, fromFile.lastIndexOf("/"))
      : "";
    const basePath = fromDir ? normalizePath(`${fromDir}/${specifier}`) : specifier;

    if (fileIndex.has(basePath)) {
      return { resolved: basePath, candidates: [basePath], strategy: RESOLUTION_STRATEGY.RELATIVE };
    }

    // Try with .go extension
    const withExt = normalizePath(`${basePath}.go`);
    candidates.push(withExt);
    if (fileIndex.has(withExt)) {
      return { resolved: withExt, candidates, strategy: RESOLUTION_STRATEGY.RELATIVE };
    }

    return { resolved: null, candidates, strategy: RESOLUTION_STRATEGY.RELATIVE };
  }

  // Check vendor directories first
  for (const vendorDir of vendorDirs) {
    const candidate = normalizePath(`${vendorDir}/${specifier}`);
    candidates.push(candidate);
    if (fileIndex.has(candidate)) {
      return { resolved: candidate, candidates, strategy: RESOLUTION_STRATEGY.PACKAGE };
    }
    // Try with .go
    const withExt = normalizePath(`${candidate}.go`);
    candidates.push(withExt);
    if (fileIndex.has(withExt)) {
      return { resolved: withExt, candidates, strategy: RESOLUTION_STRATEGY.PACKAGE };
    }
  }

  // If module path is known and specifier doesn't contain path separator,
  // it's likely a standard library or external package
  if (modulePath && !specifier.includes("/") && !specifier.includes("\\")) {
    return { resolved: null, candidates: [specifier], strategy: RESOLUTION_STRATEGY.EXTERNAL };
  }

  // Try module-relative path
  // In Go, if modulePath is "example.com/mod" and specifier is "example.com/mod/pkg",
  // the file is at "pkg/" relative to repo root. Look for .go files in that directory.
  if (modulePath && specifier.startsWith(modulePath + "/")) {
    const relativePath = specifier.slice(modulePath.length + 1);
    const candidate = normalizePath(relativePath);
    candidates.push(candidate);
    if (fileIndex.has(candidate)) {
      return { resolved: candidate, candidates, strategy: RESOLUTION_STRATEGY.PACKAGE };
    }
    const withExt = normalizePath(`${candidate}.go`);
    candidates.push(withExt);
    if (fileIndex.has(withExt)) {
      return { resolved: withExt, candidates, strategy: RESOLUTION_STRATEGY.PACKAGE };
    }
    // Look for .go files in the directory
    const dirPrefix = candidate + "/";
    for (const filePath of fileIndex.keys()) {
      if (filePath.startsWith(dirPrefix) && filePath.endsWith(".go")) {
        return { resolved: filePath, candidates: [...candidates, filePath], strategy: RESOLUTION_STRATEGY.PACKAGE };
      }
    }
  }

  // Also try modulePath/specifier as-is (for cases where module root != repo root)
  if (modulePath) {
    const candidate = normalizePath(`${modulePath}/${specifier}`);
    candidates.push(candidate);
    if (fileIndex.has(candidate)) {
      return { resolved: candidate, candidates, strategy: RESOLUTION_STRATEGY.PACKAGE };
    }
    const withExt = normalizePath(`${candidate}.go`);
    candidates.push(withExt);
    if (fileIndex.has(withExt)) {
      return { resolved: withExt, candidates, strategy: RESOLUTION_STRATEGY.PACKAGE };
    }
  }

  return { resolved: null, candidates, strategy: RESOLUTION_STRATEGY.PACKAGE };
}

/**
 * Main resolution function. Dispatches to language-specific resolver.
 *
 * @param {object} importEdge - ImportEdge from parser
 * @param {Map<string, object>} fileIndex - File index
 * @param {object} options - Resolution options
 * @returns {object} Resolved import with resolution metadata
 */
export function resolveImport(importEdge, fileIndex, options = {}) {
  const { specifier, kind, from, language } = importEdge;

  // Skip already resolved or external
  if (importEdge.resolved || importEdge.external) {
    return {
      ...importEdge,
      resolution: {
        strategy: importEdge.external ? RESOLUTION_STRATEGY.EXTERNAL : RESOLUTION_STRATEGY.RELATIVE,
        candidates: importEdge.resolved ? [importEdge.resolved] : [],
      },
    };
  }

  let result;

  switch (language) {
    case "javascript":
    case "typescript":
      if (kind === "dynamic") {
        // Dynamic imports with literal strings
        result = resolvePackage(specifier, from, fileIndex, options, language);
      } else if (specifier.startsWith(".") || specifier.startsWith("/")) {
        result = resolveRelative(specifier, from, fileIndex, language);
      } else {
        result = resolvePackage(specifier, from, fileIndex, options, language);
        // Bare imports (no path separator) are external packages
        if (!specifier.includes("/") && !specifier.includes("\\")) {
          result = { ...result, strategy: RESOLUTION_STRATEGY.EXTERNAL };
        }
      }
      break;

    case "python":
      result = resolvePython(specifier, from, fileIndex, options);
      break;

    case "java":
      result = resolveJava(specifier, from, fileIndex, options);
      break;

    case "go":
      result = resolveGo(specifier, from, fileIndex, options);
      break;

    case "cpp":
      // Check if it's a system include (from adapter)
      const isSystem = importEdge.resolution?.isSystem ?? false;
      result = resolveInclude(specifier, from, fileIndex, { ...options, isSystem });
      break;

    default:
      result = { resolved: null, candidates: [], strategy: RESOLUTION_STRATEGY.UNRESOLVED };
  }

  const isResolved = !!result.resolved && fileIndex.has(result.resolved);
  const isExternal = result.strategy === RESOLUTION_STRATEGY.EXTERNAL;
  // Ambiguous only if multiple candidates actually exist in fileIndex
  const matchingCandidates = result.candidates.filter(c => fileIndex.has(c));
  const isAmbiguous = !isResolved && !isExternal && matchingCandidates.length > 1;

  return {
    ...importEdge,
    to: isResolved ? result.resolved : null,
    resolved: isResolved,
    external: isExternal,
    resolution: {
      strategy: isAmbiguous
        ? RESOLUTION_STRATEGY.AMBIGUOUS
        : isExternal
        ? RESOLUTION_STRATEGY.EXTERNAL
        : isResolved
        ? result.strategy
        : RESOLUTION_STRATEGY.UNRESOLVED,
      candidates: result.candidates,
    },
  };
}

/**
 * Resolve all imports in a batch.
 *
 * @param {object[]} imports - ImportEdge[] from parser
 * @param {object[]} files - FileRecord[] from discovery
 * @param {object} options - Resolution options
 * @returns {{ imports: object[], unresolved: object[] }}
 */
export function resolveImports(imports, files, options = {}) {
  const fileIndex = buildFileIndex(files);
  const resolvedImports = [];
  const unresolvedDiagnostics = [];

  for (const imp of imports) {
    const resolved = resolveImport(imp, fileIndex, options);
    resolvedImports.push(resolved);

    if (!resolved.resolved && !resolved.external) {
      let code = "IMPORT_UNRESOLVED";
      let message = `Unresolved import: ${imp.specifier}`;
      if (resolved.resolution.strategy === RESOLUTION_STRATEGY.AMBIGUOUS) {
        code = "IMPORT_AMBIGUOUS";
        message = `Ambiguous import: ${imp.specifier} (candidates: ${resolved.resolution.candidates.join(", ")})`;
      }

      unresolvedDiagnostics.push({
        code,
        severity: "warning",
        message,
        file: resolved.from,
        line: resolved.line,
      });
    }
  }

  // Deterministic ordering
  resolvedImports.sort((a, b) => {
    if (a.from !== b.from) return a.from.localeCompare(b.from);
    if (a.line !== b.line) return a.line - b.line;
    return a.id.localeCompare(b.id);
  });

  unresolvedDiagnostics.sort((a, b) => {
    if (a.code !== b.code) return a.code.localeCompare(b.code);
    if (a.file !== b.file) return a.file.localeCompare(b.file);
    if (a.line !== b.line) return (a.line ?? 0) - (b.line ?? 0);
    return a.message.localeCompare(b.message);
  });

  return { imports: resolvedImports, unresolved: unresolvedDiagnostics };
}