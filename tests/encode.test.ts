import { describe, expect, it } from "vitest";

import { bandwidth, captionsPlaylist, codecs, frameRate, masterPlaylist, rungsFor } from "../src/encode/hls";

const variant = { name: "720p", width: 1280, height: 720, peak: 3000, average: 2000, codecs: codecs(31, true), frameRate: 30 };

describe("rungsFor", () => {
  it("never upscales", () => {
    expect(rungsFor(3104, 1746).map((rung) => rung.name)).toEqual(["1440p", "1080p", "720p", "540p"]);
    expect(rungsFor(1920, 1080).map((rung) => rung.name)).toEqual(["1080p", "720p", "540p"]);
    expect(rungsFor(3840, 2160)).toHaveLength(5);
  });

  it("keeps the aspect ratio of a portrait and an ultrawide source", () => {
    expect(rungsFor(1080, 1920).map((rung) => [rung.name, rung.width, rung.height])).toEqual([
      ["1080p", 1080, 1920],
      ["720p", 720, 1280],
      ["540p", 540, 960],
    ]);
    expect(rungsFor(2000, 821).map((rung) => [rung.name, rung.width, rung.height])).toEqual([
      ["720p", 1754, 720],
      ["540p", 1314, 540],
    ]);
  });

  it("keeps a small source at its own size", () => {
    expect(rungsFor(640, 360).map((rung) => rung.name)).toEqual(["360p"]);
  });
});

describe("playlists", () => {
  it("writes every attribute the player needs", () => {
    expect(bandwidth([{ bytes: 600, seconds: 6 }, { bytes: 600, seconds: 2 }])).toEqual({ peak: 2400, average: 1200 });
    const plain = masterPlaylist([variant]);
    expect(plain).toContain('RESOLUTION=1280x720,CODECS="avc1.64001f,mp4a.40.2",FRAME-RATE=30.000\n720p.m3u8');
    expect(plain).not.toContain("SUBTITLES");
  });

  it("adds captions as a subtitle group", () => {
    const master = masterPlaylist([variant], { language: "en", name: "English" });
    expect(master).toContain('FRAME-RATE=30.000,SUBTITLES="subs"\n720p.m3u8');
    expect(master).toContain('LANGUAGE="en",AUTOSELECT=YES,DEFAULT=NO,URI="captions.m3u8"');
    expect(() => masterPlaylist([variant], { language: "en", name: 'Say "hi"' })).toThrow(/quotes/);
    expect(captionsPlaylist(14)).toContain("#EXTINF:14.000,\ncaptions.vtt\n#EXT-X-ENDLIST");
  });

  it("keeps the source frame rate up to 30", () => {
    expect(frameRate("24000/1001")).toBeCloseTo(23.976, 3);
    expect(frameRate("60/1")).toBe(30);
    expect(frameRate("0/0")).toBe(30);
  });
});
