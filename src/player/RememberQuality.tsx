import { useQualityOptions } from "@videojs/react";
import { usePlayer } from "@videojs/react/video";
import { useEffect, useRef } from "react";

/**
 * What to do about the quality the player reports. A new list restores the saved choice. So does a fall back to Auto
 * before the video can play: a new source did that, not the viewer, and its renditions can have the same values as the
 * last one's.
 */
export function qualityStep(previous: string | null, value: string, canPlay: boolean): "restore" | "save" | null {
  if (previous === null || (value !== previous && value === "auto" && !canPlay)) return "restore";
  return value === previous ? null : "save";
}

/**
 * Remembers "auto" or a rendition like "1080p" in localStorage and picks it again on the next video. Place it inside
 * the `VideoPlayer`. The skin's own menu shows "Auto (1080p)" while adapting.
 */
export function RememberQuality({ storageKey = "video-quality" }: { storageKey?: string }) {
  const quality = useQualityOptions();
  const canPlay = usePlayer((state) => state.canPlay);
  const previous = useRef<string | null>(null);
  const available = quality?.state.availability === "available";

  useEffect(() => {
    // A new source empties the list; restore again when it returns.
    if (!quality || !available) {
      previous.current = null;
      return;
    }
    const step = qualityStep(previous.current, quality.value, canPlay);
    // Record what the player reports now. A restored value is saved only once the player switches to it.
    previous.current = quality.value;
    try {
      if (step === "restore") {
        const saved = localStorage.getItem(storageKey);
        const match = quality.options.find((option) => option.value !== "auto" && option.label === saved);
        if (match) quality.setValue(match.value);
      } else if (step === "save") {
        const chosen = quality.options.find((option) => option.value === quality.value);
        localStorage.setItem(storageKey, quality.value === "auto" || !chosen ? "auto" : String(chosen.label));
      }
    } catch {
      // Storage can be blocked; the choice then lasts for this visit.
    }
  }, [quality, available, canPlay, storageKey]);

  return null;
}
