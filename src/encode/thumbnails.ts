/**
 * Hover previews for the time slider: frames every few seconds tiled into JPEG sprite sheets, and a `thumbnails.vtt`
 * whose cues point at each tile with `#xywh=`. Video.js reads it from a `<track kind="metadata" label="thumbnails">`.
 */
import { execFileSync } from "node:child_process";
import { readdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export type ThumbnailGrid = {
  /** Seconds between frames. */
  interval: number;
  /** Tile size in pixels. */
  width: number;
  height: number;
  columns: number;
  rows: number;
};

export const THUMBNAILS = { interval: 2, width: 240, columns: 10, rows: 10 };

/** The tile grid for a source of this size: 240 px wide, keeping its aspect ratio. */
export function thumbnailGrid(sourceWidth: number, sourceHeight: number): ThumbnailGrid {
  const height = Math.max(2, Math.round((THUMBNAILS.width * sourceHeight) / sourceWidth / 2) * 2);
  return { ...THUMBNAILS, height };
}

export const sheetName = (index: number) => `thumbnails_${index}.jpg`;

const clock = (seconds: number) => {
  const ms = Math.round(seconds * 1000);
  const pad = (value: number, size = 2) => String(value).padStart(size, "0");
  return `${pad(Math.floor(ms / 3_600_000))}:${pad(Math.floor(ms / 60_000) % 60)}:${pad(Math.floor(ms / 1000) % 60)}.${pad(ms % 1000, 3)}`;
};

/** How many frames the grid takes from a video this long: one at the start of every interval. */
export const frameCount = (seconds: number, grid: ThumbnailGrid) => Math.max(1, Math.ceil(seconds / grid.interval));

/** The thumbnails VTT: one cue per frame, pointing at its tile in its sheet. */
export function thumbnailsVtt(seconds: number, grid: ThumbnailGrid): string {
  const perSheet = grid.columns * grid.rows;
  const cues = Array.from({ length: frameCount(seconds, grid) }, (_, index) => {
    const start = index * grid.interval;
    const end = Math.min(start + grid.interval, seconds);
    const tile = index % perSheet;
    const x = (tile % grid.columns) * grid.width;
    const y = Math.floor(tile / grid.columns) * grid.height;
    return `${clock(start)} --> ${clock(end)}\n${sheetName(Math.floor(index / perSheet))}#xywh=${x},${y},${grid.width},${grid.height}`;
  });
  return `WEBVTT\n\n${cues.join("\n\n")}\n`;
}

/**
 * Writes the sprite sheets and `thumbnails.vtt` into `directory`, replacing any there. `seconds` is the picture's
 * length, not the container's, so no cue points past the last frame. `source` can be the original or an encoded rendition's
 * playlist, so an already uploaded video can get thumbnails without its original.
 */
export function makeThumbnails(source: string, directory: string, seconds: number, sourceWidth: number, sourceHeight: number): void {
  const grid = thumbnailGrid(sourceWidth, sourceHeight);
  // A rerun replaces the old set, so no stale sheet is hashed into the version or uploaded.
  for (const file of readdirSync(directory)) {
    if (file === "thumbnails.vtt" || /^thumbnails_\d+\.jpg$/.test(file)) rmSync(join(directory, file));
  }
  execFileSync("ffmpeg", [
    "-hide_banner", "-loglevel", "error", "-y", "-i", source, "-an",
    // The first frame at or after each interval's start, so tile n is the picture at n * interval seconds and there is
    // exactly one tile per cue in the VTT.
    "-vf", `select='gte(t\\,selected_n*${grid.interval})',scale=${grid.width}:${grid.height},setsar=1,tile=${grid.columns}x${grid.rows}`,
    "-fps_mode", "vfr", "-q:v", "5", "-start_number", "0",
    join(directory, "thumbnails_%d.jpg"),
  ], { stdio: "inherit" });
  writeFileSync(join(directory, "thumbnails.vtt"), thumbnailsVtt(seconds, grid));
}
