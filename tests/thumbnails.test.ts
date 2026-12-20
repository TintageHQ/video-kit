import { describe, expect, it } from "vitest";

import { withCaptions } from "../src/encode/hls";
import { thumbnailGrid, thumbnailsVtt } from "../src/encode/thumbnails";

describe("thumbnails", () => {
  it("keeps the source's aspect ratio at 240 px wide", () => {
    expect(thumbnailGrid(3840, 2160)).toMatchObject({ width: 240, height: 136 });
    expect(thumbnailGrid(1080, 1920)).toMatchObject({ width: 240, height: 426 });
  });

  it("points each cue at its tile and moves to the next sheet after 100", () => {
    const grid = thumbnailGrid(1920, 1080);
    const vtt = thumbnailsVtt(205, grid);
    expect(vtt.startsWith("WEBVTT\n\n00:00:00.000 --> 00:00:02.000\nthumbnails_0.jpg#xywh=0,0,240,136\n")).toBe(true);
    expect(vtt).toContain("00:00:22.000 --> 00:00:24.000\nthumbnails_0.jpg#xywh=240,136,240,136");
    expect(vtt).toContain("00:03:20.000 --> 00:03:22.000\nthumbnails_1.jpg#xywh=0,0,240,136");
    expect(vtt.trimEnd().endsWith("00:03:24.000 --> 00:03:25.000\nthumbnails_1.jpg#xywh=480,0,240,136")).toBe(true);
  });
});

describe("withCaptions", () => {
  const master = "#EXTM3U\n#EXT-X-VERSION:7\n#EXT-X-STREAM-INF:BANDWIDTH=2\n720p.m3u8\n#EXT-X-STREAM-INF:BANDWIDTH=1\n360p.m3u8\n";

  it("adds the subtitle group before the renditions and links every rendition to it", () => {
    const out = withCaptions(master, { language: "en", name: "English" });
    expect(out).toBe(
      '#EXTM3U\n#EXT-X-VERSION:7\n#EXT-X-MEDIA:TYPE=SUBTITLES,GROUP-ID="subs",NAME="English",LANGUAGE="en",AUTOSELECT=YES,DEFAULT=NO,URI="captions.m3u8"\n' +
        '#EXT-X-STREAM-INF:BANDWIDTH=2,SUBTITLES="subs"\n720p.m3u8\n#EXT-X-STREAM-INF:BANDWIDTH=1,SUBTITLES="subs"\n360p.m3u8\n',
    );
    expect(withCaptions(out, { language: "en", name: "English" })).toBe(out);
  });
});
