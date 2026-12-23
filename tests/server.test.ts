import { describe, expect, it } from "vitest";

import { masterPlaylist } from "../src/encode/hls";
import { verifyVideoCookie, videoCookieHeader } from "../src/server/cookie";
import { handleVideoRequest, parseRange, type VideoBucket } from "../src/server/handler";
import { rewritePlaylist, rewriteThumbnails } from "../src/server/playlist";
import { r2Endpoint, s3Presigner } from "../src/server/presign";

const media = '#EXTM3U\n#EXT-X-MAP:URI="720p_init.mp4"\n#EXTINF:6.000,\n720p_000.m4s\n#EXT-X-ENDLIST\n';
const thumbnails = "WEBVTT\n\n00:00.000 --> 00:02.000\nsprite-0.webp#xywh=0,0,240,135\n\n00:02.000 --> 00:04.000\nsprite-0.webp#xywh=240,0,240,135\n";
const captions = "WEBVTT\n\n00:00.000 --> 00:02.000\nHello\n";
const files: Record<string, string> = {
  "lesson-01/720p.m3u8": media,
  "lesson-03/720p.m3u8": media,
  "lesson-01/thumbnails.vtt": thumbnails,
  "lesson-01/captions.vtt": "WEBVTT\n\n00:00.000 --> 00:02.000\ndiagram.png\n",
};
const bucket: VideoBucket = {
  get: async (key) => (key in files ? { text: async () => files[key]!, body: new Response(files[key]).body! } : null),
  head: async (key) => (key in files ? { size: files[key]!.length } : null),
};
const settings = { secret: "test-secret-test-secret-test-secret", secure: false };
const scope = "course-1";
const withCookie = (setCookie: string) => new Request("http://localhost/video/x", { headers: { cookie: `other=1; ${setCookie.split(";")[0]}` } });

describe("playlist rewriter", () => {
  it("rewrites segments and the init map", async () => {
    const out = await rewritePlaylist(media, (file) => `https://cdn.test/${file}?sig=$&`);
    expect(out).toContain('#EXT-X-MAP:URI="https://cdn.test/720p_init.mp4?sig=$&"');
    expect(out).toContain("\nhttps://cdn.test/720p_000.m4s?sig=$&\n");
  });

  it("leaves the master untouched and never signs other paths", async () => {
    const master = masterPlaylist([{ name: "720p", width: 1280, height: 720, peak: 3000, average: 2000, codecs: "avc1.64001f", frameRate: 30 }]);
    expect(await rewritePlaylist(master, () => "nope")).toBe(master);
    expect(await rewritePlaylist("#EXTINF:6,\n../other/a.m4s", () => "nope")).toContain("../other/a.m4s");
  });

  it("signs thumbnail sprites, keeps the crop, and leaves caption text alone", async () => {
    let signed = 0;
    const out = await rewriteThumbnails(thumbnails, (file) => `https://cdn.test/${file}?n=${++signed}`);
    expect(out).toContain("https://cdn.test/sprite-0.webp?n=1#xywh=0,0,240,135");
    expect(out).toContain("https://cdn.test/sprite-0.webp?n=1#xywh=240,0,240,135");
    expect(signed).toBe(1);
    expect(await rewriteThumbnails(captions, () => "nope")).toBe(captions);
    expect(await rewriteThumbnails("WEBVTT\n\n00:00.000 --> 00:02.000\n../x.webp\n", () => "nope")).toContain("../x.webp");
  });
});

describe("video cookie", () => {
  it("verifies its own cookie until it expires", async () => {
    const header = await videoCookieHeader(settings, "ann", scope);
    expect(header).toContain("Path=/video");
    expect(header).toContain("HttpOnly; SameSite=Lax");
    expect(header).not.toContain("Secure");
    expect(await verifyVideoCookie(settings, withCookie(header), scope)).toMatchObject({ userId: "ann", scope });
    expect(await verifyVideoCookie(settings, withCookie(header), scope, Date.now() + 13 * 3600_000)).toBeNull();
    expect(await verifyVideoCookie(settings, withCookie(header), "course-2")).toBeNull();
  });

  it("never signs or accepts with an empty secret", async () => {
    await expect(videoCookieHeader({ secret: "" }, "ann", scope)).rejects.toThrow(/secret is empty/);
    await expect(verifyVideoCookie({ secret: "" }, withCookie("video_access=ann|course-1|9|eHh4"), scope)).rejects.toThrow(/secret is empty/);
  });

  it("refuses a changed cookie or another secret, and clears it for no one", async () => {
    const header = await videoCookieHeader(settings, "ann", scope);
    expect(await verifyVideoCookie(settings, withCookie(header.replace("ann", "bob")), scope)).toBeNull();
    expect(await verifyVideoCookie({ ...settings, secret: "another-secret" }, withCookie(header), scope)).toBeNull();
    expect(await videoCookieHeader(settings, null, scope)).toContain("Max-Age=0");
    expect(await videoCookieHeader({ secret: "s", name: "v", path: "/media", seconds: 60 }, "ann", scope)).toMatch(/^v=.*Path=\/media.*Secure; Max-Age=60$/);
  });
});

describe("video route", () => {
  const canWatch = async (folder: string, request: Request) => folder === "lesson-01" || (await verifyVideoCookie(settings, request, scope)) !== null;
  const get = (path: string, request = new Request("http://localhost"), presign: ((key: string) => Promise<string>) | null = null) =>
    handleVideoRequest(request, path, { bucket, presign, basePath: "/video", canWatch });

  it("opens free videos and gates the rest", async () => {
    const response = await get("lesson-01/720p.m3u8");
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(await response.text()).toContain("/video/_dev/lesson-01/720p_000.m4s");
    expect((await get("lesson-03/720p.m3u8")).status).toBe(403);
    expect((await get("_dev/lesson-03/720p_000.m4s")).status).toBe(403);
    const cookie = await videoCookieHeader(settings, "ann", scope);
    expect((await get("lesson-03/720p.m3u8", withCookie(cookie))).status).toBe(200);
  });

  it("serves the thumbnails VTT through the gate and nothing else", async () => {
    expect(await (await get("lesson-01/thumbnails.vtt")).text()).toContain("/video/_dev/lesson-01/sprite-0.webp#xywh=0,0,240,135");
    expect(await (await get("lesson-01/captions.vtt")).text()).toContain("\ndiagram.png\n");
    expect((await get("lesson-01/720p_000.m4s")).status).toBe(404);
    expect((await get("lesson-01/../x.m3u8")).status).toBe(404);
  });

  it("presigns with keys for any S3 host and then closes the dev path", async () => {
    const presign = s3Presigner({ endpoint: r2Endpoint("acct", "eu"), bucket: "course-video", accessKeyId: "id", secretAccessKey: "secret", linkSeconds: 60 });
    const text = await (await get("lesson-01/720p.m3u8", undefined, presign)).text();
    expect(text).toContain("https://acct.eu.r2.cloudflarestorage.com/course-video/lesson-01/720p_000.m4s?X-Amz-Expires=60");
    expect((await get("_dev/lesson-01/720p_000.m4s", undefined, presign)).status).toBe(404);
    const aws = s3Presigner({ endpoint: "https://s3.eu-west-1.amazonaws.com/", bucket: "b", accessKeyId: "id", secretAccessKey: "s", region: "eu-west-1" });
    expect(await aws("a/b.m4s")).toMatch(/^https:\/\/s3\.eu-west-1\.amazonaws\.com\/b\/a\/b\.m4s\?.*X-Amz-Credential=id%2F\d+%2Feu-west-1%2Fs3/);
  });

  it("only reads", async () => {
    const response = await get("lesson-01/720p.m3u8", new Request("http://localhost", { method: "POST" }));
    expect(response.status).toBe(405);
    expect(response.headers.get("allow")).toBe("GET, HEAD");
    expect((await get("lesson-01/720p.m3u8", new Request("http://localhost", { method: "HEAD" }))).status).toBe(200);
  });

  it("streams byte ranges in development", async () => {
    const response = await get("_dev/lesson-01/720p.m3u8", new Request("http://localhost", { headers: { range: "bytes=0-6" } }));
    expect(response.status).toBe(206);
    expect(response.headers.get("content-range")).toBe(`bytes 0-6/${media.length}`);
    expect(parseRange("bytes=0-99", 50)).toEqual({ start: 0, end: 49 });
    expect(parseRange("bytes=-10", 50)).toEqual({ start: 40, end: 49 });
    expect(parseRange("bytes=60-", 50)).toBe("bad");
    expect(parseRange(null, 50)).toBeNull();
  });
});
