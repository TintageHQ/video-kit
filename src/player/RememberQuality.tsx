import { useQualityOptions } from "@videojs/react";
import { useEffect, useRef } from "react";

/**
 * Remembers "auto" or a rendition like "1080p" in localStorage and picks it again on the next video. Place it inside
 * the `VideoPlayer`. The skin's own menu shows "Auto (1080p)" while adapting.
 */
export function RememberQuality({ storageKey = "video-quality" }: { storageKey?: string }) {
  const quality = useQualityOptions();
  const previous = useRef<string | null>(null);
  const available = quality?.state.availability === "available";

  useEffect(() => {
    // A new source empties the list; restore again when it returns.
    if (!quality || !available) {
      previous.current = null;
      return;
    }
    try {
      if (previous.current === null) {
        const saved = localStorage.getItem(storageKey);
        const match = quality.options.find((option) => option.value !== "auto" && option.label === saved);
        // Record what the player reports now. The restored value is saved only once the player switches to it.
        previous.current = quality.value;
        if (match) quality.setValue(match.value);
      } else if (quality.value !== previous.current) {
        previous.current = quality.value;
        const chosen = quality.options.find((option) => option.value === quality.value);
        localStorage.setItem(storageKey, quality.value === "auto" || !chosen ? "auto" : String(chosen.label));
      }
    } catch {
      // Storage can be blocked; the choice then lasts for this visit.
    }
  }, [quality, available, storageKey]);

  return null;
}
