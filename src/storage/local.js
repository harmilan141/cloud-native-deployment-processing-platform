// Files in a folder on disk (default ./data): stands in for S3 on a laptop.
// Keys look like S3 keys: input/<jobId>.csv, output/<jobId>.json
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";

export function createLocalStorage({ dataDir }) {
  const root = path.resolve(dataDir);

  function fileFor(key) {
    const file = path.resolve(root, key);
    if (!file.startsWith(root + path.sep)) throw new Error(`Invalid storage key: ${key}`);
    return file;
  }

  return {
    kind: "local",

    async put(key, body) {
      const file = fileFor(key);
      await mkdir(path.dirname(file), { recursive: true });
      await writeFile(file, body);
    },

    async get(key) {
      return readFile(fileFor(key));
    },

    // No signed URLs on disk: the API sends the file itself.
    downloadUrl: null,
  };
}
