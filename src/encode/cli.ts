#!/usr/bin/env bun
/**
 *   video-kit encode <source> <name> --out <dir> [--poster-at seconds] [--captions file.vtt [--captions-language en] [--captions-name English]]
 *   video-kit upload <name>... --out <dir> --bucket <bucket> [--prefix video/] [--remote] [--cache-control value] [--wrangler-cwd dir]
 */
import { resolve } from "node:path";
import { parseArgs } from "node:util";

import { encode } from "./encode";
import { upload } from "./upload";

const [command, ...rest] = process.argv.slice(2);
const { values, positionals } = parseArgs({
  args: rest,
  allowPositionals: true,
  options: {
    out: { type: "string" },
    "poster-at": { type: "string" },
    captions: { type: "string" },
    "captions-language": { type: "string", default: "en" },
    "captions-name": { type: "string", default: "English" },
    bucket: { type: "string" },
    prefix: { type: "string", default: "" },
    remote: { type: "boolean", default: false },
    "cache-control": { type: "string" },
    "wrangler-cwd": { type: "string" },
  },
});

function fail(message: string): never {
  console.error(message);
  process.exit(1);
}

if (command !== "encode" && command !== "upload") fail("Commands: encode, upload. See the top of src/encode/cli.ts.");
const out = values.out ? resolve(values.out) : fail("--out <dir> is required.");

if (command === "encode") {
  const [source, name] = positionals;
  if (!source || !name) fail("Usage: video-kit encode <source> <name> --out <dir> [--poster-at seconds] [--captions file.vtt]");
  const captions = values.captions
    ? { file: resolve(values.captions), language: values["captions-language"], name: values["captions-name"] }
    : undefined;
  const posterAt = values["poster-at"] === undefined ? undefined : Number(values["poster-at"]);
  if (posterAt !== undefined && !(Number.isFinite(posterAt) && posterAt >= 0)) fail("--poster-at takes seconds, like 3 or 1.5.");
  console.log(encode(resolve(source), name, { out, posterAt, captions }));
} else {
  if (!positionals.length) fail("Usage: video-kit upload <name>... --out <dir> --bucket <bucket> [--prefix video/] [--remote]");
  const bucket = values.bucket ?? fail("--bucket is required.");
  const wranglerCwd = values["wrangler-cwd"] ? resolve(values["wrangler-cwd"]) : undefined;
  for (const name of positionals) {
    await upload(name, { out, bucket, prefix: values.prefix, remote: values.remote, cacheControl: values["cache-control"], wranglerCwd });
  }
}
