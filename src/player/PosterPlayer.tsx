/// <reference path="../css.d.ts" />
import "./poster-player.css";

import { Component, lazy, Suspense, useEffect, useRef, useState, type ComponentType, type CSSProperties, type ReactNode } from "react";

import { warmPlaylist, whenLikely } from "../warm";

/** Catches a player chunk that fails to load, so the page stays up and the poster comes back. */
class PlayerBoundary extends Component<{ onError: () => void; children: ReactNode }, { failed: boolean }> {
  override state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  override componentDidCatch() {
    this.props.onError();
  }
  override render() {
    return this.state.failed ? null : this.props.children;
  }
}

export type PosterPlayerProps<P> = {
  /** Props for the player. Null shows the poster only, with nothing to press (a locked video). */
  player: P | null;
  /** Names the video. When it changes, the new video starts from its own poster. Also set as `data-video`. */
  id: string;
  /** Still shown until play. */
  poster?: string;
  /**
   * The master playlist, for a video anybody may fetch: its playlists are then in the cache before play. Leave it out for a
   * protected video.
   */
  playlist?: string;
  /** Shown instead of the poster when there is none or it fails to load. */
  placeholder?: ReactNode;
  /** Accessible name of the play button. */
  playLabel: string;
  /** Intrinsic size, so the frame reserves its space before anything loads. 16:9 without it. */
  width?: number;
  height?: number;
  /** Classes for the frame (radius, background, margins). */
  className?: string;
};

/**
 * Makes a poster that swaps in the app's own player on play. Video.js and hls.js load when the poster has come into view
 * and the page has a moment, or at a pointer, so that play starts at once, and stay out of the server bundle when `load` is null there:
 *
 *   const OwnVideo = createPosterPlayer(import.meta.env.SSR ? null : () => import("./OwnVideoPlayer"));
 *
 * `prepare` is what gets it ready ahead of play, for an app whose `load` does more than fetch, such as reloading an old page.
 */
export function createPosterPlayer<P extends object>(load: (() => Promise<{ default: ComponentType<P> }>) | null, prepare: (() => Promise<unknown>) | null = load) {
  const loader = load ?? (() => new Promise<never>(() => {}));
  let Player = lazy(loader);

  return function PosterPlayer({ player, id, poster, playlist, placeholder, playLabel, width, height, className }: PosterPlayerProps<P>) {
    // Holds the video that was started, so another video starts from its own poster.
    const [started, setStarted] = useState<string | null>(null);
    // Forget it when the id changes, so coming back to that video shows its poster too.
    if (started !== null && started !== id) setStarted(null);
    const [missing, setMissing] = useState<string | null>(null);
    const idle = useRef<HTMLDivElement>(null);
    const waits = player !== null && started !== id;
    useEffect(() => {
      if (!waits || !idle.current) return;
      return whenLikely(idle.current, () => {
        // A failed one is tried again on play.
        prepare?.().catch(() => {});
        if (playlist) void warmPlaylist(playlist);
      });
    }, [waits, playlist]);
    const style: CSSProperties = { aspectRatio: width && height ? `${width} / ${height}` : "16 / 9" };
    const frame = className ? `video-kit-frame ${className}` : "video-kit-frame";

    const still =
      poster && missing !== poster ? (
        <img
          src={poster}
          alt=""
          width={width}
          height={height}
          loading="lazy"
          className="video-kit-still"
          // A server rendered image can fail before React listens, so check once it is attached.
          ref={(element) => {
            if (element?.complete && !element.naturalWidth) setMissing(poster);
          }}
          onError={() => setMissing(poster)}
        />
      ) : (
        <div className="video-kit-still">{placeholder}</div>
      );

    if (player && started === id) {
      return (
        <div data-video={id} data-playing="" className={frame} style={style}>
          <PlayerBoundary
            onError={() => {
              // A rejected lazy() stays rejected, so make a new one for the next press of play.
              Player = lazy(loader);
              setStarted(null);
            }}
          >
            <Suspense fallback={still}>
              <Player key={id} {...player} />
            </Suspense>
          </PlayerBoundary>
        </div>
      );
    }

    if (!player) {
      return (
        <div data-video={id} data-locked="" className={frame} style={style}>
          {still}
        </div>
      );
    }

    return (
      <div ref={idle} data-video={id} className={frame} style={style}>
        {still}
        <button type="button" aria-label={playLabel} onClick={() => setStarted(id)} className="video-kit-play">
          <span className="video-kit-play-icon">
            <svg viewBox="0 0 16 16" aria-hidden>
              <path d="M4 2.5v11l9-5.5z" fill="currentColor" />
            </svg>
          </span>
        </button>
      </div>
    );
  };
}
