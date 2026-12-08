/**
 * Bug-fix commit classification using keyword matching.
 *
 * Uses a documented, configurable keyword set with case-insensitive
 * word-boundary matching.
 */

/**
 * Default bug-fix keywords (case-insensitive, word-boundary matched).
 * These are common patterns in commit messages that indicate bug fixes.
 */
export const BUG_FIX_KEYWORDS = Object.freeze([
  "fix",
  "fixes",
  "fixed",
  "bug",
  "bugs",
  "defect",
  "defects",
  "patch",
  "patches",
  "hotfix",
  "hotfixes",
  "repair",
  "repairs",
  "resolve",
  "resolves",
  "resolved",
  "regression",
  "regressions",
  "crash",
  "crashes",
  "hang",
  "hangs",
  "leak",
  "leaks",
  "race",
  "races",
  "deadlock",
  "deadlocks",
  "overflow",
  "overflows",
  "underflow",
  "underflows",
  "assertion",
  "assertions",
  "off-by-one",
  "off by one",
  "null pointer",
  "null-pointer",
  "segfault",
  "segfaults",
  "exception",
  "exceptions",
  "error",
  "errors",
  "mistake",
  "mistakes",
  "typo",
  "typos",
  "oversight",
  "oversights",
  "logic error",
  "logic-error",
  "incorrect",
  "wrong",
  "broken",
  "breaks",
  "breakage",
]);

/**
 * Score a commit subject for bug-fix likelihood.
 *
 * @param {string} subject - Commit subject line
 * @param {string[]} keywords - Keyword array (defaults to BUG_FIX_KEYWORDS)
 * @returns {boolean} True if any keyword matches as a whole word
 */
export function scoreBugFix(subject, keywords = BUG_FIX_KEYWORDS) {
  if (!subject || typeof subject !== "string") {
    return false;
  }

  const normalized = subject.toLowerCase();

  // Match whole words only (word boundaries)
  for (const keyword of keywords) {
    const kw = keyword.toLowerCase();
    // Escape regex special characters in keyword
    const escaped = kw.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const regex = new RegExp(`(^|\\W)${escaped}(\\W|$)`, "i");
    if (regex.test(normalized)) {
      return true;
    }
  }

  return false;
}
