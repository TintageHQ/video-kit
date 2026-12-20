/// <reference path="../css.d.ts" />
import "./quality-badge.css";

import { useQualityOptions } from "@videojs/react";

import { activeTier } from "./quality-tier";

/**
 * "HD", "4K" or "8K" for the rendition playing now, for the corner of the settings button. Renders nothing below HD,
 * so nothing shows on small renditions or players without a quality menu. Colours come from `--video-kit-badge-bg`
 * and `--video-kit-badge-fg`; place it with `className`.
 */
export function QualityBadge({ className }: { className?: string }) {
  const quality = useQualityOptions();
  const tier = quality && !quality.hidden ? activeTier(quality.state) : undefined;
  if (!tier) return null;
  return (
    <span aria-hidden className={className ? `video-kit-quality-badge ${className}` : "video-kit-quality-badge"} data-tier={tier}>
      {tier}
    </span>
  );
}
