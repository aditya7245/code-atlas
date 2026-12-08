/**
 * Churn computation from commit history.
 *
 * Aggregates insertions, deletions, and commit counts per file and directory.
 */

/**
 * Compute per-file churn from commits.
 *
 * @param {object[]} commits - Parsed commit records
 * @returns {{ fileChurn: object[], diagnostics: object[] }}
 */
export function computeChurn(commits) {
  const fileChurnMap = new Map();
  const diagnostics = [];

  for (const commit of commits) {
    for (const file of commit.files) {
      const path = file.path;
      if (!path) continue;

      const existing = fileChurnMap.get(path) || {
        path,
        insertions: 0,
        deletions: 0,
        churn: 0,
        commits: 0,
      };

      existing.insertions += file.insertions;
      existing.deletions += file.deletions;
      existing.churn = existing.insertions + existing.deletions;
      existing.commits += 1;

      fileChurnMap.set(path, existing);
    }
  }

  // Convert to sorted array
  const fileChurn = [...fileChurnMap.values()].sort((a, b) => {
    // Primary: churn descending
    if (b.churn !== a.churn) return b.churn - a.churn;
    // Secondary: commits descending
    if (b.commits !== a.commits) return b.commits - a.commits;
    // Tertiary: path ascending
    return a.path.localeCompare(b.path);
  });

  return { fileChurn, diagnostics };
}

/**
 * Aggregate file churn by directory.
 *
 * @param {object[]} fileChurn - Per-file churn records
 * @returns {object[]} Per-directory churn records sorted by churn descending
 */
export function aggregateChurnByDirectory(fileChurn) {
  const dirChurnMap = new Map();

  for (const fc of fileChurn) {
    const path = fc.path;
    const dir = path.includes("/") ? path.substring(0, path.lastIndexOf("/")) : "(root)";

    const existing = dirChurnMap.get(dir) || {
      path: dir,
      insertions: 0,
      deletions: 0,
      churn: 0,
      commits: 0,
      files: new Set(),
    };

    existing.insertions += fc.insertions;
    existing.deletions += fc.deletions;
    existing.churn = existing.insertions + existing.deletions;
    existing.commits += fc.commits;
    existing.files.add(path);

    dirChurnMap.set(dir, existing);
  }

  const dirChurn = [...dirChurnMap.values()]
    .map((d) => ({
      path: d.path,
      insertions: d.insertions,
      deletions: d.deletions,
      churn: d.churn,
      commits: d.commits,
      fileCount: d.files.size,
    }))
    .sort((a, b) => {
      if (b.churn !== a.churn) return b.churn - a.churn;
      if (b.commits !== a.commits) return b.commits - a.commits;
      return a.path.localeCompare(b.path);
    });

  return dirChurn;
}
