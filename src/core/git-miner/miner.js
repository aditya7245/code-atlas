/**
 * Git history mining pipeline.
 *
 * Runs `git log` with a fixed format and `--numstat` to extract commit
 * metadata and changed files, then computes churn, hotspots, temporal
 * coupling, and bus factor.
 */

import { createNodeFs } from "../scanner/node-fs.js";
import { parseGitLog, parseNumStat } from "./parser.js";
import { computeChurn, aggregateChurnByDirectory } from "./churn.js";
import { scoreBugFix, BUG_FIX_KEYWORDS } from "./bug-fix.js";
import { computeHotspots } from "./hotspots.js";
import { computeTemporalCoupling } from "./coupling.js";
import { computeBusFactor } from "./bus-factor.js";
import { rankWithTies } from "./ranking.js";

/**
 * Stable error codes for Git mining failures.
 */
export const GIT_ERROR_CODES = Object.freeze({
  GIT_NOT_AVAILABLE: "GIT_NOT_AVAILABLE",
  GIT_COMMAND_FAILED: "GIT_COMMAND_FAILED",
  INVALID_REPOSITORY: "INVALID_REPOSITORY",
  EMPTY_HISTORY: "EMPTY_HISTORY",
  INVALID_CONFIGURATION: "INVALID_CONFIGURATION",
});

/**
 * Error class for Git mining failures.
 */
export class GitError extends Error {
  constructor(code, message) {
    super(message);
    this.name = "GitError";
    this.code = code;
  }
}

/**
 * Mine Git history for a repository.
 *
 * @param {object} options
 * @param {string} options.root - Absolute repository root path
 * @param {object} [options.fs] - Filesystem adapter (for testing)
 * @param {object} [options.window] - Time window configuration
 * @param {number} [options.window.since] - Unix timestamp (seconds) for start of window
 * @param {number} [options.window.until] - Unix timestamp (seconds) for end of window
 * @param {string[]} [options.window.paths] - Optional paths to restrict analysis
 * @param {boolean} [options.includeMerges=false] - Whether to include merge commits
 * @param {string[]} [options.bugFixKeywords] - Custom bug-fix keywords
 * @param {object} [options.coupling] - Temporal coupling thresholds
 * @param {number} [options.coupling.minSupport=3] - Minimum co-change count
 * @param {number} [options.coupling.minConfidence=0.3] - Minimum confidence ratio
 * @param {number} [options.busFactor.threshold=0.8] - Bus factor concentration threshold
 * @returns {Promise<object>} HistoryModel with commits, churn, hotspots, coupling, busFactor
 */
export async function mineHistory({
  root,
  fs,
  window = {},
  includeMerges = false,
  bugFixKeywords,
  coupling = {},
  busFactor = {},
} = {}) {
  if (typeof root !== "string" || root.length === 0) {
    throw new GitError(GIT_ERROR_CODES.INVALID_REPOSITORY, "mineHistory requires a non-empty root path");
  }

  const fileSystem = fs ?? createNodeFs();

  // Validate root is a Git repository by running git rev-parse
  try {
    const { execSync } = await import("node:child_process");
    execSync(`git -C "${root}" rev-parse --git-dir`, {
      encoding: "utf8",
      stdio: ["ignore", "ignore", "ignore"],
      timeout: 5000,
      windowsHide: true,
    });
  } catch {
    throw new GitError(GIT_ERROR_CODES.INVALID_REPOSITORY, "Not a Git repository");
  }

  // Build git log command with fixed format
  // Use NUL delimiters for safe parsing of paths with special characters
  const sinceArg = window.since ? `--since=${window.since}` : "";
  const untilArg = window.until ? `--until=${window.until}` : "";
  const pathsArg = window.paths && window.paths.length > 0 ? `-- ${window.paths.join(" ")}` : "";
  const mergesArg = includeMerges ? "" : "--no-merges";

  const format = "%H%x00%an%x00%ae%x00%at%x00%ct%x00%s%x00";
  const cmd = `git -C "${root}" log ${mergesArg} ${sinceArg} ${untilArg} --numstat -z --pretty=format:${format} ${pathsArg}`;

  let stdout;
  try {
    const { execSync } = await import("node:child_process");
    stdout = execSync(cmd, {
      encoding: "utf8",
      maxBuffer: 100 * 1024 * 1024, // 100 MB buffer
      timeout: 120000, // 2 minute timeout
      windowsHide: true,
    });
  } catch (error) {
    if (error.code === "ENOENT" || error.message.includes("git")) {
      throw new GitError(GIT_ERROR_CODES.GIT_NOT_AVAILABLE, "Git command not found. Ensure Git is installed and in PATH.");
    }
    if (error.status === 128) {
      throw new GitError(GIT_ERROR_CODES.INVALID_REPOSITORY, "Git command failed");
    }
    throw new GitError(GIT_ERROR_CODES.GIT_COMMAND_FAILED, `Git command failed: ${error.message}`);
  }

  if (!stdout || stdout.trim().length === 0) {
    return createEmptyHistoryModel();
  }

  // Parse the git log output
  const { commits, diagnostics } = parseGitLog(stdout);

  if (commits.length === 0) {
    return createEmptyHistoryModel();
  }

  // Score bug-fix commits
  const keywords = bugFixKeywords ?? BUG_FIX_KEYWORDS;
  for (const commit of commits) {
    commit.isBugFix = scoreBugFix(commit.subject, keywords);
  }

  // Compute churn
  const churn = computeChurn(commits);
  const directoryChurn = aggregateChurnByDirectory(churn.fileChurn);

  // Compute hotspots
  const hotspots = computeHotspots({
    commits,
    fileChurn: churn.fileChurn,
    directoryChurn,
    window,
  });

  // Compute temporal coupling
  const couplingResult = computeTemporalCoupling({
    commits,
    minSupport: coupling.minSupport ?? 3,
    minConfidence: coupling.minConfidence ?? 0.3,
  });

  // Compute bus factor
  const busFactorResult = computeBusFactor({
    commits,
    fileChurn: churn.fileChurn,
    threshold: busFactor.threshold ?? 0.8,
  });

  // Build history model
  const historyModel = {
    schemaVersion: "1.0.0",
    commits: commits.map((c) => ({
      hash: c.hash,
      author: { name: c.authorName, email: c.authorEmail },
      authorTimestamp: c.authorTimestamp,
      committerTimestamp: c.committerTimestamp,
      subject: c.subject,
      files: c.files.map((f) => ({
        path: f.path,
        previousPath: f.previousPath,
        status: f.status,
        insertions: f.insertions,
        deletions: f.deletions,
      })),
      isBugFix: c.isBugFix,
      isMerge: c.isMerge,
    })),
    window: {
      since: window.since ?? null,
      until: window.until ?? null,
      paths: window.paths ?? [],
    },
    churn: {
      file: churn.fileChurn.map((fc) => ({
        path: fc.path,
        insertions: fc.insertions,
        deletions: fc.deletions,
        churn: fc.churn,
        commits: fc.commits,
      })),
      directory: directoryChurn.map((dc) => ({
        path: dc.path,
        insertions: dc.insertions,
        deletions: dc.deletions,
        churn: dc.churn,
        commits: dc.commits,
      })),
    },
    hotspots: hotspots.map((h) => ({
      path: h.path,
      commits: h.commits,
      churn: h.churn,
      bugFixCommits: h.bugFixCommits,
      score: h.score,
      rank: h.rank,
      confidence: h.confidence,
      window: h.window,
      formulaVersion: h.formulaVersion,
    })),
    coupling: couplingResult.pairs.map((p) => ({
      a: p.a,
      b: p.b,
      support: p.support,
      confidence: p.confidence,
      lastCoChange: p.lastCoChange,
      rank: p.rank,
    })),
    busFactor: busFactorResult.records.map((b) => ({
      scope: b.scope,
      contributors: b.contributors.map((c) => ({
        name: c.name,
        email: c.email,
        commits: c.commits,
        share: c.share,
      })),
      factor: b.factor,
      threshold: b.threshold,
      rank: b.rank,
    })),
    contributors: busFactorResult.contributors.map((c) => ({
      name: c.name,
      email: c.email,
      commits: c.commits,
      insertions: c.insertions,
      deletions: c.deletions,
      filesTouched: c.filesTouched,
    })),
    diagnostics: [
      ...diagnostics,
      ...churn.diagnostics,
      ...hotspots.diagnostics ?? [],
      ...couplingResult.diagnostics,
      ...busFactorResult.diagnostics,
    ].sort((a, b) => {
      if (a.code !== b.code) return a.code.localeCompare(b.code);
      if (a.file !== b.file) return (a.file ?? "").localeCompare(b.file ?? "");
      if (a.line !== b.line) return (a.line ?? 0) - (b.line ?? 0);
      return a.message.localeCompare(b.message);
    }),
    formulaVersions: {
      hotspot: "1.0.0",
      coupling: "1.0.0",
      busFactor: "1.0.0",
    },
  };

  return Object.freeze(historyModel);
}

/**
 * Create an empty history model for repositories with no commits.
 */
function createEmptyHistoryModel() {
  return Object.freeze({
    schemaVersion: "1.0.0",
    commits: [],
    window: { since: null, until: null, paths: [] },
    churn: { file: [], directory: [] },
    hotspots: [],
    coupling: [],
    busFactor: [],
    contributors: [],
    diagnostics: [{
      code: "GIT_EMPTY_HISTORY",
      severity: "info",
      message: "Repository has no commits in the selected window",
      file: null,
      line: null,
    }],
    formulaVersions: {
      hotspot: "1.0.0",
      coupling: "1.0.0",
      busFactor: "1.0.0",
    },
  });
}