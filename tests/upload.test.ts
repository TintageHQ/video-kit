import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { readManifest, writeManifest } from "../src/encode/manifest";
import { prune, upload } from "../src/encode/upload";

/** Buckets in memory, by "remote" or "local", in place of wrangler. */
const stores = vi.hoisted(() => ({ remote: new Map<string, string>(), local: new Map<string, string>(), removals: Infinity }));
vi.mock("../src/encode/r2", async (original) => {
  const { readFileSync } = await import("node:fs");
  return {
    ...(await original<typeof import("../src/encode/r2")>()),
    r2: ({ remote }: { remote: boolean }) => {
      const store = remote ? stores.remote : stores.local;
      return {
        parallel: 2,
        put: async (key: string, file: string) => void store.set(key, readFileSync(file, "utf8")),
        getText: async (key: string) => store.get(key) ?? null,
        remove: async (key: string) => {
          if (stores.removals-- <= 0) throw new Error("connection lost");
          store.delete(key);
        },
      };
    },
  };
});

let out = "";
let manifest = "";
const encodeFake = (text: string) => {
  mkdirSync(join(out, "intro"), { recursive: true });
  writeFileSync(join(out, "intro", "master.m3u8"), "#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=1\n720p.m3u8\n");
  writeFileSync(join(out, "intro", "720p.m3u8"), "#EXTM3U\n#EXTINF:6,\n720p_000.m4s\n");
  writeFileSync(join(out, "intro", "720p_000.m4s"), text);
};
const target = (remote: boolean) => ({ bucket: "b", prefix: "video/", remote, manifest });

beforeEach(() => {
  out = mkdtempSync(join(tmpdir(), "video-kit-test-"));
  manifest = join(out, "versions.json");
  stores.remote.clear();
  stores.local.clear();
  stores.removals = Infinity;
  vi.spyOn(console, "log").mockImplementation(() => {});
});
afterEach(() => {
  rmSync(out, { recursive: true, force: true });
  vi.restoreAllMocks();
});

describe("upload", () => {
  it("still uploads to the remote bucket after a local upload of the same encode", async () => {
    encodeFake("one");
    await upload("intro", { ...target(false), out });
    const before = readManifest(manifest);
    await upload("intro", { ...target(true), out });
    expect([...stores.remote.keys()].sort()).toEqual([...stores.local.keys()].sort());
    expect(stores.remote.size).toBe(3);
    expect(readManifest(manifest)).toEqual(before);
  });

  it("starts the wait of the version that was live until now, and records the unversioned folder", async () => {
    encodeFake("legacy");
    await upload("intro", { ...target(true), out, manifest: undefined });
    encodeFake("one");
    await upload("intro", { ...target(true), out });
    const first = readManifest(manifest).intro!.current;
    encodeFake("two");
    await upload("intro", { ...target(false), out });
    const local = readManifest(manifest);
    const longAgo = local.intro!.old.filter((item) => item.version).map((item) => ({ ...item, replaced: "2020-01-01T00:00:00.000Z" }));
    writeManifest(manifest, { intro: { ...local.intro!, old: longAgo } });

    await upload("intro", { ...target(true), out });
    const { old } = readManifest(manifest).intro!;
    expect(old.map((item) => item.version).sort()).toEqual(["", first].sort());
    expect(old.every((item) => Date.now() - Date.parse(item.replaced) < 60_000)).toBe(true);
  });
});

describe("prune", () => {
  it("deletes a replaced version, and keeps the entry when the bucket does not have it", async () => {
    encodeFake("one");
    await upload("intro", { ...target(true), out });
    const first = readManifest(manifest).intro!.current;
    encodeFake("two");
    await upload("intro", { ...target(true), out });
    const { current } = readManifest(manifest).intro!;

    // Without --remote: nothing there, so the manifest must not forget the remote files.
    await prune("intro", { ...target(false), minAgeDays: 0 });
    expect(readManifest(manifest).intro?.old.map((item) => item.version)).toEqual([first]);

    await prune("intro", { ...target(true), minAgeDays: 0 });
    expect(readManifest(manifest).intro).toEqual({ current, old: [] });
    expect([...stores.remote.keys()].every((key) => key.startsWith(`video/intro/${current}/`))).toBe(true);
    expect(stores.remote.size).toBe(3);
  });

  it("finishes what an interrupted prune left", async () => {
    encodeFake("one");
    await upload("intro", { ...target(true), out });
    encodeFake("two");
    await upload("intro", { ...target(true), out });
    const { current } = readManifest(manifest).intro!;
    for (const removals of [1, 1, Infinity]) {
      stores.removals = removals;
      await prune("intro", { ...target(true), minAgeDays: 0 }).catch(() => {});
    }
    expect(readManifest(manifest).intro?.old).toEqual([]);
    expect([...stores.remote.keys()].filter((key) => !key.startsWith(`video/intro/${current}/`))).toEqual([]);
  });

  it("refuses a manifest that points outside the video's folder", async () => {
    writeManifest(manifest, { intro: { current: "aaaa", old: [{ version: "../other", replaced: "2020-01-01T00:00:00.000Z" }] } });
    await expect(prune("intro", target(true))).rejects.toThrow(/not a version/);
  });
});
