/** Names one encode by its content, so each encode gets its own folder and a repeat upload lands in the same one. */
import { createHash } from "node:crypto";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

/** 8 hex characters of SHA-256 over the folder's file names and contents, in name order. */
export function versionOf(directory: string): string {
  const hash = createHash("sha256");
  for (const file of readdirSync(directory).sort()) {
    const path = join(directory, file);
    if (!statSync(path).isFile()) continue;
    hash.update(`${file}\0`);
    hash.update(readFileSync(path));
    hash.update("\0");
  }
  return hash.digest("hex").slice(0, 8);
}
