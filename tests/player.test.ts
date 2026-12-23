import { QualityRadioGroupCore } from "@videojs/core";
import { describe, expect, it } from "vitest";

import { highestFirst, orderQualityHighestFirst } from "../src/player/quality-order";
import { qualityStep } from "../src/player/RememberQuality";
import { activeTier } from "../src/player/quality-tier";

type Rendition = { id: string; width: number; height: number; selected: boolean };
const rendition = (id: string, width: number, height: number, selected = false): Rendition => ({ id, width, height, selected });

/** The state Video.js itself builds, so the tests break if it stops working the way the kit expects. */
function stateFor(renditions: Rendition[], active?: Rendition) {
  const core = new QualityRadioGroupCore();
  core.setMedia({ videoRenditionList: renditions, activeVideoRendition: active } as never);
  return core.getState();
}

const ladder = () => [rendition("a", 960, 540), rendition("b", 1280, 720), rendition("c", 1920, 1080), rendition("d", 2560, 1440), rendition("e", 3840, 2160)];

describe("quality order", () => {
  it("puts auto first, then the highest rendition", () => {
    const options = [{ value: "a", label: "540p" }, { value: "b", label: "1080p" }, { value: "auto", label: "Auto" }];
    expect(highestFirst(options).map((option) => option.value)).toEqual(["auto", "b", "a"]);
  });

  it("reorders the menu Video.js builds, once however often it is called", () => {
    orderQualityHighestFirst();
    orderQualityHighestFirst();
    const labels = stateFor([rendition("a", 960, 540), rendition("b", 2560, 1440), rendition("c", 1280, 720)]).options.map((option) =>
      option.value === "auto" ? "auto" : String(option.label),
    );
    expect(labels).toEqual(["auto", "1440p", "720p", "540p"]);
  });
});

describe("qualityStep", () => {
  it("restores for a new list, and when a new source falls back to Auto", () => {
    expect(qualityStep(null, "auto", false)).toBe("restore");
    expect(qualityStep("1", "auto", false)).toBe("restore");
  });

  it("saves what the viewer picks, Auto too, and otherwise does nothing", () => {
    expect(qualityStep("auto", "1", true)).toBe("save");
    expect(qualityStep("auto", "1", false)).toBe("save");
    expect(qualityStep("1", "auto", true)).toBe("save");
    expect(qualityStep("1", "1", false)).toBeNull();
  });
});

describe("activeTier", () => {
  it("shows the tier of a chosen rendition and nothing below 1080p", () => {
    const expected = { a: undefined, b: undefined, c: "HD", d: "HD", e: "4K" } as const;
    for (const [id, tier] of Object.entries(expected)) {
      const renditions = ladder().map((r) => ({ ...r, selected: r.id === id }));
      expect(activeTier(stateFor(renditions, renditions.find((r) => r.selected)))).toBe(tier);
    }
  });

  it("follows the rendition Auto is playing", () => {
    const renditions = ladder();
    expect(activeTier(stateFor(renditions, renditions[4]))).toBe("4K");
    expect(activeTier(stateFor(renditions, renditions[2]))).toBe("HD");
    expect(activeTier(stateFor(renditions, renditions[1]))).toBeUndefined();
    expect(activeTier(stateFor(renditions))).toBeUndefined();
  });
});
