import { describe, expect, it } from "vitest";

import { bandwidth, captionsPlaylist, codecs, displaySize, frameRate, frameRateFor, masterPlaylist, rungsFor } from "../src/encode/hls";

const variant = { name: "720p", width: 1280, height: 720, peak: 3000, average: 2000, codecs: codecs(31, true), frameRate: 30 };

describe("rungsFor", () => {
  it("never upscales", () => {
    expect(rungsFor(3104, 1746).map((rung) => rung.name)).toEqual(["1440p", "1080p", "720p", "540p", "360p"]);
    expect(rungsFor(1920, 1080).map((rung) => rung.name)).toEqual(["1080p", "720p", "540p", "360p"]);
    expect(rungsFor(3840, 2160)).toHaveLength(6);
  });

  it("keeps the aspect ratio of a portrait and an ultrawide source", () => {
    expect(rungsFor(1080, 1920).map((rung) => [rung.name, rung.width, rung.height])).toEqual([
      ["1080p", 1080, 1920],
      ["720p", 720, 1280],
      ["540p", 540, 960],
      ["360p", 360, 640],
    ]);
    expect(rungsFor(2000, 821).map((rung) => [rung.name, rung.width, rung.height])).toEqual([
      ["720p", 1754, 720],
      ["540p", 1314, 540],
      ["360p", 876, 360],
    ]);
  });

  it("keeps a small source at its own size", () => {
    expect(rungsFor(426, 240).map((rung) => [rung.name, rung.width, rung.height])).toEqual([["240p", 426, 240]]);
  });

  it("keeps a source between rungs at its own size too", () => {
    expect(rungsFor(854, 480).map((rung) => [rung.name, rung.width, rung.height, rung.kbps])).toEqual([
      ["480p", 854, 480, 1400],
      ["360p", 640, 360, 800],
    ]);
    expect(rungsFor(1600, 900).map((rung) => [rung.name, rung.kbps])).toEqual([
      ["900p", 4400], ["720p", 2800], ["540p", 1400], ["360p", 800],
    ]);
  });

  it("caps 2160p at 30 fps", () => {
    expect(rungsFor(3840, 2160, "60/1").map((rung) => [rung.name, rung.fps])).toEqual([
      ["2160p", 30], ["1440p", 60], ["1080p", 60], ["720p", 60], ["540p", 30], ["360p", 30],
    ]);
  });

  it("keeps 60 fps on 720p and up, with more bitrate, and halves it below", () => {
    const rungs = rungsFor(1920, 1080, "60/1");
    expect(rungs.map((rung) => [rung.name, rung.fps, rung.kbps])).toEqual([
      ["1080p", 60, 7500],
      ["720p", 60, 4200],
      ["540p", 30, 1400],
      ["360p", 30, 800],
    ]);
    expect(rungs[2]?.fpsFilter).toBe("60/2");
  });

  it("never raises a 30 fps source or its bitrate", () => {
    expect(rungsFor(1920, 1080, "30/1").map((rung) => [rung.fps, rung.kbps])).toEqual([[30, 5000], [30, 2800], [30, 1400], [30, 800]]);
  });
});

describe("displaySize", () => {
  it("turns a phone clip upright and squares its pixels", () => {
    expect(displaySize({ width: 1920, height: 1080 })).toEqual({ width: 1920, height: 1080 });
    expect(displaySize({ width: 1920, height: 1080, side_data_list: [{}, { rotation: -90 }] })).toEqual({ width: 1080, height: 1920 });
    expect(displaySize({ width: 1920, height: 1080, side_data_list: [{ rotation: 180 }] })).toEqual({ width: 1920, height: 1080 });
    expect(displaySize({ width: 720, height: 576, sample_aspect_ratio: "64:45" })).toEqual({ width: 1024, height: 576 });
    expect(displaySize({ width: 720, height: 576, sample_aspect_ratio: "0:1" })).toEqual({ width: 720, height: 576 });
  });
});

describe("playlists", () => {
  it("writes every attribute the player needs", () => {
    expect(bandwidth([{ bytes: 600, seconds: 6 }, { bytes: 1200, seconds: 6 }])).toEqual({ peak: 1600, average: 1200 });
    // A last segment of one frame: 600 bytes in 0.04 s is not a peak of 120,000.
    expect(bandwidth([{ bytes: 6000, seconds: 6 }, { bytes: 600, seconds: 0.04 }])).toEqual({ peak: 8742, average: 8742 });
    expect(bandwidth([{ bytes: 600, seconds: 2 }])).toEqual({ peak: 2400, average: 2400 });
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

  it("keeps the source frame rate up to the cap and divides it evenly above", () => {
    expect(frameRate("24000/1001")).toBeCloseTo(23.976, 3);
    expect(frameRate("60/1")).toBe(30);
    expect(frameRate("50/1")).toBe(25);
    expect(frameRate("60000/1001")).toBeCloseTo(29.97, 2);
    expect(frameRateFor("60000/1001", 60)).toEqual({ fps: 60000 / 1001, filter: "60000/1001" });
    expect(frameRateFor("120/1", 60)).toEqual({ fps: 60, filter: "120/2" });
    expect(frameRate("0/0")).toBe(30);
  });
});
