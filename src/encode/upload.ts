/**
 * Puts encoded videos into a bucket with wrangler, and with a manifest keeps each encode in its own folder.
 * The master always goes last, so a half finished upload or copy is never playable.
 */
import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { filesOf } from "./files";
import { dueForPrune, readManifest, setCurrent, today, versionFolder, withoutOld, writeManifest } from "./manifest";
import { inBatches, r2, type R2, type R2Target } from "./r2";
import { versionOf } from "./version";

/** A version's folder never changes, so browsers and the CDN can keep it for a year. */
export const IMMUTABLE = "public, max-age=31536000, immutable";

export type UploadOptions = R2Target & {
  /** Folder holding `<name>/`. */
  out: string;
  /** Key prefix in the bucket, e.g. `video/`; empty for the bucket root. */
  prefix?: string;
  /** Defaults to a year with a manifest. Without one, re-encodes overwrite the same keys, so keep it short. */
  cacheControl?: string;
  /** JSON file recording each video's current and old versions. Without it, uploads go to `<prefix><name>/`. */
  manifest?: string;
};

async function putFolder(bucket: R2, directory: string, folder: string, cacheControl?: string): Promise<number> {
  const files = readdirSync(directory).filter((file) => file !== "master.m3u8");
  await inBatches(files, bucket.parallel, (file) => bucket.put(`${folder}${file}`, join(directory, file), cacheControl));
  await bucket.put(`${folder}master.m3u8`, join(directory, "master.m3u8"), cacheControl);
  return files.length + 1;
}

export async function upload(name: string, options: UploadOptions): Promise<void> {
  const { out, prefix = "", manifest } = options;
  const bucket = r2(options);
  const directory = join(out, name);
  const where = `${options.bucket} (${options.remote ? "remote" : "local"})`;
  if (!manifest) {
    const count = await putFolder(bucket, directory, `${prefix}${name}/`, options.cacheControl);
    console.log(`${name}: ${count} files uploaded to ${prefix}${name}/ in ${where}`);
    return;
  }
  const version = versionOf(directory);
  const versions = readManifest(manifest);
  if (versions[name]?.current === version) {
    console.log(`${name}: ${version} is already current`);
    return;
  }
  const folder = versionFolder(prefix, name, version);
  const count = await putFolder(bucket, directory, folder, options.cacheControl ?? IMMUTABLE);
  writeManifest(manifest, setCurrent(readManifest(manifest), name, version, today()));
  console.log(`${name}: ${count} files uploaded to ${folder} in ${where}; ${manifest} now points at ${version}`);
}

export type AdoptOptions = R2Target & { prefix?: string; manifest: string; cacheControl?: string };

/**
 * Copies a video uploaded before versions (`<prefix><name>/`) into a version folder and makes that current. The old
 * folder stays, as old version `""`, until prune deletes it.
 */
export async function adopt(name: string, options: AdoptOptions): Promise<void> {
  const { prefix = "", manifest } = options;
  if (readManifest(manifest)[name]) {
    console.log(`${name}: already in ${manifest}`);
    return;
  }
  const bucket = r2(options);
  const legacy = versionFolder(prefix, name, "");
  const files = await filesOf((file) => bucket.getText(`${legacy}${file}`));
  if (!files.length) throw new Error(`${name}: no ${legacy}master.m3u8 in ${options.bucket}`);
  const directory = mkdtempSync(join(tmpdir(), "video-kit-"));
  try {
    await inBatches(files, bucket.parallel, (file) => bucket.download(`${legacy}${file}`, join(directory, file)));
    const version = versionOf(directory);
    const folder = versionFolder(prefix, name, version);
    const count = await putFolder(bucket, directory, folder, options.cacheControl ?? IMMUTABLE);
    writeManifest(manifest, setCurrent(readManifest(manifest), name, version, today(), ""));
    console.log(`${name}: ${count} files copied from ${legacy} to ${folder}; ${manifest} now points at ${version}`);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

export type PruneOptions = R2Target & { prefix?: string; manifest: string; minAgeDays?: number; dryRun?: boolean };

/** Deletes the files of old versions replaced at least `minAgeDays` ago and drops them from the manifest. */
export async function prune(name: string, options: PruneOptions): Promise<void> {
  const { prefix = "", manifest, minAgeDays = 1, dryRun = false } = options;
  const entry = readManifest(manifest)[name];
  if (!entry) throw new Error(`${name}: not in ${manifest}`);
  const due = dueForPrune(entry, today(), minAgeDays);
  const waiting = entry.old.length - due.length;
  if (!due.length) {
    console.log(`${name}: nothing to prune${waiting ? ` (${waiting} replaced less than ${minAgeDays} day(s) ago)` : ""}`);
    return;
  }
  const bucket = r2(options);
  for (const { version } of due) {
    const folder = versionFolder(prefix, name, version);
    const files = await filesOf((file) => bucket.getText(`${folder}${file}`));
    if (dryRun) {
      console.log(`${name}: would delete ${files.length} files in ${folder}\n  ${files.join("\n  ")}`);
      continue;
    }
    // Master last, like uploads: if this stops part way, the master is still there to find the rest next time.
    const master = files.pop();
    await inBatches(files, bucket.parallel, (file) => bucket.remove(`${folder}${file}`));
    if (master) await bucket.remove(`${folder}${master}`);
    writeManifest(manifest, withoutOld(readManifest(manifest), name, [version]));
    console.log(`${name}: deleted ${files.length + 1} files in ${folder}`);
  }
}
