/**
 * Serves protected HLS from a bucket. Playlists and VTT files come through here, behind the app's access check, with
 * every file they name turned into a short lived presigned link. Without a presigner (local development) those files
 * stream through `<basePath>/_dev/` instead, from the bucket binding, with Range support.
 */
import { VIDEO_NAME } from "../files";
import { rewritePlaylist, rewriteThumbnails, VIDEO_FILE } from "./playlist";
import type { Presigner } from "./presign";

/** The part of an R2 bucket binding this needs. */
export type VideoBucket = {
  get(key: string, options?: { range?: { offset: number; length: number } }): Promise<{ text(): Promise<string>; body: ReadableStream } | null>;
  head(key: string): Promise<{ size: number } | null>;
};

export type VideoHandlerOptions = {
  bucket: VideoBucket;
  /** Null in local development. */
  presign: Presigner | null;
  /** Where the route is mounted, e.g. `/video`. */
  basePath: string;
  /** Whether this request may watch the video in `folder` (free lessons, a trailer, or a valid cookie). */
  canWatch: (folder: string, request: Request) => boolean | Promise<boolean>;
};

const PRIVATE = { "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" };
const TYPES: Record<string, string> = {
  m3u8: "application/vnd.apple.mpegurl",
  vtt: "text/vtt; charset=utf-8",
  mp4: "video/mp4",
  m4s: "video/iso.segment",
  webp: "image/webp",
  jpg: "image/jpeg",
  aac: "audio/aac",
};
/** `thumbnails.vtt`, or one per variant such as `thumbnails-720p.vtt`. */
const THUMBNAILS = /^thumbnails([._-][a-zA-Z0-9._-]*)?\.vtt$/;
/** What the gate itself serves; everything else goes by presigned link. */
const GATED = new Set(["m3u8", "vtt"]);

const reply = (status: number, message: string) => new Response(message, { status, headers: PRIVATE });

/** `path` is what follows `basePath/`: `<folder>/<file>` or `_dev/<folder>/<file>`. */
export async function handleVideoRequest(request: Request, path: string, options: VideoHandlerOptions): Promise<Response> {
  const { bucket, presign, basePath, canWatch } = options;
  if (request.method !== "GET" && request.method !== "HEAD") {
    return new Response("Method not allowed", { status: 405, headers: { ...PRIVATE, Allow: "GET, HEAD" } });
  }
  const parts = path.split("/");
  const dev = parts[0] === "_dev";
  const [folder = "", file = "", ...rest] = dev ? parts.slice(1) : parts;
  const extension = file.split(".").pop() ?? "";
  const type = TYPES[extension];
  if (rest.length || !VIDEO_NAME.test(folder) || !VIDEO_FILE.test(file) || !type) return reply(404, "Not found");
  if (dev ? presign !== null : !GATED.has(extension)) return reply(404, "Not found");
  if (!(await canWatch(folder, request))) return reply(403, "Forbidden");

  const key = `${folder}/${file}`;
  if (dev) return streamObject(bucket, key, request, type);

  const object = await bucket.get(key);
  if (!object) return reply(404, "Not found");
  const fileUrl = (name: string) => (presign ? presign(`${folder}/${name}`) : `${basePath}/_dev/${folder}/${name}`);
  const text = await object.text();
  // Only a thumbnails track names sprite sheets; caption text passes through untouched.
  const body =
    extension === "m3u8" ? await rewritePlaylist(text, fileUrl) : THUMBNAILS.test(file) ? await rewriteThumbnails(text, fileUrl) : text;
  return new Response(body, { headers: { ...PRIVATE, "Content-Type": type } });
}

/** One byte range, as players ask for. Null when the header should be ignored, "bad" when it cannot be met. */
export function parseRange(header: string | null, size: number): { start: number; end: number } | "bad" | null {
  const match = /^bytes=(\d*)-(\d*)$/.exec(header ?? "");
  if (!match || (!match[1] && !match[2])) return null;
  const start = match[1] ? Number(match[1]) : Math.max(0, size - Number(match[2]));
  const end = match[1] && match[2] ? Math.min(Number(match[2]), size - 1) : size - 1;
  return start >= size || start > end ? "bad" : { start, end };
}

async function streamObject(bucket: VideoBucket, key: string, request: Request, type: string): Promise<Response> {
  const head = await bucket.head(key);
  if (!head) return reply(404, "Not found");
  const headers = new Headers({ ...PRIVATE, "Content-Type": type, "Accept-Ranges": "bytes" });
  const range = parseRange(request.headers.get("range"), head.size);
  if (range === "bad") {
    headers.set("Content-Range", `bytes */${head.size}`);
    return new Response(null, { status: 416, headers });
  }
  const length = range ? range.end - range.start + 1 : head.size;
  headers.set("Content-Length", String(length));
  if (range) headers.set("Content-Range", `bytes ${range.start}-${range.end}/${head.size}`);
  const status = range ? 206 : 200;
  if (request.method === "HEAD") return new Response(null, { status, headers });
  const object = await bucket.get(key, range ? { range: { offset: range.start, length } } : undefined);
  return object ? new Response(object.body, { status, headers }) : reply(404, "Not found");
}
