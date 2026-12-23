/**
 * One video to an HLS folder: fMP4 renditions with aligned keyframes, a master playlist, a poster, hover preview
 * thumbnails and optional captions.
 */
import { execFileSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, readFileSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

import { checkVideoName } from "../files";
import { bandwidth, captionsPlaylist, codecs, displaySize, masterPlaylist, rungsFor, withCaptions, type Captions, type Picture, type Rung, type Variant } from "./hls";
import { makeThumbnails } from "./thumbnails";

type Stream = Partial<Picture> & { codec_type: string; level?: number; avg_frame_rate?: string; duration?: string };

/** The picture's length: the video stream's own duration, else the container's (audio can run longer than the picture). */
const pictureSeconds = (picture: Stream, container: number) => Number(picture.duration) || container;

/** `seconds` is NaN for a file that does not store its length, such as a browser recording. */
function probe(file: string): { streams: Stream[]; seconds: number } {
  const out = execFileSync("ffprobe", ["-v", "error", "-print_format", "json", "-show_streams", "-show_format", file], { encoding: "utf8" });
  const data = JSON.parse(out) as { streams: Stream[]; format: { duration?: string } };
  return { streams: data.streams, seconds: Number(data.format.duration) };
}

/** The video stream with the size it is shown at. */
function pictureOf(streams: Stream[], file: string): Stream & { width: number; height: number } {
  const picture = streams.find((s) => s.codec_type === "video");
  if (!picture?.width || !picture.height) throw new Error(`${file} has no video stream.`);
  return { ...picture, ...displaySize({ ...picture, width: picture.width, height: picture.height }) };
}

const ffmpeg = (args: string[]) => execFileSync("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", ...args], { stdio: "inherit" });

export type EncodeOptions = {
  /** Folder that gets `<name>/`. */
  out: string;
  /** Seconds into the source for the poster; 1 s (or the middle of a short clip) by default. */
  posterAt?: number;
  /** A WebVTT file to add as a subtitle group. */
  captions?: { file: string } & Captions;
};

/**
 * One rendition of `source` into `directory` as `<rung.name>.m3u8` with its init file and 6 second segments, keyframes
 * on every 6 seconds so it lines up with the video's other renditions. Returns its master playlist entry.
 */
export function encodeRendition(source: string, directory: string, rung: Rung, audio: boolean): Variant {
  const playlist = join(directory, `${rung.name}.m3u8`);
  ffmpeg([
    "-i", source, "-map", "0:v:0", "-map", "0:a:0?",
    "-vf", `fps=${rung.fpsFilter},scale=${rung.width}:${rung.height},setsar=1`,
    "-c:v", "libx264", "-profile:v", "high", "-pix_fmt", "yuv420p",
    // Constant quality, capped at the rung's bitrate: screen recordings stay small, busy footage hits the cap.
    "-crf", "23", "-maxrate", `${rung.kbps}k`, "-bufsize", `${rung.kbps * 2}k`,
    // The same keyframes in every rendition, so switching quality never stutters.
    "-force_key_frames", "expr:gte(t,n_forced*6)", "-sc_threshold", "0",
    "-c:a", "aac", "-b:a", "128k", "-ac", "2",
    "-f", "hls", "-hls_time", "6", "-hls_playlist_type", "vod", "-hls_segment_type", "fmp4",
    "-hls_flags", "independent_segments",
    "-hls_fmp4_init_filename", `${rung.name}_init.mp4`,
    "-hls_segment_filename", join(directory, `${rung.name}_%03d.m4s`),
    playlist,
  ]);

  const segments = [...readFileSync(playlist, "utf8").matchAll(/#EXTINF:([\d.]+),[^\n]*\n([^#\n]+)/g)].map(([, seconds, file]) => ({
    seconds: Number(seconds),
    bytes: statSync(join(directory, file!.trim())).size,
  }));
  // ffprobe reads the H.264 level from the init segment plus playlist.
  const level = probe(playlist).streams.find((s) => s.codec_type === "video")?.level;
  if (!level) throw new Error(`${rung.name}: ffprobe reported no H.264 level.`);
  return { name: rung.name, width: rung.width, height: rung.height, ...bandwidth(segments), codecs: codecs(level, audio), frameRate: rung.fps };
}

/** Whether `file` lies in `directory`, by the folders themselves, so links and letter case in the paths don't matter. */
function isInside(file: string, directory: string): boolean {
  if (!existsSync(file) || !existsSync(directory)) return false;
  const target = statSync(directory);
  for (let folder = dirname(realpathSync(file)); ; folder = dirname(folder)) {
    const { dev, ino } = statSync(folder);
    if (dev === target.dev && ino === target.ino) return true;
    if (folder === dirname(folder)) return false;
  }
}

/**
 * Encodes `source` into `<out>/<name>/` and returns that folder. The work happens in a hidden folder beside it, which
 * takes its place only once everything is done, so a failed encode leaves the previous one as it was.
 */
export function encode(source: string, name: string, options: EncodeOptions): string {
  const directory = join(options.out, checkVideoName(name));
  if (isInside(source, directory)) throw new Error(`${source} is inside ${directory}, which this encode replaces. Move it out first.`);
  const unfinished = join(options.out, `.${name}.unfinished`);
  rmSync(unfinished, { recursive: true, force: true });
  mkdirSync(unfinished, { recursive: true });
  try {
    encodeInto(unfinished, source, name, options);
    rmSync(directory, { recursive: true, force: true });
    renameSync(unfinished, directory);
  } finally {
    rmSync(unfinished, { recursive: true, force: true });
  }
  return directory;
}

function encodeInto(directory: string, source: string, name: string, { posterAt, captions }: EncodeOptions): void {
  const input = probe(source);
  const picture = pictureOf(input.streams, source);
  const audio = input.streams.some((s) => s.codec_type === "audio");
  const length = pictureSeconds(picture, input.seconds);
  if (posterAt !== undefined && posterAt >= length) throw new Error(`The poster is set to ${posterAt} s, but the picture in ${source} is ${length} s long.`);

  const variants = rungsFor(picture.width, picture.height, picture.avg_frame_rate).map((rung) => {
    console.log(`${name}: ${rung.name} at ${Math.round(rung.fps * 100) / 100} fps`);
    return encodeRendition(source, directory, rung, audio);
  });
  // The encode knows its length even when the source does not say.
  const seconds = Number.isFinite(input.seconds) ? input.seconds : probe(join(directory, `${variants[0]!.name}.m3u8`)).seconds;

  if (captions) {
    copyFileSync(captions.file, join(directory, "captions.vtt"));
    writeFileSync(join(directory, "captions.m3u8"), captionsPlaylist(seconds));
  }
  writeFileSync(join(directory, "master.m3u8"), masterPlaylist(variants, captions));
  const at = posterAt ?? Math.min(1, pictureSeconds(picture, seconds) / 2);
  // At most 1920 px wide and never bigger than the source.
  const width = Math.min(1920, picture.width);
  const height = Math.max(2, Math.round((width * picture.height) / picture.width / 2) * 2);
  ffmpeg(["-ss", String(at), "-i", source, "-frames:v", "1", "-vf", `scale=${width}:${height},setsar=1`, "-q:v", "3", join(directory, "poster.jpg")]);
  makeThumbnails(source, directory, pictureSeconds(picture, seconds), picture.width, picture.height);
}

/** The top rendition's playlist of an encoded folder, the best picture left when the original is gone. */
function topRendition(directory: string): string {
  const master = readFileSync(join(directory, "master.m3u8"), "utf8");
  const top = /^#EXT-X-STREAM-INF:[^\n]*\n([^#\n]+\.m3u8)$/m.exec(master)?.[1];
  if (!top) throw new Error(`${directory}/master.m3u8 lists no renditions.`);
  return join(directory, top.trim());
}

/** Adds or replaces hover preview thumbnails in an encoded folder, from its top rendition. */
export function addThumbnails(directory: string): void {
  const source = topRendition(directory);
  const input = probe(source);
  const picture = pictureOf(input.streams, source);
  makeThumbnails(source, directory, pictureSeconds(picture, input.seconds), picture.width, picture.height);
}

/** Adds or replaces captions in an encoded folder: copies the VTT, writes its playlist and adds it to the master. */
export function addCaptions(directory: string, captions: { file: string } & Captions): void {
  const masterFile = join(directory, "master.m3u8");
  const master = withCaptions(readFileSync(masterFile, "utf8"), captions);
  copyFileSync(captions.file, join(directory, "captions.vtt"));
  writeFileSync(join(directory, "captions.m3u8"), captionsPlaylist(probe(topRendition(directory)).seconds));
  writeFileSync(masterFile, master);
}
