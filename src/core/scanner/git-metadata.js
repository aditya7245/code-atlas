/**
 * Read Git metadata directly from `.git` without invoking Git.
 *
 * This keeps discovery deterministic and read-only. Only `HEAD`, the active
 * ref, `packed-refs`, and a worktree `gitdir:` pointer are read. The full
 * object database is never touched.
 */

import { dirname, isAbsolute, join, resolve } from "node:path";

export const GIT_METADATA_CODES = Object.freeze({
  INVALID: "GIT_METADATA_INVALID",
  REF_UNRESOLVED: "GIT_REF_UNRESOLVED",
});

function diagnostic(code, message, file) {
  return { code, severity: "warning", message, file, line: null };
}

async function readTextOrNull(fs, filePath, fileLabel, diagnostics) {
  try {
    return await fs.readFile(filePath, "utf8");
  } catch (error) {
    if (error && (error.code === "ENOENT" || error.code === "ENOTDIR")) {
      return null;
    }
    diagnostics.push(
      diagnostic(
        GIT_METADATA_CODES.INVALID,
        "Git metadata file could not be read",
        fileLabel,
      ),
    );
    return null;
  }
}

async function readPackedRefs(fs, gitDirectory, diagnostics) {
  const packed = new Map();
  const content = await readTextOrNull(
    fs,
    join(gitDirectory, "packed-refs"),
    ".git/packed-refs",
    diagnostics,
  );
  if (content === null) return packed;

  for (const line of content.split(/\r?\n/)) {
    if (line === "" || line.startsWith("#") || line.startsWith("^")) continue;
    const match = /^([0-9a-f]{40,64})\s+(.+)$/.exec(line);
    if (match !== null) {
      packed.set(match[2], match[1].toLowerCase());
    }
  }

  return packed;
}

function isCommitHash(value) {
  return /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/i.test(value);
}

/**
 * Validate a repository-relative ref name before using it as a path.
 *
 * Git ref names cannot contain path separators other than `/`, cannot
 * contain `.` or `..` components, and cannot contain backslashes or control
 * characters. Rejecting these here keeps a malformed `.git/HEAD` from being
 * turned into a filesystem traversal.
 */
function isValidRefName(refName) {
  if (typeof refName !== "string" || refName.length === 0) return false;
  if (refName.startsWith("/") || refName.endsWith("/")) return false;
  if (refName.endsWith(".") || refName === "@") return false;
  if (refName.includes("\\") || refName.includes("\u0000")) return false;
  if (/[\u0000-\u0020\u007f~^:?*[\]]/.test(refName)) return false;
  if (refName.includes("..") || refName.includes("@{")) return false;

  for (const segment of refName.split("/")) {
    if (segment === "" || segment === "." || segment === "..") {
      return false;
    }
    if (segment.startsWith(".") || segment.endsWith(".lock")) {
      return false;
    }
  }

  return true;
}

/**
 * @param {{ gitPath: string, kind: "directory" | "file", fs: object }} input
 * @returns {Promise<{ kind: string, head: string | null, branch: string | null, diagnostics: object[] }>}
 */
export async function readGitMetadata({ gitPath, kind, fs }) {
  const diagnostics = [];
  let gitDirectory = gitPath;

  if (kind === "file") {
    const content = await readTextOrNull(fs, gitPath, ".git", diagnostics);
    if (content === null) {
      return { kind, head: null, branch: null, diagnostics };
    }

    const match = /^gitdir:\s*(.+?)\s*$/m.exec(content);
    if (match === null) {
      diagnostics.push(
        diagnostic(
          GIT_METADATA_CODES.INVALID,
          "worktree .git file does not contain a gitdir pointer",
          ".git",
        ),
      );
      return { kind, head: null, branch: null, diagnostics };
    }

    const target = match[1];
    gitDirectory = isAbsolute(target)
      ? target
      : resolve(dirname(gitPath), target);

    try {
      const stat = await fs.lstat(gitDirectory);
      if (!stat.isDirectory()) {
        diagnostics.push(
          diagnostic(
            GIT_METADATA_CODES.INVALID,
            "worktree gitdir pointer does not name a directory",
            ".git",
          ),
        );
        return { kind, head: null, branch: null, diagnostics };
      }
    } catch {
      diagnostics.push(
        diagnostic(
          GIT_METADATA_CODES.INVALID,
          "worktree gitdir pointer does not exist",
          ".git",
        ),
      );
      return { kind, head: null, branch: null, diagnostics };
    }
  }

  const headContent = await readTextOrNull(
    fs,
    join(gitDirectory, "HEAD"),
    ".git/HEAD",
    diagnostics,
  );

  if (headContent === null) {
    if (!diagnostics.some((entry) => entry.file === ".git/HEAD")) {
      diagnostics.push(
        diagnostic(
          GIT_METADATA_CODES.INVALID,
          "Git HEAD is missing",
          ".git/HEAD",
        ),
      );
    }
    return { kind, head: null, branch: null, diagnostics };
  }

  const head = headContent.trim();

  if (isCommitHash(head)) {
    return {
      kind,
      head: head.toLowerCase(),
      branch: null,
      diagnostics,
    };
  }

  const refMatch = /^ref:\s+(.+)$/.exec(head);
  if (refMatch === null) {
    diagnostics.push(
      diagnostic(
        GIT_METADATA_CODES.INVALID,
        "Git HEAD is neither a commit hash nor a symbolic ref",
        ".git/HEAD",
      ),
    );
    return { kind, head: null, branch: null, diagnostics };
  }

  const refName = refMatch[1].trim();
  if (!isValidRefName(refName)) {
    diagnostics.push(
      diagnostic(
        GIT_METADATA_CODES.INVALID,
        "Git HEAD ref is not a valid repository-relative ref",
        ".git/HEAD",
      ),
    );
    return { kind, head: null, branch: null, diagnostics };
  }

  const branch = refName.startsWith("refs/heads/")
    ? refName.slice("refs/heads/".length)
    : null;

  const refPath = join(gitDirectory, ...refName.split("/"));
  let hash = await readTextOrNull(
    fs,
    refPath,
    `.git/${refName}`,
    diagnostics,
  );

  if (hash === null || hash.trim() === "") {
    const packed = await readPackedRefs(fs, gitDirectory, diagnostics);
    hash = packed.get(refName) ?? null;
  }

  if (hash === null || !isCommitHash(hash.trim())) {
    diagnostics.push(
      diagnostic(
        GIT_METADATA_CODES.REF_UNRESOLVED,
        "Git HEAD ref does not resolve to a commit",
        ".git/HEAD",
      ),
    );
    return { kind, head: null, branch, diagnostics };
  }

  return {
    kind,
    head: hash.trim().toLowerCase(),
    branch,
    diagnostics,
  };
}