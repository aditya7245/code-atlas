/**
 * Git history mining for churn, hotspots, temporal coupling, and bus factor.
 *
 * Public surface:
 *   - mineHistory: run the mining pipeline on a repository
 *   - GIT_ERROR_CODES: stable error codes
 *   - GitError: error class for mining failures
 */

export { mineHistory, GIT_ERROR_CODES, GitError } from "./miner.js";
export { parseGitLog, parseNumStat } from "./parser.js";
export { computeChurn, aggregateChurnByDirectory } from "./churn.js";
export { scoreBugFix, BUG_FIX_KEYWORDS } from "./bug-fix.js";
export { computeHotspots, HOTSPOT_FORMULA_VERSION } from "./hotspots.js";
export { computeTemporalCoupling, COUPLING_FORMULA_VERSION } from "./coupling.js";
export { computeBusFactor, BUS_FACTOR_FORMULA_VERSION } from "./bus-factor.js";
export { rankWithTies, canonicalizePair } from "./ranking.js";
