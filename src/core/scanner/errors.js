/**
 * Stable error types for repository discovery.
 *
 * Discovery errors are fatal only when the repository cannot be analyzed at
 * all. Per-entry problems are diagnostics, never exceptions.
 */

export const REPOSITORY_ERROR_CODES = Object.freeze({
  INVALID_REPOSITORY: "INVALID_REPOSITORY",
  NOT_A_GIT_REPOSITORY: "NOT_A_GIT_REPOSITORY",
  INVALID_CONFIGURATION: "INVALID_CONFIGURATION",
});

export const EXIT_CODES = Object.freeze({
  SUCCESS: 0,
  USAGE: 1,
  RUNTIME: 2,
  NOT_IMPLEMENTED: 3,
});

export class RepositoryError extends Error {
  /**
   * @param {string} code One of REPOSITORY_ERROR_CODES.
   * @param {string} message Actionable message without absolute paths.
   */
  constructor(code, message) {
    super(message);
    this.name = "RepositoryError";
    this.code = code;
  }
}