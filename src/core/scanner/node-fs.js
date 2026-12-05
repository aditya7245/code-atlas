/**
 * Node.js filesystem adapter used by repository discovery.
 *
 * The adapter is the only place in the scanner that touches the real
 * filesystem. Tests inject an in-memory implementation with the same shape.
 */

import { lstat, open, readdir, readFile, realpath } from "node:fs/promises";

export function createNodeFs() {
  return Object.freeze({
    realpath: (path) => realpath(path),
    lstat: (path) => lstat(path),
    readdir: (path) => readdir(path),
    readFile: (path, encoding) => readFile(path, encoding),
    async readChunk(path, length) {
      const handle = await open(path, "r");
      try {
        const buffer = Buffer.alloc(length);
        const { bytesRead } = await handle.read(buffer, 0, length, 0);
        return buffer.subarray(0, bytesRead);
      } finally {
        await handle.close();
      }
    },
  });
}