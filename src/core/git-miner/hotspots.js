/**
 * Hotspot scoring and ranking.
 *
 * Computes a hotspot score for files and directories based on churn,
 * bug-fix frequency, and recency. The formula is documented and versioned.
 */

export const HOTSPOT_FORMULA_VERSION = "1.0.0";

/**
 * Compute hotspot scores for files and directories.
 *
 * Formula (v1.0.0):
 *   score = (churnWeight * normalizedChurn) + (bugFixWeight * normalizedBugFixes) + (recencyWeight * normalizedRecency)
 *
 * Where:
 * - normalizedChurn = churn / maxChurn (0 to 1)
 * - normalizedBugFixes = bugFixCommits / maxBugFixCommits (0 to 1)
 * - normalizedRecency = 1 - (daysSinceLastChange / maxDaysInWindow) (0 to 1, more recent = higher)
 *
 * Weights: churn=0.5, bugFix=0.3, recency=0.2
 *
 * Confidence labels based on commit count:
 * - "high": >= 20 commits
 * - "medium": 5-19 commits
 * - "low": < 5 commits
 *
 * @param {object} options
 * @param {object[]} options.commits - Commit records
 * @param {object[]} options.fileChurn - Per-file churn records
 * @param {object[]} options.directoryChurn - Per-directory churn records
 * @param {object} options.window - Time window configuration
 * @returns {object[]} Hotspot records sorted by score descending, then path
 */
export function computeHotspots({ commits, fileChurn, directoryChurn, window }) {
  const diagnostics = [];

  // Build maps for quick lookup
  const fileChurnMap = new Map(fileChurn.map((fc) => [fc.path, fc]));
  const dirChurnMap = new Map(directoryChurn.map((dc) => [dc.path, dc]));

  // Compute bug-fix commits per file
  const bugFixCommitsMap = new Map();
  const lastChangeMap = new Map();

  const now = window.until ?? Math.floor(Date.now() / 1000);
  const windowStart = window.since ?? (now - 365 * 24 * 60 * 60); // Default 1 year
  const windowDays = (now - windowStart) / (24 * 60 * 60);

  for (const commit of commits) {
    for (const file of commit.files) {
      const path = file.path;
      if (!path) continue;

      // Count bug-fix commits
      if (commit.isBugFix) {
        bugFixCommitsMap.set(path, (bugFixCommitsMap.get(path) || 0) + 1);
      }

      // Track most recent change
      const ts = commit.authorTimestamp;
      if (!lastChangeMap.has(path) || ts > lastChangeMap.get(path)) {
        lastChangeMap.set(path, ts);
      }
    }
  }

  // Find max values for normalization
  let maxChurn = 0;
  let maxBugFixes = 0;
  for (const fc of fileChurn) {
    if (fc.churn > maxChurn) maxChurn = fc.churn;
    const bf = bugFixCommitsMap.get(fc.path) || 0;
    if (bf > maxBugFixes) maxBugFixes = bf;
  }

  // Weights
  const CHURN_WEIGHT = 0.5;
  const BUGFIX_WEIGHT = 0.3;
  const RECENCY_WEIGHT = 0.2;

  // Compute scores for files
  const fileHotspots = [];
  for (const fc of fileChurn) {
    const churn = fc.churn;
    const bugFixCommits = bugFixCommitsMap.get(fc.path) || 0;
    const lastChange = lastChangeMap.get(fc.path) || 0;

    const normalizedChurn = maxChurn > 0 ? churn / maxChurn : 0;
    const normalizedBugFixes = maxBugFixes > 0 ? bugFixCommits / maxBugFixes : 0;
    const daysSinceLastChange = lastChange > 0 ? (now - lastChange) / (24 * 60 * 60) : windowDays;
    const normalizedRecency = windowDays > 0 ? Math.max(0, 1 - daysSinceLastChange / windowDays) : 0;

    const score =
      CHURN_WEIGHT * normalizedChurn +
      BUGFIX_WEIGHT * normalizedBugFixes +
      RECENCY_WEIGHT * normalizedRecency;

    const commitCount = fc.commits;
    let confidence = "low";
    if (commitCount >= 20) confidence = "high";
    else if (commitCount >= 5) confidence = "medium";

    fileHotspots.push({
      path: fc.path,
      commits: commitCount,
      churn,
      bugFixCommits,
      score: Number(score.toFixed(6)),
      confidence,
      window: { since: windowStart, until: now },
      formulaVersion: HOTSPOT_FORMULA_VERSION,
    });
  }

  // Compute scores for directories (using directory churn)
  const dirHotspots = [];
  for (const dc of directoryChurn) {
    // Aggregate bug-fix commits for files in this directory
    let dirBugFixes = 0;
    let dirLastChange = 0;
    for (const [path, bf] of bugFixCommitsMap) {
      if (path.startsWith(dc.path + "/") || path === dc.path) {
        dirBugFixes += bf;
        const lc = lastChangeMap.get(path) || 0;
        if (lc > dirLastChange) dirLastChange = lc;
      }
    }

    const churn = dc.churn;
    const normalizedChurn = maxChurn > 0 ? churn / maxChurn : 0;
    const normalizedBugFixes = maxBugFixes > 0 ? dirBugFixes / maxBugFixes : 0;
    const daysSinceLastChange = dirLastChange > 0 ? (now - dirLastChange) / (24 * 60 * 60) : windowDays;
    const normalizedRecency = windowDays > 0 ? Math.max(0, 1 - daysSinceLastChange / windowDays) : 0;

    const score =
      CHURN_WEIGHT * normalizedChurn +
      BUGFIX_WEIGHT * normalizedBugFixes +
      RECENCY_WEIGHT * normalizedRecency;

    const commitCount = dc.commits;
    let confidence = "low";
    if (commitCount >= 20) confidence = "high";
    else if (commitCount >= 5) confidence = "medium";

    dirHotspots.push({
      path: dc.path,
      commits: commitCount,
      churn,
      bugFixCommits: dirBugFixes,
      score: Number(score.toFixed(6)),
      confidence,
      window: { since: windowStart, until: now },
      formulaVersion: HOTSPOT_FORMULA_VERSION,
    });
  }

  // Combine and sort all hotspots
  const allHotspots = [...fileHotspots, ...dirHotspots].sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    if (b.commits !== a.commits) return b.commits - a.commits;
    if (b.churn !== a.churn) return b.churn - a.churn;
    return a.path.localeCompare(b.path);
  });

  // Assign competition ranks
  const ranked = rankWithTies(allHotspots, (h) => h.score);

  return Object.freeze(ranked);
}

/**
 * Assign competition ranks (1, 2, 2, 4) to sorted items.
 *
 * @param {object[]} items - Pre-sorted items (highest first)
 * @param {function} valueFn - Function to extract the ranking value
 * @returns {object[]} Items with rank property added
 */
export function rankWithTies(items, valueFn) {
  const result = [];
  let rank = 1;
  let prevValue = null;

  for (let i = 0; i < items.length; i++) {
    const value = valueFn(items[i]);
    if (i > 0 && value !== prevValue) {
      rank = i + 1;
    }
    result.push({ ...items[i], rank });
    prevValue = value;
  }

  return result;
}
