/** A plain file name inside the video's own folder. Anything else is left alone, never signed or walked. */
export const VIDEO_FILE = /^[a-zA-Z0-9][a-zA-Z0-9._-]*$/;

/** A thumbnails cue: a sprite sheet in the same folder, with an optional `#xywh=` crop. Caption text never matches. */
export const SPRITE = /^([a-zA-Z0-9][a-zA-Z0-9._-]*\.(?:webp|jpe?g|png|avif))(#xywh=\d+,\d+,\d+,\d+)?$/;

/** A video's own name, which is also its folder: lower case letters, digits and dashes, so it never leads anywhere else. */
export const VIDEO_NAME = /^[a-z0-9-]+$/;

export function checkVideoName(name: string): string {
  if (!VIDEO_NAME.test(name)) throw new Error(`Video name "${name}" must be lower case letters, digits and dashes.`);
  return name;
}
