/** Gets a video ready before anybody presses play. No Video.js here, so a page can load it with its poster. */

/** Whether the visitor asked their browser to save data. Then nothing is fetched ahead. */
const savesData = () => (navigator as Navigator & { connection?: { saveData?: boolean } }).connection?.saveData === true;

const warmed = new Set<string>();

/** The addresses in a master playlist of its renditions' playlists. */
export function renditionsIn(master: string, address: string): string[] {
  const lines = master.split(/\r?\n/);
  return lines.flatMap((line, i) => (line && !line.startsWith("#") && lines[i - 1]?.startsWith("#EXT-X-STREAM-INF") ? [new URL(line, address).href] : []));
}

/**
 * Puts a video's playlists (a few small files, no picture or sound) in the browser's cache. For playlists that may be
 * cached; one that is not is only fetched twice. Never throws: the player reports what really is wrong.
 */
export async function warmPlaylist(src: string): Promise<void> {
  const address = new URL(src, location.href).href;
  if (warmed.has(address) || savesData()) return;
  warmed.add(address);
  try {
    const master = await fetch(address);
    if (!master.ok) throw new Error(String(master.status));
    await Promise.all(renditionsIn(await master.text(), address).map((rendition) => fetch(rendition).then((response) => response.arrayBuffer())));
  } catch {
    warmed.delete(address);
  }
}

/**
 * Calls `prepare` once: when `element` has come into view and the page has a moment, or at once when a pointer, a finger
 * or the keyboard's focus reaches it. Returns how to stop waiting.
 */
export function whenLikely(element: Element, prepare: () => void): () => void {
  const listeners = new AbortController();
  const stop = () => {
    listeners.abort();
    seen.disconnect();
  };
  const now = () => {
    if (listeners.signal.aborted) return;
    stop();
    prepare();
  };
  const seen = new IntersectionObserver((entries) => {
    if (!entries.some((entry) => entry.isIntersecting) || savesData()) return;
    seen.disconnect();
    // Safari has no requestIdleCallback.
    if ("requestIdleCallback" in window) requestIdleCallback(now, { timeout: 1500 });
    else setTimeout(now, 300);
  });
  for (const event of ["pointerenter", "touchstart", "focusin"]) element.addEventListener(event, now, { signal: listeners.signal, passive: true });
  seen.observe(element);
  return stop;
}
