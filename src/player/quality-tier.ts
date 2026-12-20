import type { QualityRadioGroupState } from "@videojs/core";

/**
 * The tier ("HD", "4K", "8K") of the rendition playing now, as Video.js shows it beside that option in the quality
 * menu, so the badge and the menu always agree. In Auto it follows the rendition Auto has picked. Undefined below HD
 * or before a rendition is known.
 */
export function activeTier(state: Pick<QualityRadioGroupState, "options" | "value">): string | undefined {
  const renditions = state.options.filter((option) => option.value !== "auto");
  if (state.value !== "auto") return renditions.find((option) => option.value === state.value)?.tier;
  // While adapting, the Auto option carries the active rendition's label ("Auto (1080p)").
  const auto = state.options.find((option) => option.value === "auto");
  const playing = auto?.labelParams?.label;
  return playing === undefined ? undefined : renditions.find((option) => option.label === playing)?.tier;
}
