/**
 * URLs of one encoded video in a public folder: `videoAssets("https://assets.example.com/video", "intro")`.
 * The origin and folder are the app's; nothing here assumes a host or bucket.
 */
export function videoAssets(base: string, name: string) {
  const folder = `${base.replace(/\/+$/, "")}/${name}`;
  return {
    folder,
    playlist: `${folder}/master.m3u8`,
    poster: `${folder}/poster.jpg`,
    thumbnails: `${folder}/thumbnails.vtt`,
  };
}
