/**
 * Finds every file of one encoded video by reading its playlists, starting at `master.m3u8`. R2 can be read and written
 * by key without a listing, so this is how adopt and prune know what to copy or delete.
 */
import { SPRITE, VIDEO_FILE } from "../files";

/** Reads a text file of the video by its name in the folder; null when it does not exist. */
export type GetText = (file: string) => Promise<string | null>;

const uris = (text: string) => {
  const found: string[] = [];
  for (const raw of text.split("\n")) {
    const line = raw.trim();
    if (!line) continue;
    if (line.startsWith("#")) {
      const uri = /URI="([^"]+)"/.exec(line)?.[1];
      if (uri && (line.startsWith("#EXT-X-MEDIA:") || line.startsWith("#EXT-X-MAP:"))) found.push(uri);
    } else found.push(line);
  }
  return found.filter((file) => VIDEO_FILE.test(file));
};

/** Whether other files are found through this one: a playlist or the thumbnails track. */
export const namesOthers = (file: string) => file.endsWith(".m3u8") || file === "thumbnails.vtt";

/**
 * The video's files with `master.m3u8` last, so a half finished copy is never playable. `poster.jpg` is listed whether or not it exists. Empty
 * when there is no master.
 */
export async function filesOf(getText: GetText): Promise<string[]> {
  const master = await getText("master.m3u8");
  if (master === null) return [];
  const files = new Set<string>();
  for (const playlist of uris(master)) {
    files.add(playlist);
    const text = await getText(playlist);
    if (text !== null) for (const file of uris(text)) files.add(file);
  }
  files.add("poster.jpg");
  const thumbnails = await getText("thumbnails.vtt");
  if (thumbnails !== null) {
    files.add("thumbnails.vtt");
    for (const line of thumbnails.split("\n")) {
      const sprite = SPRITE.exec(line.trim())?.[1];
      if (sprite) files.add(sprite);
    }
  }
  files.delete("master.m3u8");
  return [...files, "master.m3u8"];
}
