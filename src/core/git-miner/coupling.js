/**
 * Temporal coupling analysis.
 *
 * Identifies files that frequently change together (co-change) with
 * support and confidence metrics.
 */

export const COUPLING_FORMULA_VERSION = "1.0.0";

/**
 * Compute temporal coupling pairs from commits.
 *
 * For each commit, all pairs of changed files are considered co-changes.
 * Support = number of commits where both files changed.
 * Confidence = support / max(commits touching file A, commits touching file B).
 *
 * @param {object} options
 * @param {object[]} options.commits - Commit records
 * @param {number} options.minSupport - Minimum co-change count (default 3)
 * @param {number} options.minConfidence - Minimum confidence ratio (default 0.3)
 * @returns {{ pairs: object[], diagnostics: object[] }}
 */
export function computeTemporalCoupling({ commits, minSupport = 3, minConfidence = 0.3 }) {
  const diagnostics = [];

  let support = minSupport;
  let confidence = minConfidence;

  if (support < 1) {
    diagnostics.push({
      code: "COUPLING_INVALID_MIN_SUPPORT",
      severity: "warning",
      message: `minSupport must be >= 1, got ${support}; using 1`,
      file: null,
      line: null,
    });
    support = 1;
  }

  if (confidence < 0 || confidence > 1) {
    diagnostics.push({
      code: "COUPLING_INVALID_MIN_CONFIDENCE",
      severity: "warning",
      message: `minConfidence must be in [0, 1], got ${confidence}; using 0.3`,
      file: null,
      line: null,
    });
    confidence = 0.3;
  }

  // Count commits per file
  const fileCommitCounts = new Map();
  for (const commit of commits) {
    const filesInCommit = new Set();
    for (const file of commit.files) {
      if (file.path) filesInCommit.add(file.path);
    }
    for (const path of filesInCommit) {
      fileCommitCounts.set(path, (fileCommitCounts.get(path) || 0) + 1);
    }
  }

  // Count co-changes
  const pairCounts = new Map(); // "a|b" -> { support, lastCommit }
  for (const commit of commits) {
    const filesInCommit = [...new Set(commit.files.map((f) => f.path).filter(Boolean))];
    if (filesInCommit.length < 2) continue;

    // Generate all pairs
    for (let i = 0; i < filesInCommit.length; i++) {
      for (let j = i + 1; j < filesInCommit.length; j++) {
        const a = filesInCommit[i];
        const b = filesInCommit[j];
        const [first, second] = a.localeCompare(b) < 0 ? [a, b] : [b, a];
        const key = `${first}|${second}`;

        const existing = pairCounts.get(key) || { support: 0, lastCoChange: null };
        existing.support += 1;
        // Update last co-change to the most recent (commits are sorted oldest first)
        existing.lastCoChange = commit.hash;
        pairCounts.set(key, existing);
      }
    }
  }

  // Build pairs with confidence
  const pairs = [];
  for (const [key, { support: pairSupport, lastCoChange }] of pairCounts) {
    if (pairSupport < support) continue;

    const [a, b] = key.split("|");
    const countA = fileCommitCounts.get(a) || 0;
    const countB = fileCommitCounts.get(b) || 0;
    const maxCount = Math.max(countA, countB);
    const pairConfidence = maxCount > 0 ? pairSupport / maxCount : 0;

    if (pairConfidence < confidence) continue;

    pairs.push({
      a,
      b,
      support: pairSupport,
      confidence: Number(pairConfidence.toFixed(6)),
      lastCoChange,
    });
  }

  // Sort by support descending, then confidence descending, then lexicographically
  pairs.sort((p1, p2) => {
    if (p2.support !== p1.support) return p2.support - p1.support;
    if (p2.confidence !== p1.confidence) return p2.confidence - p1.confidence;
    if (p1.a !== p2.a) return p1.a.localeCompare(p2.a);
    return p1.b.localeCompare(p2.b);
  });

  // Assign competition ranks
  const ranked = [];
  let rank = 1;
  let prevSupport = null;
  let prevConfidence = null;

  for (let i = 0; i < pairs.length; i++) {
    const p = pairs[i];
    if (i > 0 && (p.support !== prevSupport || p.confidence !== prevConfidence)) {
      rank = i + 1;
    }
    ranked.push({ ...p, rank });
    prevSupport = p.support;
    prevConfidence = p.confidence;
  }

  return { pairs: Object.freeze(ranked), diagnostics: Object.freeze(diagnostics) };
}

/**
 * Canonicalize a file pair (lexicographically sorted).
 */
export function canonicalizePair(a, b) {
  return a.localeCompare(b) < 0 ? [a, b] : [b, a];
}