import { QualityRadioGroupCore } from "@videojs/core";

/** Auto first, then the renditions from the highest to the lowest. Video.js lists them lowest first. */
export function highestFirst<T extends { value: string; label: unknown }>(options: readonly T[]): T[] {
  const size = (option: T) => (option.value === "auto" ? Infinity : Number.parseInt(String(option.label), 10) || 0);
  return [...options].sort((a, b) => size(b) - size(a));
}

const PATCHED = Symbol.for("video-kit.quality-menu-order");

/**
 * Lists the quality menu highest first. The skin's quality menu takes its order from QualityRadioGroupCore.getState
 * and has no option to change it; reordering the options, not the CSS, keeps arrow key navigation in the order people
 * see. This reaches into an internal class and applies to every player on the page, so it is opt-in. The kit's tests
 * fail if a Video.js update stops it working. Safe to call twice.
 */
export function orderQualityHighestFirst(): void {
  const proto = QualityRadioGroupCore.prototype as unknown as Record<symbol, unknown> & QualityRadioGroupCore;
  if (proto[PATCHED]) return;
  const getState = proto.getState;
  proto.getState = function (this: QualityRadioGroupCore) {
    const state = getState.call(this);
    return { ...state, options: highestFirst(state.options) };
  };
  proto[PATCHED] = true;
}
