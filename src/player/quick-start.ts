/** What a phone connection gives when the browser does not say: enough for 720p of most films. */
const USUAL = 2_000_000;
/** hls.js never counts on more than this before it has measured. */
const MOST = 5_000_000;

/** The connection in bits per second to start from. Only Chrome tells, rounded, and never more than 10 Mbps. */
export function firstBandwidth(megabits: number | undefined): number {
  // At its limit the real number may be far higher, so there the best picture can come first.
  if (megabits === undefined || !(megabits > 0)) return USUAL;
  return megabits >= 10 ? MOST : Math.min(USUAL, megabits * 1_000_000);
}

/**
 * hls.js settings that show a picture as soon as possible: `engine: { hlsJs: { ...quickStart(), ... } }`.
 *
 * By itself hls.js first fetches a piece of the lowest rendition only to time it, throws it away, and then fetches the
 * first piece of the best rendition that fits, which may be large. With this the first piece is one it plays, of a
 * rendition that arrives soon, and the pieces after it are of the best one the connection allows.
 */
export function quickStart(): { startLevel: number; testBandwidth: boolean; abrEwmaDefaultEstimate: number } {
  const { connection } = navigator as Navigator & { connection?: { downlink?: number } };
  return { startLevel: -1, testBandwidth: false, abrEwmaDefaultEstimate: firstBandwidth(connection?.downlink) };
}
