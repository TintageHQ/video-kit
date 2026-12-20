/** Puts an encoded folder into a bucket with wrangler. The master goes last, so a half finished upload is never playable. */
import { execFile } from "node:child_process";
import { readdirSync } from "node:fs";
import { extname, join } from "node:path";
import { promisify } from "node:util";

const TYPES: Record<string, string> = {
  ".m3u8": "application/vnd.apple.mpegurl",
  ".mp4": "video/mp4",
  ".m4s": "video/iso.segment",
  ".vtt": "text/vtt",
  ".jpg": "image/jpeg",
  ".webp": "image/webp",
};

export type UploadOptions = {
  /** Folder holding `<name>/`. */
  out: string;
  bucket: string;
  /** Key prefix in the bucket, e.g. `video/`; empty for the bucket root. */
  prefix?: string;
  /** The real bucket, or wrangler's local one for the dev server. */
  remote: boolean;
  /** Re-encoded videos keep their file names, so keep this short. */
  cacheControl?: string;
  /** Folder whose wrangler config names the account, when it is not the current one. */
  wranglerCwd?: string;
};

export async function upload(name: string, { out, bucket, prefix = "", remote, cacheControl, wranglerCwd }: UploadOptions): Promise<void> {
  const directory = join(out, name);
  const files = readdirSync(directory).filter((file) => file !== "master.m3u8");
  const put = (file: string) =>
    promisify(execFile)(
      "bunx",
      [
        "wrangler", "r2", "object", "put", `${bucket}/${prefix}${name}/${file}`,
        "--file", join(directory, file),
        "--content-type", TYPES[extname(file)] ?? "application/octet-stream",
        ...(cacheControl ? ["--cache-control", cacheControl] : []),
        remote ? "--remote" : "--local",
      ],
      { cwd: wranglerCwd },
    );
  // Local R2 is one SQLite file, which concurrent writers would lock.
  const parallel = remote ? 6 : 1;
  for (let i = 0; i < files.length; i += parallel) await Promise.all(files.slice(i, i + parallel).map(put));
  await put("master.m3u8");
  console.log(`${name}: ${files.length + 1} files uploaded to ${bucket}/${prefix}${name}/ (${remote ? "remote" : "local"})`);
}
