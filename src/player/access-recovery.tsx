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

/**
 * Presigned links in a protected playlist (segments, thumbnail sprites) expire while a page stays open. On a network
 * error, `refresh` gets fresh access (for example a loader revalidation that renews the video cookie), then the source
 * reloads at the saved position. Gives up after `maxTries`, so a real outage shows the player's error.
 */
export function useAccessRecovery(refresh: () => Promise<unknown>, { maxTries = 3 } = {}): Recovery {
  const [resume, setResume] = useState({ attempt: 0, time: 0 });
  const busy = useRef(false);
  const onExpired = useCallback(
    async (time: number) => {
      if (busy.current) return;
      busy.current = true;
      try {
        await refresh();
        setResume((previous) => (previous.attempt < maxTries ? { attempt: previous.attempt + 1, time } : previous));
      } finally {
        busy.current = false;
      }
    },
    [refresh, maxTries],
  );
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
