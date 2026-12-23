/** The few R2 object commands the CLI needs, through wrangler so its login and account config are used. */
import { execFile } from "node:child_process";
import { extname } from "node:path";
import { promisify } from "node:util";

const run = promisify(execFile);

const TYPES: Record<string, string> = {
  ".m3u8": "application/vnd.apple.mpegurl",
  ".mp4": "video/mp4",
  ".m4s": "video/iso.segment",
  ".vtt": "text/vtt",
  ".jpg": "image/jpeg",
  ".webp": "image/webp",
  ".png": "image/png",
  ".avif": "image/avif",
};

export type R2Target = {
  bucket: string;
  /** The real bucket, or wrangler's local one for the dev server. */
  remote: boolean;
  /** Folder whose wrangler config names the account, when it is not the current one. */
  wranglerCwd?: string;
};

const MISSING = "The specified key does not exist";
const ATTEMPTS = 3;

export function r2({ bucket, remote, wranglerCwd }: R2Target) {
  const where = remote ? "--remote" : "--local";
  const missing = (error: unknown) => String((error as { stderr?: string }).stderr ?? error).includes(MISSING);
  /**
   * One wrangler call, tried up to 3 times: a single failed process among hundreds should not stop an upload.
   * `--no-install` uses an installed wrangler and never downloads whatever is newest to run with your login.
   */
  const wrangler = async (args: string[]) => {
    for (let attempt = 1; ; attempt++) {
      try {
        return await run("bunx", ["--no-install", "wrangler", "r2", "object", ...args, where], { cwd: wranglerCwd, maxBuffer: 64 * 1024 * 1024 });
      } catch (error) {
        if (missing(error) || attempt >= ATTEMPTS) throw error;
        await new Promise((done) => setTimeout(done, 1000 * attempt));
      }
    }
  };
  return {
    /** Local R2 is one SQLite file, which concurrent writers would lock. */
    parallel: remote ? 6 : 1,
    put: (key: string, file: string, cacheControl?: string) =>
      wrangler([
        "put", `${bucket}/${key}`, "--file", file,
        "--content-type", TYPES[extname(key)] ?? "application/octet-stream",
        ...(cacheControl ? ["--cache-control", cacheControl] : []),
      ]),
    /** The object's text, or null when there is no such key. */
    getText: async (key: string): Promise<string | null> => {
      try {
        return (await wrangler(["get", `${bucket}/${key}`, "--pipe"])).stdout;
      } catch (error) {
        if (missing(error)) return null;
        throw error;
      }
    },
    /** Saves the object to `file`; false when there is no such key. */
    download: async (key: string, file: string): Promise<boolean> => {
      try {
        await wrangler(["get", `${bucket}/${key}`, "--file", file]);
        return true;
      } catch (error) {
        if (missing(error)) return false;
        throw error;
      }
    },
    /** Deleting a key that is not there succeeds. */
    remove: (key: string) => wrangler(["delete", `${bucket}/${key}`]),
  };
}

export type R2 = ReturnType<typeof r2>;

/** Runs `task` on every item, `parallel` at a time, in order of the batches. */
export async function inBatches<T>(items: T[], parallel: number, task: (item: T) => Promise<unknown>): Promise<void> {
  for (let i = 0; i < items.length; i += parallel) await Promise.all(items.slice(i, i + parallel).map(task));
}
