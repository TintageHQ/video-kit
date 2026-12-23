import { usePlayer } from "@videojs/react/video";
import { useCallback, useEffect, useRef, useState } from "react";

const NETWORK_ERROR = 2;

export type Recovery = {
  /** 0 until the first recovery. Add it to the source and track URLs (`?reload=1`) so the player fetches them again. */
  attempt: number;
  /** Where to resume after a reload, in seconds; 0 at the start. */
  time: number;
  /** Pass to `<RecoverOnNetworkError>`. */
  onExpired: (time: number) => void;
};

/** Playing this many seconds past the last reload means that recovery worked. */
const RECOVERED_SECONDS = 10;

export type Tries = { count: number; time: number };

/** Counts another try at `time`, starting again when playback had moved on since the last one. Null when none are left. */
export function nextTry(last: Tries, time: number, maxTries: number): Tries | null {
  const count = Math.abs(time - last.time) > RECOVERED_SECONDS ? 0 : last.count;
  return count < maxTries ? { count: count + 1, time } : null;
}

/**
 * Presigned links in a protected playlist (segments, thumbnail sprites) expire while a page stays open. On a network
 * error, `refresh` gets fresh access (for example a loader revalidation that renews the video cookie), then the source
 * reloads at the saved position. Gives up after `maxTries` in a row without getting further, so a real outage shows
 * the player's error, while a page left open for days recovers each time. `refresh` may be a new function every render.
 */
export function useAccessRecovery(refresh: () => Promise<unknown>, { maxTries = 3 } = {}): Recovery {
  const [resume, setResume] = useState({ attempt: 0, time: 0 });
  const busy = useRef(false);
  const tries = useRef<Tries>({ count: 0, time: 0 });
  // Read through a ref so `onExpired` never changes: a new one would report the same error again.
  const latest = useRef({ refresh, maxTries });
  useEffect(() => {
    latest.current = { refresh, maxTries };
  });

  const onExpired = useCallback(async (time: number) => {
    const next = nextTry(tries.current, time, latest.current.maxTries);
    if (busy.current || !next) return;
    busy.current = true;
    tries.current = next;
    try {
      await latest.current.refresh();
    } catch {
      // Reload anyway: the access the viewer already has may still be good.
    } finally {
      busy.current = false;
    }
    setResume((previous) => ({ attempt: previous.attempt + 1, time }));
  }, []);
  return { ...resume, onExpired };
}

/** Reports network errors with the last good position. Place it inside the `VideoPlayer`. */
export function RecoverOnNetworkError({ onExpired }: { onExpired: (time: number) => void }) {
  const error = usePlayer((state) => state.error);
  const currentTime = usePlayer((state) => state.currentTime);
  const time = useRef(0);

  useEffect(() => {
    if (!error && currentTime > 0) time.current = currentTime;
  }, [error, currentTime]);

  useEffect(() => {
    if (error?.code === NETWORK_ERROR) onExpired(time.current);
  }, [error, onExpired]);

  return null;
}
