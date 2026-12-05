/**
 * Deterministic repository discovery.
 *
 * Discovery is the first stage of the analysis pipeline. It validates Git
 * metadata, walks the repository without following symlinks, applies a
 * gitignore subset, and returns metadata-only file records plus explicit
 * counters and diagnostics. Line profiling and complexity scoring are later
 * stages; their fields are `null` here rather than invented zeros.
 */

import { createHash } from "node:crypto";
import { basename, dirname, join } from "node:path";
import {
  REPOSITORY_ERROR_CODES,
  RepositoryError,
} from "./errors.js";
import { readGitMetadata } from "./git-metadata.js";
import {
  IgnoreMatcher,
  createIgnoreMatcher,
  parseIgnoreSource,
} from "./ignore.js";
import { classifyFile } from "./language.js";
import { createNodeFs } from "./node-fs.js";
import {
  MAX_RELATIVE_PATH_LENGTH,
  compareStrings,
  isPathWithin,
} from "./paths.js";

export const DISCOVERY_SCHEMA_VERSION = "1.0.0";

export const DEFAULT_LIMITS = Object.freeze({
  maxFileBytes: 1024 * 1024,
  sniffBytes: 8192,
});

export const DEFAULT_BUILTIN_IGNORES = Object.freeze([
  ".git/",
  "node_modules/",
]);

export const DEFAULT_SECRET_PATTERNS = Object.freeze([
  ".env",
  ".env.*",
  "*.pem",
  "*.key",
  "*.p12",
  "*.pfx",
  "*.keystore",
  "id_rsa",
  "id_dsa",
  "id_ecdsa",
  "id_ed25519",
  ".netrc",
  ".npmrc",
  ".pypirc",
  "credentials",
  "credentials.json",
]);

export const SKIP_REASONS = Object.freeze({
  IGNORED: "ignored",
  SECRET: "secret",
  BINARY: "binary",
  OVERSIZED: "oversized",
  SYMBOLIC_LINK: "symlink",
  SYMBOLIC_LINK_ESCAPE: "symlink-escape",
  SYMBOLIC_LINK_BROKEN: "broken-symlink",
  SYMBOLIC_LINK_LOOP: "symlink-loop",
  UNSUPPORTED: "unsupported",
  ERROR: "error",
  PATH_TOO_LONG: "path-too-long",
  UNSUPPORTED_NAME: "unsupported-name",
});

export const DISCOVERY_DIAGNOSTIC_CODES = Object.freeze({
  STAT_FAILED: "SCAN_STAT_FAILED",
  READ_FAILED: "SCAN_READ_FAILED",
  DIRECTORY_READ_FAILED: "SCAN_DIRECTORY_READ_FAILED",
  IGNORE_READ_FAILED: "SCAN_IGNORE_READ_FAILED",
  SYMBOLIC_LINK_SKIPPED: "SYMBOLIC_LINK_SKIPPED",
  SYMBOLIC_LINK_ESCAPE: "SYMBOLIC_LINK_ESCAPE",
  SYMBOLIC_LINK_BROKEN: "SYMBOLIC_LINK_BROKEN",
  SYMBOLIC_LINK_LOOP: "SYMBOLIC_LINK_LOOP",
  UNSUPPORTED_FILE_TYPE: "UNSUPPORTED_FILE_TYPE",
  UNSUPPORTED_FILE_NAME: "UNSUPPORTED_FILE_NAME",
  PATH_TOO_LONG: "PATH_TOO_LONG",
});

const SEVERITY_RANK = Object.freeze({ error: 0, warning: 1, info: 2 });

function makeDiagnostic(code, severity, message, file, line = null) {
  return { code, severity, message, file, line };
}

function normalizeLimits(limits) {
  if (limits !== undefined && (limits === null || typeof limits !== "object")) {
    throw new RepositoryError(
      REPOSITORY_ERROR_CODES.INVALID_CONFIGURATION,
      "limits must be an object",
    );
  }

  const maxFileBytes = limits?.maxFileBytes ?? DEFAULT_LIMITS.maxFileBytes;
  const sniffBytes = limits?.sniffBytes ?? DEFAULT_LIMITS.sniffBytes;

  if (!Number.isSafeInteger(maxFileBytes) || maxFileBytes <= 0) {
    throw new RepositoryError(
      REPOSITORY_ERROR_CODES.INVALID_CONFIGURATION,
      "maxFileBytes must be a positive safe integer",
    );
  }
  if (!Number.isSafeInteger(sniffBytes) || sniffBytes <= 0) {
    throw new RepositoryError(
      REPOSITORY_ERROR_CODES.INVALID_CONFIGURATION,
      "sniffBytes must be a positive safe integer",
    );
  }

  return Object.freeze({ maxFileBytes, sniffBytes });
}

function normalizeStringArray(value, name, fallback) {
  if (value === undefined) return [...fallback];
  if (!Array.isArray(value) || value.some((entry) => typeof entry !== "string")) {
    throw new RepositoryError(
      REPOSITORY_ERROR_CODES.INVALID_CONFIGURATION,
      `${name} must be an array of strings`,
    );
  }
  return [...value];
}

function compilePolicy(patterns, label) {
  const parsed = parseIgnoreSource({
    source: label,
    baseDir: "",
    content: patterns.join("\n"),
  });
  if (parsed.diagnostics.length > 0) {
    throw new RepositoryError(
      REPOSITORY_ERROR_CODES.INVALID_CONFIGURATION,
      `invalid ${label} pattern`,
    );
  }
  return new IgnoreMatcher(parsed.rules);
}

function assertFs(fs) {
  if (
    fs === null ||
    typeof fs !== "object" ||
    typeof fs.realpath !== "function" ||
    typeof fs.lstat !== "function" ||
    typeof fs.readdir !== "function" ||
    typeof fs.readFile !== "function" ||
    typeof fs.readChunk !== "function"
  ) {
    throw new RepositoryError(
      REPOSITORY_ERROR_CODES.INVALID_CONFIGURATION,
      "fs adapter is missing required methods",
    );
  }
}

async function lstatOrNull(fs, path) {
  try {
    return await fs.lstat(path);
  } catch (error) {
    if (error && (error.code === "ENOENT" || error.code === "ENOTDIR")) {
      return null;
    }
    throw error;
  }
}

async function readOptionalText(fs, filePath) {
  try {
    return { content: await fs.readFile(filePath, "utf8"), error: null };
  } catch (error) {
    if (error && (error.code === "ENOENT" || error.code === "ENOTDIR")) {
      return { content: null, error: null };
    }
    return { content: null, error: error?.code ?? "READ_FAILED" };
  }
}

/**
 * Read a file only when it is a regular file. Symbolic links and directories
 * are never followed, including ignore files inside the repository.
 */
async function readRegularText(fs, filePath) {
  let stat;
  try {
    stat = await fs.lstat(filePath);
  } catch (error) {
    if (error && (error.code === "ENOENT" || error.code === "ENOTDIR")) {
      return { content: null, error: null, symbolicLink: false };
    }
    return {
      content: null,
      error: error?.code ?? "STAT_FAILED",
      symbolicLink: false,
    };
  }
  if (!stat.isFile()) {
    return {
      content: null,
      error: null,
      symbolicLink: stat.isSymbolicLink(),
    };
  }

  const result = await readOptionalText(fs, filePath);
  return { ...result, symbolicLink: false };
}

async function resolveRepositoryRoot(startPath, fs) {
  let current;
  try {
    current = await fs.realpath(startPath);
  } catch {
    throw new RepositoryError(
      REPOSITORY_ERROR_CODES.INVALID_REPOSITORY,
      "repository path does not exist or cannot be resolved",
    );
  }

  let startStat;
  try {
    startStat = await fs.lstat(current);
  } catch {
    throw new RepositoryError(
      REPOSITORY_ERROR_CODES.INVALID_REPOSITORY,
      "repository path could not be inspected",
    );
  }
  if (startStat === null || !startStat.isDirectory()) {
    throw new RepositoryError(
      REPOSITORY_ERROR_CODES.INVALID_REPOSITORY,
      "repository path must be an existing directory",
    );
  }

  while (true) {
    let gitStat;
    try {
      gitStat = await lstatOrNull(fs, join(current, ".git"));
    } catch {
      throw new RepositoryError(
        REPOSITORY_ERROR_CODES.INVALID_REPOSITORY,
        "repository path or its Git metadata could not be inspected",
      );
    }
    if (
      gitStat !== null &&
      (gitStat.isDirectory() || gitStat.isFile())
    ) {
      return {
        root: current,
        gitPath: join(current, ".git"),
        gitKind: gitStat.isDirectory() ? "directory" : "file",
      };
    }

    const parent = dirname(current);
    if (parent === current) break;
    current = parent;
  }

  throw new RepositoryError(
    REPOSITORY_ERROR_CODES.NOT_A_GIT_REPOSITORY,
    "no .git directory or worktree pointer was found in the path or its parents",
  );
}

async function loadIgnoreFile(
  fs,
  directoryAbsolute,
  directoryRelative,
  parentRules,
  diagnostics,
) {
  const source =
    directoryRelative === ""
      ? ".gitignore"
      : `${directoryRelative}/.gitignore`;
  const result = await readRegularText(
    fs,
    join(directoryAbsolute, ".gitignore"),
  );

  if (result.symbolicLink) {
    diagnostics.push(
      makeDiagnostic(
        DISCOVERY_DIAGNOSTIC_CODES.SYMBOLIC_LINK_SKIPPED,
        "info",
        "ignore file is a symbolic link and was not read",
        source,
      ),
    );
    return parentRules;
  }

  if (result.error !== null) {
    diagnostics.push(
      makeDiagnostic(
        DISCOVERY_DIAGNOSTIC_CODES.IGNORE_READ_FAILED,
        "warning",
        "ignore file could not be read; scan continues without it",
        source,
      ),
    );
    return parentRules;
  }

  if (result.content === null) return parentRules;

  const parsed = parseIgnoreSource({
    source,
    baseDir: directoryRelative,
    content: result.content,
  });
  diagnostics.push(...parsed.diagnostics);
  return parentRules.concat(parsed.rules);
}

function containsNul(buffer) {
  return buffer.indexOf(0) !== -1;
}

function computeRootFingerprint(git, files) {
  const payload = JSON.stringify({
    schemaVersion: DISCOVERY_SCHEMA_VERSION,
    git: { head: git.head, branch: git.branch },
    files: files.map((file) => [
      file.path,
      file.sizeBytes,
      file.extension,
      file.language,
    ]),
  });
  return createHash("sha256").update(payload).digest("hex");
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

/**
 * Discover and classify repository files.
 *
 * @param {object} options
 * @param {string} options.root Directory to start from; the nearest ancestor
 *   containing `.git` becomes the repository root.
 * @param {object} [options.fs] Filesystem adapter (defaults to `node:fs`).
 * @param {{ maxFileBytes?: number, sniffBytes?: number }} [options.limits]
 * @param {string[]} [options.builtinIgnores]
 * @param {string[]} [options.secretPatterns]
 * @param {boolean} [options.followSymlinks] Must be false; symlinks are never
 *   followed.
 * @returns {Promise<{ root: string, discovery: object }>} `root` is an absolute
 *   internal path and must never be serialized.
 */
export async function discoverRepository(options = {}) {
  if (options === null || typeof options !== "object") {
    throw new RepositoryError(
      REPOSITORY_ERROR_CODES.INVALID_CONFIGURATION,
      "options must be an object",
    );
  }

  const {
    root: startPath,
    fs = createNodeFs(),
    limits: rawLimits,
    builtinIgnores: rawBuiltinIgnores,
    secretPatterns: rawSecretPatterns,
    followSymlinks = false,
  } = options;

  if (
    typeof startPath !== "string" ||
    startPath.length === 0 ||
    startPath.includes("\u0000")
  ) {
    throw new RepositoryError(
      REPOSITORY_ERROR_CODES.INVALID_REPOSITORY,
      "repository path must be a non-empty string without null bytes",
    );
  }
  if (followSymlinks !== false) {
    throw new RepositoryError(
      REPOSITORY_ERROR_CODES.INVALID_CONFIGURATION,
      "following symbolic links is not supported",
    );
  }

  assertFs(fs);
  const limits = normalizeLimits(rawLimits);
  const builtinIgnores = normalizeStringArray(
    rawBuiltinIgnores,
    "builtinIgnores",
    DEFAULT_BUILTIN_IGNORES,
  );
  const secretPatterns = normalizeStringArray(
    rawSecretPatterns,
    "secretPatterns",
    DEFAULT_SECRET_PATTERNS,
  );

  const builtinMatcher = compilePolicy(builtinIgnores, "builtinIgnores");
  const secretMatcher = compilePolicy(secretPatterns, "secretPatterns");
  const diagnostics = [];

  const { root, gitPath, gitKind } = await resolveRepositoryRoot(
    startPath,
    fs,
  );

  const git = await readGitMetadata({ gitPath, kind: gitKind, fs });
  diagnostics.push(...git.diagnostics);

  const baseRules = builtinMatcher.rules;
  const infoExclude = await readRegularText(
    fs,
    join(root, ".git", "info", "exclude"),
  );
  if (infoExclude.symbolicLink) {
    diagnostics.push(
      makeDiagnostic(
        DISCOVERY_DIAGNOSTIC_CODES.SYMBOLIC_LINK_SKIPPED,
        "info",
        "Git info/exclude is a symbolic link and was not read",
        ".git/info/exclude",
      ),
    );
  } else if (infoExclude.error !== null) {
    diagnostics.push(
      makeDiagnostic(
        DISCOVERY_DIAGNOSTIC_CODES.IGNORE_READ_FAILED,
        "warning",
        "Git info/exclude could not be read; scan continues without it",
        ".git/info/exclude",
      ),
    );
  }

  const initialSources = [];
  if (infoExclude.content !== null) {
    initialSources.push({
      source: ".git/info/exclude",
      baseDir: "",
      content: infoExclude.content,
    });
  }

  let rootRules = baseRules;
  if (initialSources.length > 0) {
    const parsed = createIgnoreMatcher(initialSources);
    diagnostics.push(...parsed.diagnostics);
    rootRules = rootRules.concat(parsed.matcher.rules);
  }
  rootRules = await loadIgnoreFile(fs, root, "", rootRules, diagnostics);

  const files = [];
  const skipped = [];
  const counters = {
    directories: 0,
    discovered: 0,
    included: 0,
    ignored: 0,
    binary: 0,
    oversized: 0,
    errors: 0,
    ignoredDirectories: 0,
    ignoredByRule: 0,
    skippedSymlinks: 0,
    skippedSecrets: 0,
    skippedGitEntries: 0,
    unsupported: 0,
    directoryErrors: 0,
  };

  const stack = [
    {
      absolute: root,
      relative: "",
      matcher: new IgnoreMatcher(rootRules),
    },
  ];

  while (stack.length > 0) {
    const directory = stack.pop();
    counters.directories += 1;

    let names;
    try {
      names = await fs.readdir(directory.absolute);
    } catch {
      counters.directoryErrors += 1;
      diagnostics.push(
        makeDiagnostic(
          DISCOVERY_DIAGNOSTIC_CODES.DIRECTORY_READ_FAILED,
          "error",
          "directory could not be read; scan continues",
          directory.relative === "" ? "." : directory.relative,
        ),
      );
      continue;
    }

    names.sort(compareStrings);

    for (const name of names) {
      const relativePath =
        directory.relative === ""
          ? name
          : `${directory.relative}/${name}`;
      const absolutePath = join(directory.absolute, name);

      let stat;
      try {
        stat = await fs.lstat(absolutePath);
      } catch {
        counters.discovered += 1;
        counters.errors += 1;
        const diagnostic = makeDiagnostic(
          DISCOVERY_DIAGNOSTIC_CODES.STAT_FAILED,
          "error",
          "entry could not be inspected; scan continues",
          relativePath,
        );
        diagnostics.push(diagnostic);
        skipped.push({
          path: relativePath,
          reason: SKIP_REASONS.ERROR,
          sizeBytes: null,
          detail: "entry could not be inspected",
          diagnostics: [diagnostic],
        });
        continue;
      }

      if (stat.isSymbolicLink()) {
        counters.discovered += 1;
        counters.ignored += 1;
        counters.skippedSymlinks += 1;

        let reason = SKIP_REASONS.SYMBOLIC_LINK;
        let code = DISCOVERY_DIAGNOSTIC_CODES.SYMBOLIC_LINK_SKIPPED;
        let severity = "info";
        let message = "symbolic link skipped; links are never followed";

        try {
          const target = await fs.realpath(absolutePath);
          if (!isPathWithin(root, target)) {
            reason = SKIP_REASONS.SYMBOLIC_LINK_ESCAPE;
            code = DISCOVERY_DIAGNOSTIC_CODES.SYMBOLIC_LINK_ESCAPE;
            severity = "warning";
            message =
              "symbolic link resolves outside the repository root and was skipped";
          }
        } catch (error) {
          if (error?.code === "ELOOP") {
            reason = SKIP_REASONS.SYMBOLIC_LINK_LOOP;
            code = DISCOVERY_DIAGNOSTIC_CODES.SYMBOLIC_LINK_LOOP;
            severity = "warning";
            message = "symbolic link loop was skipped";
          } else if (
            error?.code === "ENOENT" ||
            error?.code === "ENOTDIR"
          ) {
            reason = SKIP_REASONS.SYMBOLIC_LINK_BROKEN;
            code = DISCOVERY_DIAGNOSTIC_CODES.SYMBOLIC_LINK_BROKEN;
            severity = "warning";
            message = "symbolic link target does not exist and was skipped";
          }
        }

        const diagnostic = makeDiagnostic(
          code,
          severity,
          message,
          relativePath,
        );
        diagnostics.push(diagnostic);
        skipped.push({
          path: relativePath,
          reason,
          sizeBytes: null,
          detail: message,
          diagnostics: [diagnostic],
        });
        continue;
      }

      if (name.includes("\\") || name.includes("\u0000")) {
        if (stat.isDirectory()) {
          counters.ignoredDirectories += 1;
        } else {
          counters.discovered += 1;
          counters.ignored += 1;
          const diagnostic = makeDiagnostic(
            DISCOVERY_DIAGNOSTIC_CODES.UNSUPPORTED_FILE_NAME,
            "warning",
            "file name cannot be represented as a normalized relative path",
            relativePath,
          );
          diagnostics.push(diagnostic);
          skipped.push({
            path: relativePath,
            reason: SKIP_REASONS.UNSUPPORTED_NAME,
            sizeBytes: null,
            detail:
              "file name cannot be represented as a normalized relative path",
            diagnostics: [diagnostic],
          });
        }
        continue;
      }

      if (name === ".git") {
        counters.skippedGitEntries += 1;
        if (stat.isDirectory()) {
          counters.ignoredDirectories += 1;
          continue;
        }
        counters.discovered += 1;
        counters.ignored += 1;
        skipped.push({
          path: relativePath,
          reason: SKIP_REASONS.UNSUPPORTED,
          sizeBytes: null,
          detail: "Git metadata is never included in the analysis",
          diagnostics: [],
        });
        continue;
      }

      if (stat.isDirectory()) {
        const match = directory.matcher.match(relativePath, true);
        if (match.ignored) {
          counters.ignoredDirectories += 1;
          continue;
        }

        const childRules = await loadIgnoreFile(
          fs,
          absolutePath,
          relativePath,
          directory.matcher.rules,
          diagnostics,
        );
        stack.push({
          absolute: absolutePath,
          relative: relativePath,
          matcher: new IgnoreMatcher(childRules),
        });
        continue;
      }

      counters.discovered += 1;

      if (!stat.isFile()) {
        counters.ignored += 1;
        counters.unsupported += 1;
        const diagnostic = makeDiagnostic(
          DISCOVERY_DIAGNOSTIC_CODES.UNSUPPORTED_FILE_TYPE,
          "info",
          "unsupported file type skipped",
          relativePath,
        );
        diagnostics.push(diagnostic);
        skipped.push({
          path: relativePath,
          reason: SKIP_REASONS.UNSUPPORTED,
          sizeBytes: null,
          detail: "unsupported file type",
          diagnostics: [diagnostic],
        });
        continue;
      }

      if (relativePath.length > MAX_RELATIVE_PATH_LENGTH) {
        counters.ignored += 1;
        const diagnostic = makeDiagnostic(
          DISCOVERY_DIAGNOSTIC_CODES.PATH_TOO_LONG,
          "warning",
          `path exceeds ${MAX_RELATIVE_PATH_LENGTH} characters and was skipped`,
          relativePath.slice(0, MAX_RELATIVE_PATH_LENGTH),
        );
        diagnostics.push(diagnostic);
        skipped.push({
          path: relativePath.slice(0, MAX_RELATIVE_PATH_LENGTH),
          reason: SKIP_REASONS.PATH_TOO_LONG,
          sizeBytes: null,
          detail: `path exceeds ${MAX_RELATIVE_PATH_LENGTH} characters`,
          diagnostics: [diagnostic],
        });
        continue;
      }

      const ignoreMatch = directory.matcher.match(relativePath, false);
      if (ignoreMatch.ignored) {
        counters.ignored += 1;
        counters.ignoredByRule += 1;
        const detail =
          ignoreMatch.rule === null
            ? "matched an ignore rule"
            : `matched ${ignoreMatch.rule.source}:${ignoreMatch.rule.line}`;
        skipped.push({
          path: relativePath,
          reason: SKIP_REASONS.IGNORED,
          sizeBytes: null,
          detail,
          diagnostics: [],
        });
        continue;
      }

      if (secretMatcher.isIgnored(relativePath, false)) {
        counters.ignored += 1;
        counters.skippedSecrets += 1;
        skipped.push({
          path: relativePath,
          reason: SKIP_REASONS.SECRET,
          sizeBytes: null,
          detail: "matches the secret-file policy; contents were not read",
          diagnostics: [],
        });
        continue;
      }

      const size = Number(stat.size);
      if (!Number.isSafeInteger(size) || size < 0) {
        counters.errors += 1;
        const diagnostic = makeDiagnostic(
          DISCOVERY_DIAGNOSTIC_CODES.STAT_FAILED,
          "error",
          "file size is not a valid non-negative integer",
          relativePath,
        );
        diagnostics.push(diagnostic);
        skipped.push({
          path: relativePath,
          reason: SKIP_REASONS.ERROR,
          sizeBytes: null,
          detail: "file size is not a valid non-negative integer",
          diagnostics: [diagnostic],
        });
        continue;
      }

      if (size > limits.maxFileBytes) {
        counters.oversized += 1;
        const detail = `size ${size} exceeds the configured limit of ${limits.maxFileBytes} bytes`;
        skipped.push({
          path: relativePath,
          reason: SKIP_REASONS.OVERSIZED,
          sizeBytes: size,
          detail,
          diagnostics: [],
        });
        continue;
      }

      if (size > 0) {
        let buffer;
        try {
          buffer = await fs.readChunk(
            absolutePath,
            Math.min(size, limits.sniffBytes),
          );
        } catch {
          counters.errors += 1;
          const diagnostic = makeDiagnostic(
            DISCOVERY_DIAGNOSTIC_CODES.READ_FAILED,
            "error",
            "file could not be read; scan continues",
            relativePath,
          );
          diagnostics.push(diagnostic);
          skipped.push({
            path: relativePath,
            reason: SKIP_REASONS.ERROR,
            sizeBytes: size,
            detail: "file could not be read",
            diagnostics: [diagnostic],
          });
          continue;
        }

        if (containsNul(buffer)) {
          counters.binary += 1;
          const detail = `contains a NUL byte in the first ${buffer.length} bytes`;
          skipped.push({
            path: relativePath,
            reason: SKIP_REASONS.BINARY,
            sizeBytes: size,
            detail,
            diagnostics: [],
          });
          continue;
        }
      }

      const classification = classifyFile(relativePath);
      files.push({
        path: relativePath,
        extension: classification.extension,
        language: classification.language,
        sizeBytes: size,
        isBinary: false,
        isOversized: false,
        lines: null,
        complexity: null,
        contentHash: null,
        diagnostics: [],
      });
      counters.included += 1;
    }
  }

  files.sort((a, b) => compareStrings(a.path, b.path));
  skipped.sort(
    (a, b) =>
      compareStrings(a.path, b.path) ||
      compareStrings(a.reason, b.reason) ||
      compareStrings(a.detail, b.detail),
  );
  diagnostics.sort(compareDiagnostics);

  const languageCounts = new Map();
  for (const file of files) {
    languageCounts.set(
      file.language,
      (languageCounts.get(file.language) ?? 0) + 1,
    );
  }
  const languages = {};
  for (const language of [...languageCounts.keys()].sort(compareStrings)) {
    languages[language] = languageCounts.get(language);
  }

  const rootFingerprint = computeRootFingerprint(git, files);

  return {
    root,
    discovery: {
      schemaVersion: DISCOVERY_SCHEMA_VERSION,
      repository: {
        name: basename(root) || "repository",
        git: {
          kind: git.kind,
          head: git.head,
          branch: git.branch,
          dirty: null,
        },
        rootFingerprint,
      },
      configuration: {
        maxFileBytes: limits.maxFileBytes,
        sniffBytes: limits.sniffBytes,
        followSymlinks: false,
        ignoreCase: false,
      },
      files,
      skipped,
      counters,
      languages,
      diagnostics,
    },
  };
}