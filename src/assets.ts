/**
 * URLs of one encoded video in a public folder: `videoAssets("https://assets.example.com/video", "intro", "a1b2c3d4")`.
 * Pass the version from the upload manifest; leave it out for a video uploaded without one. The origin and folder are
 * the app's; nothing here assumes a host or bucket.
 */
export function videoAssets(base: string, name: string, version?: string) {
  const folder = `${base.replace(/\/+$/, "")}/${name}${version ? `/${version}` : ""}`;
  return {
    folder,
    playlist: `${folder}/master.m3u8`,
    poster: `${folder}/poster.jpg`,
    thumbnails: `${folder}/thumbnails.vtt`,
  };
}
