import { describe, expect, it } from "vitest";

import { nextTry, type Tries } from "../src/player/access-recovery";

describe("nextTry", () => {
  it("gives up after three tries that get no further", () => {
    let tries: Tries | null = { count: 0, time: 0 };
    const counts = [1, 1.2, 1.5, 1.6].map((time) => {
      const next: Tries | null = tries && nextTry(tries, time, 3);
      tries = next ?? tries;
      return next?.count ?? null;
    });
    expect(counts).toEqual([1, 2, 3, null]);
  });

  it("starts again once playback has moved on, so a page left open keeps recovering", () => {
    expect(nextTry({ count: 3, time: 60 }, 65, 3)).toBeNull();
    expect(nextTry({ count: 3, time: 60 }, 900, 3)).toEqual({ count: 1, time: 900 });
    expect(nextTry({ count: 3, time: 900 }, 30, 3)).toEqual({ count: 1, time: 30 });
  });
});
