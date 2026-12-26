# video-kit

Building blocks for self-hosted HLS video with [Video.js 10](https://videojs.org) and React:

- player pieces to drop into your own Video.js skin
- a lazy poster that gets the player ready while it is in view, so play starts at once
- a small server for protected playback on Cloudflare Workers (or any fetch runtime)
- an ffmpeg encoder and uploader

Your app keeps its own skin and player component. This package holds only the parts that would otherwise be copied
from app to app.

It ships TypeScript and plain CSS source, which your app's bundler (Vite, for example) builds.

## Install

```sh
bun add github:tintagehq/video-kit#v0.5.0
```

`@videojs/core` and `@videojs/react` are peer dependencies, pinned to one exact version (10.10.0), because the player
pieces read Video.js internals. Upgrade Video.js and this package together.

For local development against a checkout, use `"video-kit": "file:../video-kit"`. Run `bun install` again after
changing the kit.

Avoid `bun link`: a linked folder brings its own development copies of React and Video.js. That gives two React copies,
which breaks hooks and types.

## `video-kit/player`

These pieces go inside a `VideoPlayer`.

- **`QualityBadge`**: shows "HD", "4K" or "8K" for the rendition playing now, including while Auto adapts. It uses the
  same tier Video.js shows in its quality menu, so the badge and the menu always agree.
  - Put it inside your skin's settings menu trigger, and give the trigger `position: relative`.
  - Colours: `--video-kit-badge-bg` and `--video-kit-badge-fg`.
- **`RememberQuality`**: saves the viewer's choice (Auto or a rendition) in localStorage and picks it again next time.
  Takes a `storageKey`.
- **`orderQualityHighestFirst()`**: lists the quality menu from the highest rendition down. Opt-in, because it patches
  a Video.js class for every player on the page.
- **`useAccessRecovery(refresh)` and `<RecoverOnNetworkError>`**: for protected videos whose signed links expire
  while the page is open. On a network error, `refresh` runs (for example, renewing the access cookie). The source then
  reloads at the same position.
  - Add `attempt` to the source URL (`?reload=1`), and resume at `time`.
  - It gives up after 3 tries in a row that get no further (`maxTries`), so a real outage shows the player's error.

```tsx
import { HlsJsVideo } from "@videojs/react/media/hlsjs-video";
import { VideoPlayer } from "@videojs/react/video";
import { orderQualityHighestFirst, RememberQuality } from "video-kit/player";
import { VideoSkin } from "./videojs/video/skin"; // your own skin

orderQualityHighestFirst();

export default function Player({ src, poster, title }: { src: string; poster: string; title: string }) {
  return (
    <VideoPlayer title={title} poster={poster}>
      <VideoSkin className="size-full">
        <HlsJsVideo source={{ src, preferPlayback: "mse" }} autoPlay playsInline />
      </VideoSkin>
      <RememberQuality />
    </VideoPlayer>
  );
}
```

### Starting fast

Spread `quickStart()` into hls.js's settings: `engine: { hlsJs: { ...quickStart(), capLevelToPlayerSize: false } }`. By
itself hls.js fetches a piece of the lowest rendition only to time it, then waits for a piece of the best one. With this
the first piece is played: 720p on a usual connection (540p on a phone), less on one Chrome says is slow. The next pieces adapt.

## `video-kit/poster`

`createPosterPlayer(load)` returns a component that shows a poster and a play button. Your
player loads once the poster is in view and the page has a moment, or as soon as a pointer reaches it (not for people
who save data, until they press play). Pass `playlist` (the master playlist) for a video anybody may fetch, and its
playlists are in the cache by then too. If the player chunk fails to load, an error boundary brings the poster back. Pass `player={null}` for a locked
video, which shows the poster with nothing to press.

This is its own entry point, so pages load no Video.js code before someone presses play. Pass `null` on the server to
keep the player out of the server bundle:

```tsx
import { createPosterPlayer } from "video-kit/poster";

const PosterPlayer = createPosterPlayer(import.meta.env.SSR ? null : () => import("./Player"));

<PosterPlayer id={src} player={{ src, poster, title }} poster={poster} playLabel={`Play: ${title}`} width={1920} height={1080} />;
```

Its CSS sits in the `components` layer, so utility classes you pass in `className` win.

## `video-kit/warm`

What the poster uses, for pages without React: `whenLikely(element, prepare)` calls `prepare` once when somebody may be
about to press play, and `warmPlaylist(src)` puts a video's playlists in the browser's cache. No Video.js in it.

## `video-kit/server`

Protected HLS from a bucket. Playlists and VTT files go through your access check. Every file they name (segments,
init files, caption files, thumbnail sprites) becomes a short-lived presigned link, so media goes straight from storage
to the viewer.

- **`videoCookieHeader(settings, userId | null, scope)` and `verifyVideoCookie(settings, request, scope)`**: an
  HMAC-signed, HttpOnly cookie that needs no database.
  - It lasts 12 hours by default.
  - Set it on every page that shows a video. If someone loses access, the cookie stops working within its lifetime,
    and links signed just before that work for `linkSeconds` more (6 hours by default). Shorten both to cut access
    sooner.
  - Use a random secret of at least 32 bytes. An empty one throws.
  - Two scopes on one site need two cookie names, or each page replaces the other's cookie.
- **`handleVideoRequest(request, path, { bucket, presign, basePath, canWatch })`**: serves `.m3u8` and `.vtt` behind
  `canWatch`.
  - Sprite sheets are signed only in `thumbnails.vtt`. Caption VTT text is never rewritten.
  - With `presign: null` (local development), files stream from the bucket binding through `<basePath>/_dev/`, with
    Range support.
- **`s3Presigner({ endpoint, bucket, accessKeyId, secretAccessKey, region, linkSeconds })`**: works with any S3 API:
  R2, AWS S3, Backblaze B2 or MinIO.
  - For R2, use `endpoint: r2Endpoint(accountId, jurisdiction?)` and `region: "auto"`.
  - The bucket needs a CORS rule for your site's origin: GET and HEAD, with the Range header allowed.

```ts
import { handleVideoRequest, r2Endpoint, s3Presigner, verifyVideoCookie } from "video-kit/server";

const cookie = { secret: env.VIDEO_SECRET };
const presign = env.S3_KEY_ID
  ? s3Presigner({ endpoint: r2Endpoint(env.R2_ACCOUNT_ID), bucket: "video", accessKeyId: env.S3_KEY_ID, secretAccessKey: env.S3_SECRET })
  : null;

return handleVideoRequest(request, path, {
  bucket: env.VIDEO,
  presign,
  basePath: "/video",
  canWatch: async (folder, request) => folder === "trailer" || (await verifyVideoCookie(cookie, request, "my-product")) !== null,
});
```

## `video-kit/assets`

`videoAssets(base, name, version?)` returns the playlist, poster and thumbnails URLs for an encoded video in a public
folder. Pass the version from your manifest (see below), for example `manifest[name]?.current`.

## CLI

```sh
video-kit encode <source> <name> --out media/hls [--poster-at 3] [--captions file.vtt | --captions-dir captions]
video-kit thumbnails <name>... --out media/hls
video-kit captions <name> --out media/hls --captions file.vtt [--captions-language en] [--captions-name English]
video-kit upload <name>... --out media/hls --bucket <bucket> [--manifest versions.json] [--prefix video/] [--remote] [--cache-control value]
video-kit adopt <name>... --manifest versions.json --bucket <bucket> [--prefix video/] [--remote]
video-kit prune [<name>...] --manifest versions.json --bucket <bucket> [--prefix video/] [--remote] [--min-age-days 1] [--dry-run]
```

Video names are lower case letters, digits and dashes.

`encode` works in a hidden folder and swaps it in when everything is done, so a failed encode keeps the previous one.
It writes an HLS folder like this:

- **Renditions:** 2160, 1440, 1080, 720, 540 and 360 by short side, so portrait and ultrawide sources keep their aspect
  ratio, plus one at the source's own size when it is at least 25% above the highest rung it fits (a 480p source keeps
  480p). Sources are never upscaled. Rotated phone clips and non-square pixels come out as they look on screen.
- **Segments:** fMP4, 6 seconds each, with the same keyframes in every rendition, so switching quality never stutters.
- **Frame rate:** the source's, up to 60 on 720p to 1440p and up to 30 on the others (H.264 at 4K60 is too much for
  many devices), dropping frames evenly (60 to 30, 50 to 25). Renditions above 30 fps get 1.5 times the bitrate cap.
  A 30 fps source stays 30 everywhere.
- **Captions:** added to the master playlist as a subtitle group.
- **Hover previews:** a frame every 2 seconds, 240 px wide, tiled 10 by 10 into `thumbnails_<n>.jpg` sheets, with a
  `thumbnails.vtt` whose cues point at each tile (`#xywh=`). Show them with
  `<PreviewTrack src={thumbnails} />` inside the media element, which asks for them once the video can play and needs
  `crossOrigin="anonymous"` when the files are on another origin.

Keep caption files in your repo and pass `--captions-dir`: `encode` then uses `<dir>/<name>.vtt` when it exists, so a
re-encode never drops captions. With a manifest, `upload` records whether the version has thumbnails
(`"thumbnails": true`), so the app adds the track only when the file is there. wrangler calls are tried 3 times.

`thumbnails` and `captions` add those to a folder that is already encoded, working from its top rendition, so older
videos get them without their original. Upload the folder again afterwards; with a manifest it becomes a new version.

`upload` uses the wrangler you have installed (it never downloads one), on the account your current folder is logged into (or the folder given with `--wrangler-cwd`).
It uploads the master playlist last, so a half-finished upload is never playable.

### Versions

For videos in a public bucket behind a CDN, pass `--manifest`. Each encode then goes into its own folder,
`<prefix><name>/<version>/`, where the version is a hash of the encoded files. Nothing in a version folder ever changes,
so it is cached for a year as `immutable`, and a re-encode can never mix an old playlist with new segments in a cache.
Uploading the same encode again does nothing, unless the bucket does not have it (after a local upload, for example).

The manifest is a JSON file your app commits and builds video URLs from:

```json
{ "intro": { "current": "a1b2c3d4", "old": [{ "version": "9f8e7d6c", "replaced": "2026-01-15T10:30:00.000Z" }] } }
```

1. `upload` puts the new version up and makes it `current`; the one it replaced moves to `old`.
2. Commit the manifest and deploy.
3. Once the deploy is live and a day has passed since the upload, `prune` deletes the old version. `--dry-run` lists
   the files first. The day counts from the upload, not the deploy, so never prune before deploying; `prune` refuses
   while the manifest is not committed (changed, new or gitignored).

`adopt` moves a video uploaded without a manifest into a version folder. The old folder is recorded as version `""`
and is deleted by `prune` like any other old version. Uploading a new encode of such a video records it the same way.
Hidden files such as `.DS_Store` are never hashed or uploaded.

R2 has no listing through wrangler, so `adopt` and `prune` find a version's files by reading its playlists and
thumbnails VTT. Only plain file names inside the folder are touched. When `prune` finds no master playlist it deletes
nothing and keeps the entry, because the likely cause is a missing `--remote`.

Without `--manifest`, `upload` writes to `<prefix><name>/` and overwrites, which suits private buckets served through
`video-kit/server` (its playlists are never cached). Keep `--cache-control` short there.

Needs `ffmpeg` and `ffprobe` on the PATH.

## Testing in your app

`orderQualityHighestFirst` patches Video.js internals. If you use it, add a test in your app that runs it against your
installed `@videojs/core`, so a Video.js upgrade can't silently undo it:

```ts
import { QualityRadioGroupCore } from "@videojs/core";
import { orderQualityHighestFirst } from "video-kit/player";

orderQualityHighestFirst();
const core = new QualityRadioGroupCore();
core.setMedia({ videoRenditionList: [{ id: "a", width: 960, height: 540 }, { id: "b", width: 1920, height: 1080 }] } as never);
expect(core.getState().options.map((option) => option.value)).toEqual(["auto", "b", "a"]);
```

## Development

```sh
bun install
bun run test
bun run typecheck
```
