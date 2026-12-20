/** A plain file name inside the video's own folder. Anything else is left alone, never signed. */
export const VIDEO_FILE = /^[a-zA-Z0-9][a-zA-Z0-9._-]*$/;

type FileUrl = (file: string) => string | Promise<string>;

/**
 * Points a media playlist's segments and `#EXT-X-MAP` init file at `fileUrl` (subtitle playlists too: their segments
 * are VTT files). A master playlist only names other playlists, which must keep coming through the gate, so it passes
 * through unchanged.
 */
export async function rewritePlaylist(text: string, fileUrl: FileUrl): Promise<string> {
  if (text.includes("#EXT-X-STREAM-INF")) return text;
  const rewrite = async (file: string) => (VIDEO_FILE.test(file) ? await fileUrl(file) : file);
  const lines = await Promise.all(
    text.split("\n").map(async (raw) => {
      const line = raw.trim();
      if (line.startsWith("#EXT-X-MAP:")) {
        const file = /URI="([^"]+)"/.exec(line)?.[1];
        if (!file) return line;
        const url = await rewrite(file);
        return line.replace(/URI="[^"]+"/, () => `URI="${url}"`);
      }
      return line && !line.startsWith("#") ? rewrite(line) : line;
    }),
  );
  return lines.join("\n");
}

/** A thumbnails cue: a sprite sheet in the same folder, with an optional `#xywh=` crop. Caption text never matches. */
const SPRITE = /^([a-zA-Z0-9][a-zA-Z0-9._-]*\.(?:webp|jpe?g|png|avif))(#xywh=\d+,\d+,\d+,\d+)?$/;

/** Points a thumbnails VTT's sprite sheets at `fileUrl`, so protected videos never show frames to someone without access. */
export async function rewriteThumbnails(text: string, fileUrl: FileUrl): Promise<string> {
  const urls = new Map<string, Promise<string>>();
  const lines = await Promise.all(
    text.split("\n").map(async (line) => {
      const match = SPRITE.exec(line.trim());
      if (!match) return line;
      const [, file = "", crop = ""] = match;
      if (!urls.has(file)) urls.set(file, Promise.resolve(fileUrl(file)));
      return `${await urls.get(file)}${crop}`;
    }),
  );
  return lines.join("\n");
}
