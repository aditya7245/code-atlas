/**
 * Repository discovery and static profiling.
 *
 * Public surface:
 *   - discoverRepository: validate Git metadata and enumerate files;
 *   - createNodeFs: production filesystem adapter;
 *   - classification, ignore, and error helpers for callers and tests.
 */

export {
  DISCOVERY_DIAGNOSTIC_CODES,
  DISCOVERY_SCHEMA_VERSION,
  DEFAULT_BUILTIN_IGNORES,
  DEFAULT_LIMITS,
  DEFAULT_SECRET_PATTERNS,
  SKIP_REASONS,
  discoverRepository,
} from "./discovery.js";
export {
  REPOSITORY_ERROR_CODES,
  RepositoryError,
} from "./errors.js";
export {
  IGNORE_DIAGNOSTIC_CODES,
  IgnoreMatcher,
  MAX_IGNORE_PATTERN_LENGTH,
  createIgnoreMatcher,
  parseIgnoreSource,
} from "./ignore.js";
export {
  EXTENSION_LANGUAGES,
  FILENAME_LANGUAGES,
  LANGUAGE_UNKNOWN,
  classifyFile,
} from "./language.js";
export {
  FILE_TREE_SCHEMA_VERSION,
  TREE_DIAGNOSTIC_CODES,
  buildFileTree,
  fingerprintFileTree,
} from "./tree.js";
export {
  PROFILE_DIAGNOSTIC_CODES,
  PROFILE_SCHEMA_VERSION,
  countLines,
  profileRepositoryLines,
} from "./profile.js";
export {
  COMPLEXITY_DIAGNOSTIC_CODES,
  COMPLEXITY_SCHEMA_VERSION,
  COMPLEXITY_FORMULA_VERSION,
  computeComplexity,
  profileRepositoryComplexity,
} from "./complexity.js";
export { GIT_METADATA_CODES, readGitMetadata } from "./git-metadata.js";
export { createNodeFs } from "./node-fs.js";
export {
  MAX_RELATIVE_PATH_LENGTH,
  baseName,
  compareStrings,
  isPathWithin,
  normalizeRelativePath,
  relativeToBase,
} from "./paths.js";