/**
 * In-memory filesystem adapter for deterministic scanner tests.
 *
 * Paths are POSIX-style and rooted at `/repo` by default. The adapter models
 * regular files, directories, symbolic links, unreadable entries, special
 * files, and configurable directory listing order.
 */

function normalize(path) {
  if (typeof path !== "string") {
    throw new TypeError("path must be a string");
  }
  const value = path.replaceAll("\\", "/");
  const absolute = value.startsWith("/");
  const parts = [];
  for (const segment of value.split("/")) {
    if (segment === "" || segment === ".") continue;
    if (segment === "..") {
      if (parts.length > 0 && parts[parts.length - 1] !== "..") {
        parts.pop();
      } else if (!absolute) {
        parts.push("..");
      }
      continue;
    }
    parts.push(segment);
  }
  return `${absolute ? "/" : ""}${parts.join("/")}`;
}

function dirname(path) {
  const normalized = normalize(path);
  const index = normalized.lastIndexOf("/");
  if (index === -1) return ".";
  if (index === 0) return "/";
  return normalized.slice(0, index);
}

function basename(path) {
  const normalized = normalize(path);
  const index = normalized.lastIndexOf("/");
  return index === -1 ? normalized : normalized.slice(index + 1);
}

function join(...parts) {
  return normalize(parts.join("/"));
}

function fsError(code) {
  const error = new Error(code);
  error.code = code;
  return error;
}

function statOf(kind, size = 0) {
  return {
    size,
    isDirectory: () => kind === "directory",
    isFile: () => kind === "file",
    isSymbolicLink: () => kind === "symlink",
  };
}

export function createMemoryFs({
  root = "/repo",
  files = {},
  directories = [],
  symlinks = {},
  unreadableFiles = [],
  unreadableReads = [],
  unreadableDirectories = [],
  specialFiles = [],
  readdirOrder = "insertion",
} = {}) {
  const rootPath = normalize(root);
  const directorySet = new Set([rootPath]);
  const fileMap = new Map();
  const symlinkMap = new Map();
  const unreadableFileSet = new Set();
  const unreadableReadSet = new Set();
  const unreadableDirectorySet = new Set();
  const specialSet = new Set();

  function ensureParents(path) {
    let current = dirname(path);
    while (current !== "." && current !== "/") {
      directorySet.add(current);
      current = dirname(current);
    }
    directorySet.add("/");
  }

  for (const directory of directories) {
    const absolute = normalize(
      directory.startsWith("/") ? directory : join(rootPath, directory),
    );
    directorySet.add(absolute);
    ensureParents(absolute);
  }

  for (const [key, content] of Object.entries(files)) {
    const absolute = normalize(
      key.startsWith("/") ? key : join(rootPath, key),
    );
    fileMap.set(
      absolute,
      Buffer.isBuffer(content) ? content : Buffer.from(String(content)),
    );
    ensureParents(absolute);
  }

  for (const [key, target] of Object.entries(symlinks)) {
    const absolute = normalize(
      key.startsWith("/") ? key : join(rootPath, key),
    );
    symlinkMap.set(absolute, target);
    ensureParents(absolute);
  }

  for (const key of unreadableFiles) {
    unreadableFileSet.add(
      normalize(key.startsWith("/") ? key : join(rootPath, key)),
    );
  }
  for (const key of unreadableReads) {
    unreadableReadSet.add(
      normalize(key.startsWith("/") ? key : join(rootPath, key)),
    );
  }
  for (const key of unreadableDirectories) {
    unreadableDirectorySet.add(
      normalize(key.startsWith("/") ? key : join(rootPath, key)),
    );
  }
  for (const key of specialFiles) {
    specialSet.add(
      normalize(key.startsWith("/") ? key : join(rootPath, key)),
    );
    ensureParents(key.startsWith("/") ? key : join(rootPath, key));
  }

  function resolveLink(path, seen) {
    const target = symlinkMap.get(path);
    if (target === undefined) return path;
    if (seen.has(path)) throw fsError("ELOOP");
    seen.add(path);
    const next = normalize(
      target.startsWith("/") ? target : join(dirname(path), target),
    );
    return resolveLink(next, seen);
  }

  return Object.freeze({
    root: rootPath,
    async realpath(path) {
      const start = normalize(path);
      const resolved = resolveLink(start, new Set());
      if (fileMap.has(resolved)) return resolved;
      if (directorySet.has(resolved)) return resolved;
      throw fsError("ENOENT");
    },
    async lstat(path) {
      const normalized = normalize(path);
      if (unreadableFileSet.has(normalized)) throw fsError("EACCES");
      if (symlinkMap.has(normalized)) {
        return statOf("symlink", symlinkMap.get(normalized).length);
      }
      if (fileMap.has(normalized)) {
        return statOf("file", fileMap.get(normalized).length);
      }
      if (specialSet.has(normalized)) return statOf("special");
      if (directorySet.has(normalized)) return statOf("directory");
      throw fsError("ENOENT");
    },
    async readdir(path) {
      const normalized = normalize(path);
      if (unreadableDirectorySet.has(normalized)) throw fsError("EACCES");
      if (!directorySet.has(normalized)) throw fsError("ENOTDIR");

      const entries = [];
      const seen = new Set();
      function add(candidate) {
        if (seen.has(candidate)) return;
        seen.add(candidate);
        entries.push(candidate);
      }
      for (const candidate of fileMap.keys()) {
        if (dirname(candidate) === normalized) add(basename(candidate));
      }
      for (const candidate of directorySet) {
        if (candidate !== normalized && dirname(candidate) === normalized) {
          add(basename(candidate));
        }
      }
      for (const candidate of symlinkMap.keys()) {
        if (dirname(candidate) === normalized) add(basename(candidate));
      }
      for (const candidate of specialSet) {
        if (dirname(candidate) === normalized) add(basename(candidate));
      }
      for (const candidate of unreadableFileSet) {
        if (dirname(candidate) === normalized) add(basename(candidate));
      }

      if (readdirOrder === "reverse") entries.reverse();
      if (readdirOrder === "sorted") entries.sort();
      return entries;
    },
    async readFile(path, encoding) {
      const normalized = normalize(path);
      if (unreadableFileSet.has(normalized)) throw fsError("EACCES");
      if (unreadableReadSet.has(normalized)) throw fsError("EACCES");
      const resolved = symlinkMap.has(normalized)
        ? resolveLink(normalized, new Set())
        : normalized;
      if (!fileMap.has(resolved)) {
        if (directorySet.has(resolved)) throw fsError("EISDIR");
        throw fsError("ENOENT");
      }
      const content = fileMap.get(resolved);
      return encoding === undefined ? content : content.toString(encoding);
    },
    async readChunk(path, length) {
      const normalized = normalize(path);
      if (unreadableFileSet.has(normalized)) throw fsError("EACCES");
      if (unreadableReadSet.has(normalized)) throw fsError("EACCES");
      const resolved = symlinkMap.has(normalized)
        ? resolveLink(normalized, new Set())
        : normalized;
      if (!fileMap.has(resolved)) throw fsError("ENOENT");
      return fileMap.get(resolved).subarray(0, length);
    },
  });
}

export function memoryError(code) {
  return fsError(code);
}

export { normalize as normalizeMemoryPath, dirname as memoryDirname }; 