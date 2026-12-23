/**
 * Puts encoded videos into a bucket with wrangler, and with a manifest keeps each encode in its own folder.
 * The master always goes last, so a half finished upload or copy is never playable.
 */
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";

import { filesOf, namesOthers } from "./files";
import { dueForPrune, now, readManifest, restartWait, setCurrent, versionFolder, withoutOld, writeManifest } from "./manifest";
import { inBatches, r2, type R2, type R2Target } from "./r2";
import { versionOf, videoFiles } from "./version";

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
  const files = videoFiles(directory).filter((file) => file !== "master.m3u8");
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
    const folder = versionFolder(prefix, name, "");
    const count = await putFolder(bucket, directory, folder, options.cacheControl);
    console.log(`${name}: ${count} files uploaded to ${folder} in ${where}`);
    return;
  }
  const version = versionOf(directory);
  const versions = readManifest(manifest);
  const folder = versionFolder(prefix, name, version);
  // The manifest does not say which bucket a version went to, so a local upload must not pass for a remote one.
  if (versions[name]?.current === version && (await bucket.getText(`${folder}master.m3u8`)) !== null) {
    console.log(`${name}: ${version} is already current`);
    return;
  }
  // A video uploaded before versions keeps its old folder; record it so prune deletes it like any old version.
  const legacy = (await bucket.getText(`${versionFolder(prefix, name, "")}master.m3u8`)) === null ? undefined : "";
  const count = await putFolder(bucket, directory, folder, options.cacheControl ?? IMMUTABLE);
  const thumbnails = existsSync(join(directory, "thumbnails.vtt"));
  const latest = readManifest(manifest);
  if (latest[name]?.current !== version) writeManifest(manifest, setCurrent(latest, name, version, now(), { previous: legacy, thumbnails }));
  else if (options.remote) writeManifest(manifest, restartWait(latest, name, now(), legacy));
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
    const thumbnails = existsSync(join(directory, "thumbnails.vtt"));
    writeManifest(manifest, setCurrent(readManifest(manifest), name, version, now(), { previous: "", thumbnails }));
    console.log(`${name}: ${count} files copied from ${legacy} to ${folder}; ${manifest} now points at ${version}`);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

export type PruneOptions = R2Target & { prefix?: string; manifest: string; minAgeDays?: number; dryRun?: boolean };

/**
 * True when the manifest is not committed as it is: changed, new or gitignored. Any of those means an upload may not be
 * deployed yet. Outside a git repository there is nothing to check.
 */
export function hasUncommittedChanges(manifest: string): boolean {
  const git = (args: string[]) =>
    execFileSync("git", args, { cwd: dirname(manifest), encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
  try {
    git(["rev-parse", "--git-dir"]);
  } catch {
    return false;
  }
  try {
    git(["check-ignore", "-q", "--", basename(manifest)]);
    return true;
  } catch {
    // Not ignored: check-ignore exits 1.
  }
  return git(["status", "--porcelain", "--", basename(manifest)]).trim() !== "";
}

/**
 * Deletes the files of old versions replaced at least `minAgeDays` ago and drops them from the manifest. The age counts
 * from the upload, so run it only once the deploy that uses the new versions is live.
 */
export async function prune(name: string, options: PruneOptions): Promise<void> {
  const { prefix = "", manifest, minAgeDays = 1, dryRun = false } = options;
  const entry = readManifest(manifest)[name];
  if (!entry) {
    console.log(`${name}: not in ${manifest}, skipped`);
    return;
  }
  const due = dueForPrune(entry, now(), minAgeDays);
  const waiting = entry.old.length - due.length;
  if (!due.length) {
    console.log(`${name}: nothing to prune${waiting ? ` (${waiting} replaced less than ${minAgeDays} day(s) ago)` : ""}`);
    return;
  }
  const bucket = r2(options);
  for (const { version } of due) {
    const folder = versionFolder(prefix, name, version);
    const files = await filesOf((file) => bucket.getText(`${folder}${file}`));
    if (!files.length) {
      console.log(`${name}: no ${folder}master.m3u8 in ${options.bucket} (${options.remote ? "remote" : "local"}), so nothing was deleted and ${manifest} keeps "${version}". If it is really gone, remove it from the file.`);
      continue;
    }
    if (dryRun) {
      console.log(`${name}: would delete ${files.length} files in ${folder}\n  ${files.join("\n  ")}`);
      continue;
    }
    // Files that name others go after the files they name, and the master last, so if this stops part way the next
    // prune still finds the rest.
    const master = files.pop()!;
    const remove = (file: string) => bucket.remove(`${folder}${file}`);
    await inBatches(files.filter((file) => !namesOthers(file)), bucket.parallel, remove);
    await inBatches(files.filter(namesOthers), bucket.parallel, remove);
    await remove(master);
    writeManifest(manifest, withoutOld(readManifest(manifest), name, [version]));
    console.log(`${name}: deleted ${files.length + 1} files in ${folder}`);
  }
}
