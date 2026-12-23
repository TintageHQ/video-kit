/** Real encodes of tiny clips. Skipped where ffmpeg is not installed. */
import { execFileSync, spawnSync } from "node:child_process";
import { copyFileSync, existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import { encode } from "../src/encode/encode";

const ffmpeg = (...args: string[]) => execFileSync("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", ...args]);

describe.skipIf(spawnSync("ffmpeg", ["-version"]).status !== 0)("encode", () => {
  let folder = "";
  let clip = "";
  beforeAll(() => {
    vi.spyOn(console, "log").mockImplementation(() => {});
    folder = mkdtempSync(join(tmpdir(), "video-kit-ffmpeg-"));
    clip = join(folder, "clip.mp4");
    ffmpeg("-f", "lavfi", "-i", "testsrc=s=160x90:r=10:d=3", "-c:v", "libx264", "-pix_fmt", "yuv420p", clip);
  });
  afterAll(() => {
    rmSync(folder, { recursive: true, force: true });
    vi.restoreAllMocks();
  });
  const master = (directory: string) => readFileSync(join(directory, "master.m3u8"), "utf8");

  it("encodes a rotated phone clip upright", () => {
    const phone = join(folder, "phone.mp4");
    ffmpeg("-display_rotation", "90", "-i", clip, "-c", "copy", phone);
    const directory = encode(phone, "phone", { out: join(folder, "out") });
    expect(master(directory)).toContain("RESOLUTION=90x160");
    const poster = execFileSync("ffprobe", ["-v", "error", "-show_entries", "stream=width,height", "-of", "csv=p=0", join(directory, "poster.jpg")], { encoding: "utf8" });
    expect(poster.trim()).toBe("90,160");
  }, 30_000);

  it("encodes a file that does not store its length", () => {
    const recording = join(folder, "recording.webm");
    writeFileSync(recording, ffmpeg("-i", clip, "-c:v", "libvpx", "-f", "webm", "pipe:1"));
    const directory = encode(recording, "recording", { out: join(folder, "out") });
    expect(readFileSync(join(directory, "thumbnails.vtt"), "utf8").match(/-->/g)).toHaveLength(2);
    expect(existsSync(join(directory, "poster.jpg"))).toBe(true);
  }, 30_000);

  it("keeps the previous encode when a new one fails, and leaves nothing behind", () => {
    const out = join(folder, "keep");
    const before = readdirSync(encode(clip, "intro", { out }));
    expect(() => encode(clip, "intro", { out, captions: { file: join(folder, "missing.vtt"), language: "en", name: "English" } })).toThrow();
    expect(readdirSync(join(out, "intro"))).toEqual(before);
    expect(readdirSync(out)).toEqual(["intro"]);
    expect(() => encode(clip, "intro", { out, posterAt: 9 })).toThrow(/3 s long/);
    expect(() => encode(clip, "../intro", { out })).toThrow(/lower case/);
  }, 30_000);

  it("refuses a source inside the folder it replaces, through a link too", () => {
    const out = join(folder, "inside");
    const source = join(encode(clip, "intro", { out }), "source.mp4");
    copyFileSync(clip, source);
    const link = join(folder, "link");
    symlinkSync(out, link);
    for (const path of [source, join(link, "intro", "source.mp4")]) expect(() => encode(path, "intro", { out })).toThrow(/Move it out/);
    expect(existsSync(source)).toBe(true);
  }, 30_000);

  it("takes the poster from the picture when the sound runs longer", () => {
    const short = join(folder, "short.mp4");
    ffmpeg("-f", "lavfi", "-i", "testsrc=s=160x90:r=10:d=0.5", "-f", "lavfi", "-i", "sine=d=8", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", short);
    expect(existsSync(join(encode(short, "short", { out: join(folder, "out") }), "poster.jpg"))).toBe(true);
  }, 30_000);
});
