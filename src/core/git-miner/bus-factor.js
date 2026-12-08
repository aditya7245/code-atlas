/**
 * Bus factor computation.
 *
 * Calculates the minimum number of contributors needed to reach a
 * concentration threshold (e.g., 80%) of commits for a file, directory,
 * or module.
 */

export const BUS_FACTOR_FORMULA_VERSION = "1.0.0";

/**
 * Compute bus factor for files, directories, and modules.
 *
 * @param {object} options
 * @param {object[]} options.commits - Commit records
 * @param {object[]} options.fileChurn - Per-file churn records
 * @param {number} options.threshold - Concentration threshold (0-1, default 0.8)
 * @returns {{ records: object[], contributors: object[], diagnostics: object[] }}
 */
export function computeBusFactor({ commits, fileChurn, threshold = 0.8 }) {
  const diagnostics = [];

  if (threshold <= 0 || threshold > 1) {
    diagnostics.push({
      code: "BUS_FACTOR_INVALID_THRESHOLD",
      severity: "warning",
      message: `threshold must be in (0, 1], got ${threshold}; using 0.8`,
      file: null,
      line: null,
    });
    threshold = 0.8;
  }

  // Aggregate contributor stats per file
  const fileContributors = new Map(); // path -> Map<"name<email>", { commits, insertions, deletions, filesTouched }>
  const allContributors = new Map(); // "name<email>" -> { commits, insertions, deletions, filesTouched: Set }

  for (const commit of commits) {
    const authorKey = `${commit.authorName}<${commit.authorEmail}>`;
    const filesInCommit = new Set();

    for (const file of commit.files) {
      if (!file.path) continue;
      filesInCommit.add(file.path);

      // Per-file contributor stats
      if (!fileContributors.has(file.path)) {
        fileContributors.set(file.path, new Map());
      }
      const fc = fileContributors.get(file.path);
      const existing = fc.get(authorKey) || { commits: 0, insertions: 0, deletions: 0 };
      existing.commits += 1;
      existing.insertions += file.insertions;
      existing.deletions += file.deletions;
      fc.set(authorKey, existing);
    }

    // Global contributor stats
    const global = allContributors.get(authorKey) || { commits: 0, insertions: 0, deletions: 0, filesTouched: new Set() };
    global.commits += 1;
    for (const file of commit.files) {
      global.insertions += file.insertions;
      global.deletions += file.deletions;
      if (file.path) global.filesTouched.add(file.path);
    }
    allContributors.set(authorKey, global);
  }

  // Convert global contributors to sorted array
  const contributors = [...allContributors.entries()]
    .map(([key, stats]) => {
      const [name, email] = parseAuthorKey(key);
      return {
        name,
        email,
        commits: stats.commits,
        insertions: stats.insertions,
        deletions: stats.deletions,
        filesTouched: stats.filesTouched.size,
      };
    })
    .sort((a, b) => {
      if (b.commits !== a.commits) return b.commits - a.commits;
      if (a.name !== b.name) return a.name.localeCompare(b.name);
      return a.email.localeCompare(b.email);
    });

  // Build contributor lookup for share calculation
  const totalCommits = commits.length;
  const contributorShareMap = new Map();
  for (const c of contributors) {
    const key = `${c.name}<${c.email}>`;
    contributorShareMap.set(key, totalCommits > 0 ? c.commits / totalCommits : 0);
  }

  // Compute bus factor per file
  const fileRecords = [];
  for (const fc of fileChurn) {
    const path = fc.path;
    const contributorsMap = fileContributors.get(path);
    if (!contributorsMap || contributorsMap.size === 0) continue;

    const sortedContributors = [...contributorsMap.entries()]
      .map(([key, stats]) => {
        const [name, email] = parseAuthorKey(key);
        const totalFileCommits = fc.commits;
        const share = totalFileCommits > 0 ? stats.commits / totalFileCommits : 0;
        return { name, email, commits: stats.commits, share: Number(share.toFixed(6)) };
      })
      .sort((a, b) => {
        if (b.commits !== a.commits) return b.commits - a.commits;
        if (a.name !== b.name) return a.name.localeCompare(b.name);
        return a.email.localeCompare(b.email);
      });

    // Compute bus factor: minimum contributors to reach threshold
    let cumulativeShare = 0;
    let factor = 0;
    for (const c of sortedContributors) {
      cumulativeShare += c.share;
      factor += 1;
      if (cumulativeShare >= threshold) break;
    }

    fileRecords.push({
      scope: { type: "file", path },
      contributors: sortedContributors,
      factor,
      threshold,
    });
  }

  // Compute bus factor per directory
  const dirChurn = aggregateChurnByDirectoryForBusFactor(fileChurn);
  const dirRecords = [];
  for (const dc of dirChurn) {
    const dirPath = dc.path;
    // Aggregate contributors for all files in this directory
    const dirContributors = new Map();

    for (const [filePath, contributorsMap] of fileContributors) {
      if (filePath.startsWith(dirPath + "/") || filePath === dirPath) {
        for (const [key, stats] of contributorsMap) {
          const existing = dirContributors.get(key) || { commits: 0, insertions: 0, deletions: 0 };
          existing.commits += stats.commits;
          existing.insertions += stats.insertions;
          existing.deletions += stats.deletions;
          dirContributors.set(key, existing);
        }
      }
    }

    if (dirContributors.size === 0) continue;

    const totalDirCommits = dc.commits;
    const sortedContributors = [...dirContributors.entries()]
      .map(([key, stats]) => {
        const [name, email] = parseAuthorKey(key);
        const share = totalDirCommits > 0 ? stats.commits / totalDirCommits : 0;
        return { name, email, commits: stats.commits, share: Number(share.toFixed(6)) };
      })
      .sort((a, b) => {
        if (b.commits !== a.commits) return b.commits - a.commits;
        if (a.name !== b.name) return a.name.localeCompare(b.name);
        return a.email.localeCompare(b.email);
      });

    let cumulativeShare = 0;
    let factor = 0;
    for (const c of sortedContributors) {
      cumulativeShare += c.share;
      factor += 1;
      if (cumulativeShare >= threshold) break;
    }

    dirRecords.push({
      scope: { type: "directory", path: dirPath },
      contributors: sortedContributors,
      factor,
      threshold,
    });
  }

  // Compute bus factor for module (top-level directory or root)
  const moduleRecords = [];
  const moduleContributors = new Map();
  for (const [filePath, contributorsMap] of fileContributors) {
    const modulePath = filePath.includes("/") ? filePath.substring(0, filePath.indexOf("/")) : "(root)";
    if (!moduleContributors.has(modulePath)) {
      moduleContributors.set(modulePath, new Map());
    }
    const modMap = moduleContributors.get(modulePath);
    for (const [key, stats] of contributorsMap) {
      const existing = modMap.get(key) || { commits: 0, insertions: 0, deletions: 0 };
      existing.commits += stats.commits;
      existing.insertions += stats.insertions;
      existing.deletions += stats.deletions;
      modMap.set(key, existing);
    }
  }

  for (const [modulePath, contributorsMap] of moduleContributors) {
    if (contributorsMap.size === 0) continue;

    // Sum commits for this module
    let totalModuleCommits = 0;
    for (const fc of fileChurn) {
      const modPath = fc.path.includes("/") ? fc.path.substring(0, fc.path.indexOf("/")) : "(root)";
      if (modPath === modulePath) {
        totalModuleCommits += fc.commits;
      }
    }

    const sortedContributors = [...contributorsMap.entries()]
      .map(([key, stats]) => {
        const [name, email] = parseAuthorKey(key);
        const share = totalModuleCommits > 0 ? stats.commits / totalModuleCommits : 0;
        return { name, email, commits: stats.commits, share: Number(share.toFixed(6)) };
      })
      .sort((a, b) => {
        if (b.commits !== a.commits) return b.commits - a.commits;
        if (a.name !== b.name) return a.name.localeCompare(b.name);
        return a.email.localeCompare(b.email);
      });

    let cumulativeShare = 0;
    let factor = 0;
    for (const c of sortedContributors) {
      cumulativeShare += c.share;
      factor += 1;
      if (cumulativeShare >= threshold) break;
    }

    moduleRecords.push({
      scope: { type: "module", path: modulePath },
      contributors: sortedContributors,
      factor,
      threshold,
    });
  }

  // Combine all records and sort
  const allRecords = [...fileRecords, ...dirRecords, ...moduleRecords].sort((a, b) => {
    // Primary: factor ascending (lower bus factor = higher risk)
    if (a.factor !== b.factor) return a.factor - b.factor;
    // Secondary: scope type order (file > directory > module)
    const typeOrder = { file: 0, directory: 1, module: 2 };
    const aOrder = typeOrder[a.scope.type] ?? 3;
    const bOrder = typeOrder[b.scope.type] ?? 3;
    if (aOrder !== bOrder) return aOrder - bOrder;
    // Tertiary: path
    return a.scope.path.localeCompare(b.scope.path);
  });

  // Assign competition ranks
  const ranked = [];
  let rank = 1;
  let prevFactor = null;

  for (let i = 0; i < allRecords.length; i++) {
    const r = allRecords[i];
    if (i > 0 && r.factor !== prevFactor) {
      rank = i + 1;
    }
    ranked.push({ ...r, rank });
    prevFactor = r.factor;
  }

  return {
    records: Object.freeze(ranked),
    contributors: Object.freeze(contributors),
    diagnostics: Object.freeze(diagnostics),
  };
}

/**
 * Parse author key "name<email>" into components.
 */
function parseAuthorKey(key) {
  const match = key.match(/^(.+)<(.+)>$/);
  if (match) {
    return [match[1], match[2]];
  }
  return [key, ""];
}

/**
 * Aggregate file churn by directory (for bus factor).
 */
function aggregateChurnByDirectoryForBusFactor(fileChurn) {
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
    };

    existing.insertions += fc.insertions;
    existing.deletions += fc.deletions;
    existing.churn = existing.insertions + existing.deletions;
    existing.commits += fc.commits;

    dirChurnMap.set(dir, existing);
  }

  return [...dirChurnMap.values()].map((d) => ({
    path: d.path,
    insertions: d.insertions,
    deletions: d.deletions,
    churn: d.churn,
    commits: d.commits,
  }));
}
