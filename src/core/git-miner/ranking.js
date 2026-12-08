/**
 * Ranking utilities for deterministic ordering with tie-breaking.
 */

/**
 * Assign competition ranks (1, 2, 2, 4) to pre-sorted items.
 *
 * @param {object[]} items - Items sorted by ranking criteria (best first)
 * @param {function} valueFn - Function to extract the primary ranking value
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

/**
 * Canonicalize a pair of strings (lexicographically sorted).
 *
 * @param {string} a
 * @param {string} b
 * @returns {[string, string]} Sorted pair [smaller, larger]
 */
export function canonicalizePair(a, b) {
  return a.localeCompare(b) < 0 ? [a, b] : [b, a];
}

/**
 * Deterministic sort for commit records.
 *
 * @param {object[]} commits
 * @returns {object[]} Sorted commits
 */
export function sortCommits(commits) {
  return [...commits].sort((a, b) => {
    if (a.authorTimestamp !== b.authorTimestamp) {
      return a.authorTimestamp - b.authorTimestamp;
    }
    return a.hash.localeCompare(b.hash);
  });
}

/**
 * Deterministic sort for file paths.
 */
export function sortPaths(paths) {
  return [...paths].sort((a, b) => a.localeCompare(b));
}

/**
 * Deterministic sort for contributor records.
 */
export function sortContributors(contributors) {
  return [...contributors].sort((a, b) => {
    if (b.commits !== a.commits) return b.commits - a.commits;
    if (a.name !== b.name) return a.name.localeCompare(b.name);
    return a.email.localeCompare(b.email);
  });
}
