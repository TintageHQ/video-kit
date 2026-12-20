/**
 * The app's record of which version of each video is live and which old ones are waiting to be deleted. The app
 * commits it and builds video URLs from it. `""` is a video's unversioned folder from before versions.
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";

export type OldVersion = { version: string; replaced: string };
export type VideoVersions = { current: string; old: OldVersion[] };
export type Manifest = Record<string, VideoVersions>;

export function readManifest(file: string): Manifest {
  return existsSync(file) ? (JSON.parse(readFileSync(file, "utf8")) as Manifest) : {};
}

export function writeManifest(file: string, manifest: Manifest): void {
  const sorted = Object.fromEntries(Object.entries(manifest).sort(([a], [b]) => a.localeCompare(b)));
  writeFileSync(file, `${JSON.stringify(sorted, null, 2)}\n`);
}

/** Makes `version` current; the one it replaces becomes old as of `today` (YYYY-MM-DD). */
export function setCurrent(manifest: Manifest, name: string, version: string, today: string, previous?: string): Manifest {
  const entry = manifest[name];
  const replaced = entry ? entry.current : previous;
  if (replaced === version) return manifest;
  const old = (entry?.old ?? []).filter((item) => item.version !== version);
  if (replaced !== undefined && !old.some((item) => item.version === replaced)) old.push({ version: replaced, replaced: today });
  return { ...manifest, [name]: { current: version, old } };
}

/** Old versions replaced at least `minAgeDays` ago, so no cached page can still be pointing at them. */
export function dueForPrune(entry: VideoVersions, today: string, minAgeDays: number): OldVersion[] {
  const day = 86_400_000;
  return entry.old.filter((item) => item.version !== entry.current && (Date.parse(today) - Date.parse(item.replaced)) / day >= minAgeDays);
}

export function withoutOld(manifest: Manifest, name: string, versions: string[]): Manifest {
  const entry = manifest[name];
  if (!entry) return manifest;
  return { ...manifest, [name]: { ...entry, old: entry.old.filter((item) => !versions.includes(item.version)) } };
}

/** The key folder of one version: `<prefix><name>/<version>/`, or `<prefix><name>/` for `""`. */
export function versionFolder(prefix: string, name: string, version: string): string {
  return `${prefix}${name}/${version ? `${version}/` : ""}`;
}

export const today = (now = new Date()) => now.toISOString().slice(0, 10);
