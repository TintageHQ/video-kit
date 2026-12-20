/** The rendition ladder and master playlist writer, kept pure so they can be tested without ffmpeg. */
export type Rung = { name: string; width: number; height: number; kbps: number };

/** Renditions by their short side, so a portrait or ultrawide source keeps its own aspect ratio. */
export const LADDER = [
  { short: 2160, kbps: 14000 },
  { short: 1440, kbps: 8000 },
  { short: 1080, kbps: 5000 },
  { short: 720, kbps: 2800 },
  { short: 540, kbps: 1400 },
];

const even = (value: number) => value - (value % 2);

/** Never upscales. A source smaller than the lowest rung gets one rendition at its own size. */
export function rungsFor(width: number, height: number): Rung[] {
  const short = Math.min(width, height);
  const long = Math.max(width, height);
  const fit = LADDER.filter((rung) => rung.short <= short).map((rung) => {
    const other = even(Math.round((long * rung.short) / short));
    const landscape = width >= height;
    return { name: `${rung.short}p`, width: landscape ? other : rung.short, height: landscape ? rung.short : other, kbps: rung.kbps };
  });
  if (fit.length) return fit;
  return [{ name: `${even(short)}p`, width: even(width), height: even(height), kbps: 1400 }];
}

/** RFC 6381 codec strings for H.264 High and AAC-LC. */
export function codecs(level: number, audio: boolean): string {
  const video = `avc1.6400${level.toString(16).padStart(2, "0")}`;
  return audio ? `${video},mp4a.40.2` : video;
}

export type Segment = { bytes: number; seconds: number };

/** Peak and average bits per second, measured from the encoded segments. */
export function bandwidth(segments: Segment[]): { peak: number; average: number } {
  if (!segments.length) throw new Error("The playlist lists no segments.");
  const bits = segments.reduce((sum, s) => sum + s.bytes * 8, 0);
  const seconds = segments.reduce((sum, s) => sum + s.seconds, 0);
  const peak = Math.max(...segments.map((s) => (s.bytes * 8) / s.seconds));
  return { peak: Math.ceil(peak), average: Math.ceil(bits / seconds) };
}

export type Variant = {
  name: string;
  width: number;
  height: number;
  peak: number;
  average: number;
  codecs: string;
  frameRate: number;
};

export type Captions = { language: string; name: string };

/**
 * The master playlist. Captions go in as a subtitle group, so they reach the player through the same playlist (and,
 * for protected videos, the same access check) as the video, and Video.js lists them in its captions menu.
 */
export function masterPlaylist(variants: Variant[], captions?: Captions): string {
  if (captions && /["\r\n]/.test(captions.name + captions.language)) {
    throw new Error("Caption name and language can't contain quotes or line breaks.");
  }
  const lines = ["#EXTM3U", "#EXT-X-VERSION:7", "#EXT-X-INDEPENDENT-SEGMENTS"];
  if (captions) {
    lines.push(
      `#EXT-X-MEDIA:TYPE=SUBTITLES,GROUP-ID="subs",NAME="${captions.name}",LANGUAGE="${captions.language}",AUTOSELECT=YES,DEFAULT=NO,URI="captions.m3u8"`,
    );
  }
  for (const v of variants) {
    lines.push(
      `#EXT-X-STREAM-INF:BANDWIDTH=${v.peak},AVERAGE-BANDWIDTH=${v.average},RESOLUTION=${v.width}x${v.height},CODECS="${v.codecs}",FRAME-RATE=${v.frameRate.toFixed(3)}${captions ? ',SUBTITLES="subs"' : ""}`,
      `${v.name}.m3u8`,
    );
  }
  return `${lines.join("\n")}\n`;
}

/** A one-segment subtitle playlist for the whole video's captions.vtt. */
export function captionsPlaylist(seconds: number): string {
  const duration = Math.ceil(seconds);
  return `#EXTM3U\n#EXT-X-VERSION:7\n#EXT-X-TARGETDURATION:${duration}\n#EXT-X-PLAYLIST-TYPE:VOD\n#EXTINF:${seconds.toFixed(3)},\ncaptions.vtt\n#EXT-X-ENDLIST\n`;
}

/** The source's frame rate from ffprobe's "30000/1001", capped at `max` so 60 fps screen recordings halve. */
export function frameRate(rate: string | undefined, max = 30): number {
  const [num = 0, den = 1] = (rate ?? "").split("/").map(Number);
  const fps = den ? num / den : 0;
  return fps > 0 ? Math.min(fps, max) : max;
}
