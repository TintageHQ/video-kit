/** Bits per second to start from, by what the browser calls the connection. The usual one gives 720p for most films. */
const USUAL = 2_000_000;
/** On a phone's screen 540p looks the same for the first seconds and arrives in half the time. */
const PHONE = 1_200_000;
const SLOW: Record<string, number> = { "slow-2g": 100_000, "2g": 200_000, "3g": 800_000 };

/**
 * Only Chrome tells the kind of connection. Its number for the speed (`downlink`) is no use here: it stops at 10 Mbps, where
 * the best rendition still takes a second or two on a phone, and it is far off on a page that has only just opened.
 */
export function firstBandwidth(kind: string | undefined, phone: boolean): number {
  return SLOW[kind ?? ""] ?? (phone ? PHONE : USUAL);
}

/**
 * hls.js settings that show a picture as soon as possible: `engine: { hlsJs: { ...quickStart(), ... } }`.
 *
 * By itself hls.js first fetches a piece of the lowest rendition only to time it, throws it away, and then fetches the
 * first piece of the best rendition that fits, which may be large. With this the first piece is one it plays, of a
 * rendition that arrives soon, and the pieces after it are of the best one the connection allows.
 */
export function quickStart(): { startLevel: number; testBandwidth: boolean; abrEwmaDefaultEstimate: number } {
  const { connection } = navigator as Navigator & { connection?: { effectiveType?: string } };
  return { startLevel: -1, testBandwidth: false, abrEwmaDefaultEstimate: firstBandwidth(connection?.effectiveType, Math.min(screen.width, screen.height) < 600) };
}
