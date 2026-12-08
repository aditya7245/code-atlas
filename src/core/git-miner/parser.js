/**
 * Git log and numstat parsing.
 *
 * Parses the output of `git log --numstat -z --pretty=format:...` into
 * structured commit records with changed files.
 */

/**
 * Parse git log output with NUL-delimited fields.
 *
 * The format is: hash\0authorName\0authorEmail\0authorTimestamp\0committerTimestamp\0subject\0[numstat lines with tabs and newlines]\0\0
 *
 * @param {string} output - Raw stdout from git log
 * @returns {{ commits: object[], diagnostics: object[] }}
 */
export function parseGitLog(output) {
  const commits = [];
  const diagnostics = [];

  if (!output || output.length === 0) {
    return { commits, diagnostics };
  }

  // Split by double NUL (commit separator)
  const commitBlocks = output.split("\0\0").filter((block) => block.length > 0);

  for (const block of commitBlocks) {
    // Split by single NUL to get header fields
    const parts = block.split("\0");

    // Need at least 6 parts for the header (hash, authorName, authorEmail, authorTimestamp, committerTimestamp, subject)
    // The rest is the numstat output (may contain tabs and newlines)
    if (parts.length < 6) {
      diagnostics.push({
        code: "GIT_LOG_MALFORMED_BLOCK",
        severity: "warning",
        message: "Git log block has insufficient fields",
        file: null,
        line: null,
      });
      continue;
    }

    const [hash, authorName, authorEmail, authorTimestampStr, committerTimestampStr, subject, ...rest] = parts;

    // Validate hash
    if (!hash || hash.length !== 40 || !/^[0-9a-f]{40}$/i.test(hash)) {
      diagnostics.push({
        code: "GIT_LOG_INVALID_HASH",
        severity: "warning",
        message: `Invalid commit hash: ${hash}`,
        file: null,
        line: null,
      });
      continue;
    }

    const authorTimestamp = parseInt(authorTimestampStr, 10);
    const committerTimestamp = parseInt(committerTimestampStr, 10);

    if (isNaN(authorTimestamp) || isNaN(committerTimestamp)) {
      diagnostics.push({
        code: "GIT_LOG_INVALID_TIMESTAMP",
        severity: "warning",
        message: `Invalid timestamp in commit ${hash}`,
        file: null,
        line: null,
      });
      continue;
    }

    // The rest of the parts (joined back with NUL) is the numstat output
    // Git numstat uses tabs and newlines, not NULs
    const numstatOutput = rest.join("\0");

    // Parse numstat lines (insertions\tdeletions\tpath\n)
    const files = parseNumStat(numstatOutput);

    commits.push({
      hash: hash.toLowerCase(),
      authorName,
      authorEmail,
      authorTimestamp,
      committerTimestamp,
      subject: subject.trim(),
      files,
      isBugFix: false, // Will be set later
      isMerge: files.length > 0 && files.some((f) => f.insertions === 0 && f.deletions === 0 && f.status === "modified"),
    });
  }

  // Sort commits by author timestamp (oldest first), then by hash for tie-breaking
  commits.sort((a, b) => {
    if (a.authorTimestamp !== b.authorTimestamp) {
      return a.authorTimestamp - b.authorTimestamp;
    }
    return a.hash.localeCompare(b.hash);
  });

  return { commits, diagnostics };
}

/**
 * Parse numstat output.
 *
 * @param {string} numstatOutput - Raw numstat output (tab-separated, newline-terminated)
 * @returns {object[]} Array of { insertions, deletions, path, status }
 */
export function parseNumStat(numstatOutput) {
  const files = [];

  if (!numstatOutput || numstatOutput.trim().length === 0) {
    return files;
  }

  const lines = numstatOutput.trim().split("\n").filter((l) => l.length > 0);

  for (const line of lines) {
    const parts = line.split("\t");
    if (parts.length < 3) continue;

    const insertionsStr = parts[0];
    const deletionsStr = parts[1];
    const path = parts[2];

    let insertions = 0;
    let deletions = 0;
    let status = "modified";

    // Binary files show "-" for insertions/deletions
    if (insertionsStr !== "-" && insertionsStr !== "") {
      insertions = parseInt(insertionsStr, 10);
      if (isNaN(insertions)) insertions = 0;
    }
    if (deletionsStr !== "-" && deletionsStr !== "") {
      deletions = parseInt(deletionsStr, 10);
      if (isNaN(deletions)) deletions = 0;
    }

    // Detect added/deleted/modified
    if (insertions === 0 && deletions > 0) {
      status = "deleted";
    } else if (insertions > 0 && deletions === 0) {
      status = "added";
    }

    files.push({
      path: normalizePath(path),
      previousPath: null,
      status,
      insertions,
      deletions,
    });
  }

  return files;
}

/**
 * Normalize a file path to POSIX format.
 */
function normalizePath(path) {
  if (!path) return "";
  return path.replace(/\\/g, "/").replace(/\/+/g, "/");
}