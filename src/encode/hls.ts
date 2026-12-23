/** The rendition ladder and master playlist writer, kept pure so they can be tested without ffmpeg. */
export type Rung = {
  name: string;
  width: number;
  height: number;
  kbps: number;
  /** Frames per second, and the same rate as ffmpeg's `fps` filter wants it (an exact fraction). */
  fps: number;
  fpsFilter: string;
};

/** Renditions by their short side, so a portrait or ultrawide source keeps its own aspect ratio. Bitrates are for 30 fps. */
export const LADDER = [
  { short: 2160, kbps: 14000 },
  { short: 1440, kbps: 8000 },
  { short: 1080, kbps: 5000 },
  { short: 720, kbps: 2800 },
  { short: 540, kbps: 1400 },
  { short: 360, kbps: 800 },
];

/**
 * 720p to 1440p keep the source's frame rate up to 60. Smaller rungs stay at 30 or less to save bandwidth, and 2160p too:
 * H.264 at 4K60 is more than many laptops and phones can decode smoothly.
 */
export const HIGH_FRAME_RATE = { from: 720, to: 1440 };
/** A source this much bigger than its highest fitting rung also gets a rendition at its own size, so 480p stays 480p. */
const OWN_SIZE_FROM = 1.25;
/** Extra bitrate for a rung running above 30 fps. */
const HIGH_FRAME_RATE_KBPS = 1.5;

/** The parts of an ffprobe video stream that decide how it looks on screen. */
export type Picture = {
  width: number;
  height: number;
  sample_aspect_ratio?: string;
  side_data_list?: { rotation?: number }[];
};

/**
 * The size a picture is shown at, which is what ffmpeg's filters get. Phones store an upright video lying down with a
 * rotation, and some files have pixels that are not square.
 */
export function displaySize({ width, height, sample_aspect_ratio: pixel = "1:1", side_data_list: sideData = [] }: Picture): { width: number; height: number } {
  const [x = 0, y = 0] = pixel.split(":").map(Number);
  const wide = x > 0 && y > 0 ? Math.round((width * x) / y) : width;
  const rotation = sideData.find((item) => item.rotation !== undefined)?.rotation ?? 0;
  return Math.abs(rotation) % 180 === 90 ? { width: height, height: wide } : { width: wide, height };
}

const even = (value: number) => value - (value % 2);

/**
 * Never upscales. A source between rungs, at least 25% bigger than the highest one it fits, also gets a rendition at its
 * own size, and so does one smaller than the lowest rung. `rate` is ffprobe's frame rate of the source, like "60/1" or
 * "30000/1001".
 */
export function rungsFor(width: number, height: number, rate?: string): Rung[] {
  const short = Math.min(width, height);
  const long = Math.max(width, height);
  const rung = (size: number, kbps: number, w: number, h: number): Rung => {
    const high = size >= HIGH_FRAME_RATE.from && size <= HIGH_FRAME_RATE.to;
    const { fps, filter } = frameRateFor(rate, high ? 60 : 30);
    return { name: `${size}p`, width: w, height: h, kbps: fps > 30.5 ? Math.round(kbps * HIGH_FRAME_RATE_KBPS) : kbps, fps, fpsFilter: filter };
  };
  const fit = LADDER.filter((step) => step.short <= short).map((step) => {
    const other = even(Math.round((long * step.short) / short));
    const landscape = width >= height;
    return rung(step.short, step.kbps, landscape ? other : step.short, landscape ? step.short : other);
  });
  const top = LADDER.find((step) => step.short <= short);
  if (top && short < top.short * OWN_SIZE_FROM) return fit;
  // Own size: bitrate scaled by area from the rung below, never more than the rung above's.
  const below = top ?? { short, kbps: LADDER.at(-1)!.kbps };
  const above = LADDER.findLast((step) => step.short > short);
  const kbps = Math.min(Math.round((below.kbps * (short / below.short) ** 2) / 100) * 100, above?.kbps ?? Infinity);
  return [rung(even(short), kbps, even(width), even(height)), ...fit];
}

/** RFC 6381 codec strings for H.264 High and AAC-LC. */
export function codecs(level: number, audio: boolean): string {
  const video = `avc1.6400${level.toString(16).padStart(2, "0")}`;
  return audio ? `${video},mp4a.40.2` : video;
}

export type Segment = { bytes: number; seconds: number };

/**
 * Average and peak bits per second, measured from the encoded segments. The peak is over runs of segments lasting 0.5
 * to 1.5 times the longest one, as the HLS spec (RFC 8216, 4.3.4.2) defines it, so a last segment of a single frame
 * does not make a video look heavier than it is.
 */
export function bandwidth(segments: Segment[]): { peak: number; average: number } {
  if (!segments.length) throw new Error("The playlist lists no segments.");
  const bits = segments.reduce((sum, s) => sum + s.bytes * 8, 0);
  const seconds = segments.reduce((sum, s) => sum + s.seconds, 0);
  const longest = segments.reduce((max, s) => Math.max(max, s.seconds), 0);
  let peak = 0;
  for (let first = 0; first < segments.length; first++) {
    let runBits = 0;
    let runSeconds = 0;
    for (let last = first; last < segments.length; last++) {
      runBits += segments[last]!.bytes * 8;
      runSeconds += segments[last]!.seconds;
      if (runSeconds > longest * 1.5) break;
      if (runSeconds >= longest * 0.5) peak = Math.max(peak, runBits / runSeconds);
    }
  }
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
  const lines = ["#EXTM3U", "#EXT-X-VERSION:7", "#EXT-X-INDEPENDENT-SEGMENTS"];
  if (captions) lines.push(captionsMedia(captions));
  for (const v of variants) {
    lines.push(
      `#EXT-X-STREAM-INF:BANDWIDTH=${v.peak},AVERAGE-BANDWIDTH=${v.average},RESOLUTION=${v.width}x${v.height},CODECS="${v.codecs}",FRAME-RATE=${v.frameRate.toFixed(3)}${captions ? ',SUBTITLES="subs"' : ""}`,
      `${v.name}.m3u8`,
    );
  }
  return `${lines.join("\n")}\n`;
}

/** The subtitle group line for `captions.m3u8`. */
function captionsMedia(captions: Captions): string {
  if (/["\r\n]/.test(captions.name + captions.language)) throw new Error("Caption name and language can't contain quotes or line breaks.");
  return `#EXT-X-MEDIA:TYPE=SUBTITLES,GROUP-ID="subs",NAME="${captions.name}",LANGUAGE="${captions.language}",AUTOSELECT=YES,DEFAULT=NO,URI="captions.m3u8"`;
}

/** Adds captions to an existing master playlist, replacing any it had. */
export function withCaptions(master: string, captions: Captions): string {
  const lines = master
    .trimEnd()
    .split("\n")
    .filter((line) => !line.startsWith("#EXT-X-MEDIA:TYPE=SUBTITLES"))
    .map((line) => (line.startsWith("#EXT-X-STREAM-INF:") ? `${line.replace(/,SUBTITLES="[^"]*"/, "")},SUBTITLES="subs"` : line));
  const first = lines.findIndex((line) => line.startsWith("#EXT-X-STREAM-INF:"));
  if (first < 0) throw new Error("Not a master playlist: no #EXT-X-STREAM-INF.");
  lines.splice(first, 0, captionsMedia(captions));
  return `${lines.join("\n")}\n`;
}

/** A one-segment subtitle playlist for the whole video's captions.vtt. */
export function captionsPlaylist(seconds: number): string {
  const duration = Math.ceil(seconds);
  return `#EXTM3U\n#EXT-X-VERSION:7\n#EXT-X-TARGETDURATION:${duration}\n#EXT-X-PLAYLIST-TYPE:VOD\n#EXTINF:${seconds.toFixed(3)},\ncaptions.vtt\n#EXT-X-ENDLIST\n`;
}

/**
 * The source's frame rate from ffprobe's "30000/1001", kept when it is at most `max` and otherwise divided by a whole
 * number until it fits, so frames drop evenly: 60 to 30, 50 to 25, 120 to 60. Never raised. An unknown rate gives 30 (or `max` if lower).
 */
export function frameRateFor(rate: string | undefined, max: number): { fps: number; filter: string } {
  const [num = 0, den = 1] = (rate ?? "").split("/").map(Number);
  const fps = num > 0 && den > 0 ? num / den : 0;
  if (!fps) return { fps: Math.min(30, max), filter: String(Math.min(30, max)) };
  const step = Math.max(1, Math.ceil(fps / max - 1e-6));
  return { fps: fps / step, filter: `${num}/${den * step}` };
}

/** `frameRateFor` as a number, 30 at most by default. */
export function frameRate(rate: string | undefined, max = 30): number {
  return frameRateFor(rate, max).fps;
}
