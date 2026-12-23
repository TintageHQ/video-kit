import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import { videoAssets } from "../src/assets";
import { filesOf } from "../src/encode/files";
import { dueForPrune, setCurrent, versionFolder, withoutOld } from "../src/encode/manifest";
import { versionOf } from "../src/encode/version";

describe("versionOf", () => {
  const folders: string[] = [];
  const folder = (files: Record<string, string>) => {
    const directory = mkdtempSync(join(tmpdir(), "video-kit-test-"));
    folders.push(directory);
    for (const [name, text] of Object.entries(files)) writeFileSync(join(directory, name), text);
    return directory;
  };
  afterEach(() => folders.splice(0).forEach((directory) => rmSync(directory, { recursive: true, force: true })));

  it("is the same for the same files and changes with any content", () => {
    const a = versionOf(folder({ "master.m3u8": "m", "720p.m3u8": "p" }));
    expect(a).toMatch(/^[0-9a-f]{8}$/);
    expect(versionOf(folder({ "720p.m3u8": "p", "master.m3u8": "m" }))).toBe(a);
    expect(versionOf(folder({ "master.m3u8": "m", "720p.m3u8": "q" }))).not.toBe(a);
    expect(versionOf(folder({ "master.m3u8": "m", "721p.m3u8": "p" }))).not.toBe(a);
  });

  it("ignores hidden files like .DS_Store", () => {
    expect(versionOf(folder({ "master.m3u8": "m", ".DS_Store": "x" }))).toBe(versionOf(folder({ "master.m3u8": "m" })));
  });
});

describe("filesOf", () => {
  const bucket: Record<string, string> = {
    "master.m3u8": [
      "#EXTM3U",
      '#EXT-X-MEDIA:TYPE=SUBTITLES,GROUP-ID="subs",NAME="English",LANGUAGE="en",URI="captions_en.m3u8"',
      '#EXT-X-STREAM-INF:BANDWIDTH=1,SUBTITLES="subs"',
      "720p.m3u8",
      "#EXT-X-STREAM-INF:BANDWIDTH=2",
      "1080p.m3u8",
      "#EXT-X-STREAM-INF:BANDWIDTH=3",
      "../elsewhere/evil.m3u8",
    ].join("\n"),
    "720p.m3u8": '#EXTM3U\n#EXT-X-MAP:URI="720p_init.mp4"\n#EXTINF:6,\n720p_000.m4s\n#EXTINF:6,\n720p_001.m4s',
    "1080p.m3u8": '#EXTM3U\n#EXT-X-MAP:URI="1080p_init.mp4"\n#EXTINF:6,\n1080p_000.m4s',
    "captions_en.m3u8": "#EXTM3U\n#EXTINF:60,\ncaptions_en.vtt",
    "thumbnails.vtt": "WEBVTT\n\n00:00.000 --> 00:05.000\nsprite_0.webp#xywh=0,0,160,90\n\n00:05.000 --> 00:10.000\nsprite_0.webp#xywh=160,0,160,90",
  };
  const getText = async (file: string) => bucket[file] ?? null;

  it("walks every playlist and sprite, keeps to the folder and puts the master last", async () => {
    expect(await filesOf(getText)).toEqual([
      "captions_en.m3u8", "captions_en.vtt",
      "720p.m3u8", "720p_init.mp4", "720p_000.m4s", "720p_001.m4s",
      "1080p.m3u8", "1080p_init.mp4", "1080p_000.m4s",
      "poster.jpg", "thumbnails.vtt", "sprite_0.webp",
      "master.m3u8",
    ]);
  });

  it("finds nothing without a master", async () => {
    expect(await filesOf(async () => null)).toEqual([]);
  });
});

describe("manifest", () => {
  it("moves the replaced version to old and never lists the current one as old", () => {
    let manifest = setCurrent({}, "intro", "aaaa", "2026-12-01", { previous: "" });
    expect(manifest).toEqual({ intro: { current: "aaaa", old: [{ version: "", replaced: "2026-12-01" }] } });
    manifest = setCurrent(manifest, "intro", "bbbb", "2026-12-05");
    expect(manifest.intro?.old.map((item) => item.version)).toEqual(["", "aaaa"]);
    expect(setCurrent(manifest, "intro", "bbbb", "2026-12-06")).toBe(manifest);
    manifest = setCurrent(manifest, "intro", "aaaa", "2026-12-06");
    expect(manifest.intro).toEqual({
      current: "aaaa",
      old: [{ version: "", replaced: "2026-12-01" }, { version: "bbbb", replaced: "2026-12-06" }],
    });
  });

  it("counts a full day, not a change of date", () => {
    const entry = { current: "bbbb", old: [{ version: "aaaa", replaced: "2026-12-20T23:59:00.000Z" }] };
    expect(dueForPrune(entry, "2026-12-21T00:05:00.000Z", 1)).toEqual([]);
    expect(dueForPrune(entry, "2026-12-21T23:59:00.000Z", 1)).toHaveLength(1);
  });

  it("records whether the current version has thumbnails", () => {
    const manifest = setCurrent({}, "intro", "aaaa", "2026-12-01", { thumbnails: true });
    expect(manifest.intro?.thumbnails).toBe(true);
    expect(setCurrent(manifest, "intro", "bbbb", "2026-12-02").intro?.thumbnails).toBeUndefined();
  });

  it("prunes only versions replaced long enough ago", () => {
    const entry = { current: "cccc", old: [{ version: "", replaced: "2026-12-01" }, { version: "bbbb", replaced: "2026-12-06" }] };
    expect(dueForPrune(entry, "2026-12-06", 1).map((item) => item.version)).toEqual([""]);
    expect(dueForPrune(entry, "2026-12-07", 1).map((item) => item.version)).toEqual(["", "bbbb"]);
    expect(withoutOld({ intro: entry }, "intro", [""]).intro?.old).toEqual([{ version: "bbbb", replaced: "2026-12-06" }]);
  });

  it("puts the version in the folder, or nothing for the unversioned one", () => {
    expect(versionFolder("video/", "intro", "aaaa")).toBe("video/intro/aaaa/");
    expect(versionFolder("video/", "intro", "")).toBe("video/intro/");
    expect(() => versionFolder("video/", "../other", "aaaa")).toThrow(/lower case/);
    expect(() => versionFolder("video/", "intro", "../../other")).toThrow(/not a version/);
  });
});

describe("videoAssets", () => {
  it("builds the URLs with and without a version", () => {
    expect(videoAssets("https://cdn.example.com/video/", "intro").playlist).toBe("https://cdn.example.com/video/intro/master.m3u8");
    expect(videoAssets("https://cdn.example.com/video", "intro", "aaaa")).toEqual({
      folder: "https://cdn.example.com/video/intro/aaaa",
      playlist: "https://cdn.example.com/video/intro/aaaa/master.m3u8",
      poster: "https://cdn.example.com/video/intro/aaaa/poster.jpg",
      thumbnails: "https://cdn.example.com/video/intro/aaaa/thumbnails.vtt",
    });
  });
});
