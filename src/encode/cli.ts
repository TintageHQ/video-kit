#!/usr/bin/env bun
/**
 *   video-kit encode <source> <name> --out <dir> [--poster-at seconds] [--captions file.vtt | --captions-dir dir] [--captions-language en] [--captions-name English]
 *     (--captions-dir uses <dir>/<name>.vtt when it exists, so an app can keep its caption files and re-encode safely)
 *   video-kit thumbnails <name>... --out <dir>          (add hover previews to an encoded video, from its top rendition)
 *   video-kit captions <name> --out <dir> --captions file.vtt [--captions-language en] [--captions-name English]
 *   video-kit upload <name>... --out <dir> --bucket <bucket> [--manifest versions.json] [--prefix video/] [--remote] [--cache-control value] [--wrangler-cwd dir]
 *   video-kit adopt <name>... --manifest versions.json --bucket <bucket> [--prefix video/] [--remote] [--wrangler-cwd dir]
 *   video-kit prune <name>... --manifest versions.json --bucket <bucket> [--prefix video/] [--remote] [--min-age-days 1] [--dry-run] [--wrangler-cwd dir]
 */
import { existsSync } from "node:fs";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";

import { checkVideoName } from "../files";
import { addCaptions, addThumbnails, encode } from "./encode";
import { readManifest } from "./manifest";
import { adopt, hasUncommittedChanges, prune, upload } from "./upload";

const COMMANDS = ["encode", "thumbnails", "captions", "upload", "adopt", "prune"];
const [command = "", ...rest] = process.argv.slice(2);
const { values, positionals } = parseArgs({
  args: rest,
  allowPositionals: true,
  options: {
    out: { type: "string" },
    "poster-at": { type: "string" },
    captions: { type: "string" },
    "captions-dir": { type: "string" },
    "captions-language": { type: "string", default: "en" },
    "captions-name": { type: "string", default: "English" },
    bucket: { type: "string" },
    prefix: { type: "string", default: "" },
    remote: { type: "boolean", default: false },
    "cache-control": { type: "string" },
    "wrangler-cwd": { type: "string" },
    manifest: { type: "string" },
    "min-age-days": { type: "string", default: "1" },
    "dry-run": { type: "boolean", default: false },
  },
});

function fail(message: string): never {
  console.error(message);
  process.exit(1);
}

if (!COMMANDS.includes(command)) fail(`Commands: ${COMMANDS.join(", ")}. See the top of src/encode/cli.ts.`);

// Every other command takes only video names, which become folders.
if (command !== "encode") for (const name of positionals) checkVideoName(name);

if (command === "encode") {
  const out = values.out ? resolve(values.out) : fail("--out <dir> is required.");
  const [source, name] = positionals;
  if (!source || !name) fail("Usage: video-kit encode <source> <name> --out <dir> [--poster-at seconds] [--captions file.vtt]");
  const fromDir = values["captions-dir"] ? join(resolve(values["captions-dir"]), `${name}.vtt`) : undefined;
  const captionsFile = values.captions ? resolve(values.captions) : fromDir && existsSync(fromDir) ? fromDir : undefined;
  const captions = captionsFile
    ? { file: captionsFile, language: values["captions-language"], name: values["captions-name"] }
    : undefined;
  const posterAt = values["poster-at"] === undefined ? undefined : Number(values["poster-at"]);
  if (posterAt !== undefined && !(Number.isFinite(posterAt) && posterAt >= 0)) fail("--poster-at takes seconds, like 3 or 1.5.");
  console.log(encode(resolve(source), name, { out, posterAt, captions }));
} else if (command === "thumbnails") {
  const out = values.out ? resolve(values.out) : fail("--out <dir> is required.");
  if (!positionals.length) fail("Usage: video-kit thumbnails <name>... --out <dir>");
  for (const name of positionals) {
    addThumbnails(join(out, name));
    console.log(`${name}: thumbnails added`);
  }
} else if (command === "captions") {
  const out = values.out ? resolve(values.out) : fail("--out <dir> is required.");
  const [name] = positionals;
  const file = values.captions ?? fail("--captions file.vtt is required.");
  if (!name) fail("Usage: video-kit captions <name> --out <dir> --captions file.vtt");
  addCaptions(join(out, name), { file: resolve(file), language: values["captions-language"], name: values["captions-name"] });
  console.log(`${name}: captions added`);
} else {
  const bucket = values.bucket ?? fail("--bucket is required.");
  const manifest = values.manifest ? resolve(values.manifest) : undefined;
  const target = {
    bucket,
    prefix: values.prefix,
    remote: values.remote,
    wranglerCwd: values["wrangler-cwd"] ? resolve(values["wrangler-cwd"]) : undefined,
  };
  if (command === "upload") {
    const out = values.out ? resolve(values.out) : fail("--out <dir> is required.");
    if (!positionals.length) fail("Usage: video-kit upload <name>... --out <dir> --bucket <bucket> [--manifest versions.json]");
    for (const name of positionals) await upload(name, { ...target, out, manifest, cacheControl: values["cache-control"] });
  } else {
    const file = manifest ?? fail(`--manifest is required for ${command}.`);
    if (command === "adopt") {
      if (!positionals.length) fail("Usage: video-kit adopt <name>... --manifest versions.json --bucket <bucket>");
      for (const name of positionals) await adopt(name, { ...target, manifest: file, cacheControl: values["cache-control"] });
    } else {
      const minAgeDays = Number(values["min-age-days"]);
      if (!(Number.isFinite(minAgeDays) && minAgeDays >= 0)) fail("--min-age-days takes a number of days, like 1.");
      if (!values["dry-run"] && hasUncommittedChanges(file)) {
        fail(`${file} is not committed (changed, new or gitignored), so the versions it replaces may still be live. Commit and deploy it first.`);
      }
      // No names prunes every video in the manifest.
      const names = positionals.length ? positionals : Object.keys(readManifest(file));
      for (const name of names) await prune(name, { ...target, manifest: file, minAgeDays, dryRun: values["dry-run"] });
    }
  }
}
