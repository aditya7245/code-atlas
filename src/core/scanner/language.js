/**
 * Deterministic file classification.
 *
 * Classification is based on the normalized repository-relative path only. The
 * scanner does not read file contents for classification, so a file named
 * `README` without an extension is reported as `unknown` rather than guessed.
 */

import { baseName, normalizeRelativePath } from "./paths.js";

export const LANGUAGE_UNKNOWN = "unknown";

export const EXTENSION_LANGUAGES = Object.freeze({
  c: "c",
  cc: "cpp",
  cjs: "javascript",
  clj: "clojure",
  cljs: "clojure",
  cpp: "cpp",
  cs: "csharp",
  cxx: "cpp",
  dart: "dart",
  ex: "elixir",
  exs: "elixir",
  go: "go",
  h: "c",
  hh: "cpp",
  hpp: "cpp",
  hs: "haskell",
  hxx: "cpp",
  java: "java",
  js: "javascript",
  json: "json",
  jsx: "javascript",
  kt: "kotlin",
  kts: "kotlin",
  lua: "lua",
  mjs: "javascript",
  md: "markdown",
  php: "php",
  pl: "perl",
  proto: "protobuf",
  py: "python",
  pyw: "python",
  r: "r",
  rb: "ruby",
  rs: "rust",
  scss: "scss",
  sh: "shell",
  sql: "sql",
  svelte: "svelte",
  swift: "swift",
  toml: "toml",
  ts: "typescript",
  tsx: "typescript",
  txt: "text",
  vue: "vue",
  xml: "xml",
  yaml: "yaml",
  yml: "yaml",
});

export const FILENAME_LANGUAGES = Object.freeze({
  "cmakelists.txt": "cmake",
  dockerfile: "dockerfile",
  gemfile: "ruby",
  gnumakefile: "makefile",
  makefile: "makefile",
  rakefile: "ruby",
});

/**
 * Classify a repository-relative path.
 *
 * @param {string} relativePath
 * @returns {{ path: string, extension: string, language: string }}
 */
export function classifyFile(relativePath) {
  const normalized = normalizeRelativePath(relativePath);
  const name = baseName(normalized).toLowerCase();

  const filenameLanguage = FILENAME_LANGUAGES[name];
  if (filenameLanguage !== undefined) {
    return {
      path: normalized,
      extension: extensionOf(name),
      language: filenameLanguage,
    };
  }

  const extension = extensionOf(name);
  const language = EXTENSION_LANGUAGES[extension];
  return {
    path: normalized,
    extension,
    language: language ?? LANGUAGE_UNKNOWN,
  };
}

function extensionOf(lowerCaseName) {
  const index = lowerCaseName.lastIndexOf(".");
  if (index <= 0 || index === lowerCaseName.length - 1) return "";
  return lowerCaseName.slice(index + 1);
}