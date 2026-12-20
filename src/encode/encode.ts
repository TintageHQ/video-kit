/**
 * One video to an HLS folder: fMP4 renditions with aligned keyframes, a master playlist, a poster, hover preview
 * thumbnails and optional captions.
 */
import { execFileSync } from "node:child_process";
import { copyFileSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { bandwidth, captionsPlaylist, codecs, masterPlaylist, rungsFor, withCaptions, type Captions, type Rung, type Variant } from "./hls";
import { makeThumbnails } from "./thumbnails";

type Stream = { codec_type: string; width?: number; height?: number; level?: number; avg_frame_rate?: string; duration?: string };

/** The picture's length: the video stream's own duration, else the container's (audio can run longer than the picture). */
const pictureSeconds = (picture: Stream, container: number) => Number(picture.duration) || container;

function probe(file: string): { streams: Stream[]; seconds: number } {
  const out = execFileSync("ffprobe", ["-v", "error", "-print_format", "json", "-show_streams", "-show_format", file], { encoding: "utf8" });
  const data = JSON.parse(out) as { streams: Stream[]; format: { duration: string } };
  return { streams: data.streams, seconds: Number(data.format.duration) };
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

export function encode(source: string, name: string, { out, posterAt, captions }: EncodeOptions): string {
  if (!/^[a-z0-9-]+$/.test(name)) throw new Error(`Video name "${name}" must be lower case letters, digits and dashes.`);
  const input = probe(source);
  const picture = input.streams.find((s) => s.codec_type === "video");
  if (!picture?.width || !picture.height) throw new Error(`${source} has no video stream.`);
  const audio = input.streams.some((s) => s.codec_type === "audio");

  const directory = join(out, name);
  rmSync(directory, { recursive: true, force: true });
  mkdirSync(directory, { recursive: true });

  const variants = rungsFor(picture.width, picture.height, picture.avg_frame_rate).map((rung) => {
    console.log(`${name}: ${rung.name} at ${Math.round(rung.fps * 100) / 100} fps`);
    return encodeRendition(source, directory, rung, audio);
  });

  if (captions) {
    copyFileSync(captions.file, join(directory, "captions.vtt"));
    writeFileSync(join(directory, "captions.m3u8"), captionsPlaylist(input.seconds));
  }
  writeFileSync(join(directory, "master.m3u8"), masterPlaylist(variants, captions));
  const at = posterAt ?? Math.min(1, input.seconds / 2);
  ffmpeg(["-ss", String(at), "-i", source, "-frames:v", "1", "-vf", "scale=1920:-2", "-q:v", "3", join(directory, "poster.jpg")]);
  makeThumbnails(source, directory, pictureSeconds(picture, input.seconds), picture.width, picture.height);
  return directory;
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
  const picture = input.streams.find((s) => s.codec_type === "video");
  if (!picture?.width || !picture.height) throw new Error(`${source} has no video stream.`);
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
