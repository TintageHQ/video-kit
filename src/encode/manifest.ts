/**
 * The app's record of which version of each video is live and which old ones are waiting to be deleted. The app
 * commits it and builds video URLs from it. `""` is a video's unversioned folder from before versions.
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";

import { checkVideoName } from "../files";

export type OldVersion = { version: string; replaced: string };
export type VideoVersions = {
  current: string;
  old: OldVersion[];
  /** The current version has hover preview thumbnails (`thumbnails.vtt`), so the app can add the track. */
  thumbnails?: boolean;
};
export type Manifest = Record<string, VideoVersions>;

export function readManifest(file: string): Manifest {
  return existsSync(file) ? (JSON.parse(readFileSync(file, "utf8")) as Manifest) : {};
}

export function writeManifest(file: string, manifest: Manifest): void {
  const sorted = Object.fromEntries(Object.entries(manifest).sort(([a], [b]) => a.localeCompare(b)));
  writeFileSync(file, `${JSON.stringify(sorted, null, 2)}\n`);
}

/**
 * Makes `version` current; the one it replaces becomes old as of `now` (an ISO time). `previous` is a version the
 * manifest may not know about that is replaced too (the unversioned folder), and `thumbnails` says whether the new version has them.
 */
export function setCurrent(
  manifest: Manifest,
  name: string,
  version: string,
  now: string,
  { previous, thumbnails = false }: { previous?: string; thumbnails?: boolean } = {},
): Manifest {
  const entry = manifest[name];
  if (entry?.current === version) return manifest;
  const old = (entry?.old ?? []).filter((item) => item.version !== version);
  for (const replaced of [previous, entry?.current]) {
    if (replaced !== undefined && replaced !== version && !old.some((item) => item.version === replaced)) old.push({ version: replaced, replaced: now });
  }
  return { ...manifest, [name]: { current: version, old, ...(thumbnails ? { thumbnails: true } : {}) } };
}

/**
 * For a current version that only now reached the live bucket (it was uploaded to a local one first): the versions it
 * replaces were live until now, so their wait before pruning starts again. `previous` is as in `setCurrent`.
 */
export function restartWait(manifest: Manifest, name: string, now: string, previous?: string): Manifest {
  const entry = manifest[name];
  if (!entry) return manifest;
  const versions = new Set([...(previous === undefined || previous === entry.current ? [] : [previous]), ...entry.old.map((item) => item.version)]);
  return { ...manifest, [name]: { ...entry, old: [...versions].map((version) => ({ version, replaced: now })) } };
}

/**
 * Old versions replaced at least `minAgeDays` ago (`now` and `replaced` are ISO times), so no open page can still be
 * playing them. A `replaced` that does not parse is never due.
 */
export function dueForPrune(entry: VideoVersions, now: string, minAgeDays: number): OldVersion[] {
  const day = 86_400_000;
  return entry.old.filter((item) => item.version !== entry.current && (Date.parse(now) - Date.parse(item.replaced)) / day >= minAgeDays);
}

export function withoutOld(manifest: Manifest, name: string, versions: string[]): Manifest {
  const entry = manifest[name];
  if (!entry) return manifest;
  return { ...manifest, [name]: { ...entry, old: entry.old.filter((item) => !versions.includes(item.version)) } };
}

/**
 * The key folder of one version: `<prefix><name>/<version>/`, or `<prefix><name>/` for `""`. Refuses a name or version
 * that is not a plain one, so a mistyped argument or a bad manifest can never write to or delete another folder.
 */
export function versionFolder(prefix: string, name: string, version: string): string {
  if (!/^[a-z0-9]*$/.test(version)) throw new Error(`${name}: "${version}" is not a version.`);
  return `${prefix}${checkVideoName(name)}/${version ? `${version}/` : ""}`;
}

export const now = () => new Date().toISOString();
