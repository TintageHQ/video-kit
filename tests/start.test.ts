import { afterEach, describe, expect, it, vi } from "vitest";

import { firstBandwidth, quickStart } from "../src/player/quick-start";
import { renditionsIn, warmPlaylist } from "../src/warm";

const MASTER = ["#EXTM3U", '#EXT-X-MEDIA:TYPE=SUBTITLES,GROUP-ID="subs",URI="captions.m3u8"', "#EXT-X-STREAM-INF:BANDWIDTH=3755026", "1080p.m3u8", "#EXT-X-STREAM-INF:BANDWIDTH=572848", "360p.m3u8", ""].join("\n");

afterEach(() => vi.unstubAllGlobals());

describe("quick start", () => {
  it("starts light on any connection, and lighter on a slow one", () => {
    expect(firstBandwidth("4g", false)).toBe(2_000_000);
    expect(firstBandwidth(undefined, false)).toBe(2_000_000);
    expect(firstBandwidth(undefined, true)).toBe(1_200_000);
    expect(firstBandwidth("3g", false)).toBeLessThan(firstBandwidth("4g", true));
    expect(firstBandwidth("slow-2g", true)).toBeLessThan(firstBandwidth("2g", true));
  });

  it("never fetches a piece only to time it", () => {
    vi.stubGlobal("navigator", {});
    vi.stubGlobal("screen", { width: 1440, height: 900 });
    expect(quickStart()).toEqual({ startLevel: -1, testBandwidth: false, abrEwmaDefaultEstimate: 2_000_000 });
  });
});

describe("warming", () => {
  const page = (fetched: string[], answer: (url: string) => Response, connection = {}) => {
    vi.stubGlobal("location", { href: "https://a.test/tv" });
    vi.stubGlobal("navigator", { connection });
    vi.stubGlobal("fetch", async (url: string) => (fetched.push(url), answer(url)));
  };

  it("finds the renditions, and not the captions", () => {
    expect(renditionsIn(MASTER, "https://a.test/v/1/master.m3u8")).toEqual(["https://a.test/v/1/1080p.m3u8", "https://a.test/v/1/360p.m3u8"]);
    expect(renditionsIn(MASTER.replaceAll("\n", "\r\n"), "https://a.test/v/1/master.m3u8")).toHaveLength(2);
  });

  it("fetches each playlist once, however often it is asked", async () => {
    const fetched: string[] = [];
    page(fetched, () => new Response(MASTER));
    await Promise.all([warmPlaylist("/v/once/master.m3u8"), warmPlaylist("/v/once/master.m3u8")]);
    expect(fetched).toEqual(["https://a.test/v/once/master.m3u8", "https://a.test/v/once/1080p.m3u8", "https://a.test/v/once/360p.m3u8"]);
  });

  it("does not throw when a playlist is missing, and may try again", async () => {
    const fetched: string[] = [];
    page(fetched, () => new Response("", { status: 404 }));
    await warmPlaylist("/v/gone/master.m3u8");
    await warmPlaylist("/v/gone/master.m3u8");
    expect(fetched).toHaveLength(2);
  });

  it("fetches nothing for somebody who saves data", async () => {
    const fetched: string[] = [];
    page(fetched, () => new Response(MASTER), { saveData: true });
    await warmPlaylist("/v/saver/master.m3u8");
    expect(fetched).toEqual([]);
  });
});
