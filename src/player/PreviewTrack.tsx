import { usePlayer } from "@videojs/react/video";
import { useEffect, useState } from "react";

/** The time slider's hover previews, asked for once the video can play, so their pictures never delay its start. Place it inside the media. */
export function PreviewTrack({ src }: { src: string }) {
  const canPlay = usePlayer((state) => state.canPlay);
  const [asked, setAsked] = useState(false);
  useEffect(() => {
    if (canPlay) setAsked(true);
  }, [canPlay]);
  return asked ? <track kind="metadata" label="thumbnails" src={src} default /> : null;
}
