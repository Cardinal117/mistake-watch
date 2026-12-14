import { useEffect, useState, type RefObject } from "react";
import {
  PLAYER_VOLUME_EVENT,
  type PlayerVolumeEvent,
} from "@/lib/player/local-controls";
import type { PlaybackMode } from "@/lib/player";
export function useNativeControls(
  mediaRef: RefObject<HTMLMediaElement | null>,
  mode: PlaybackMode,
) {
  const [fullscreenControlsActive, setFullscreenControlsActive] =
    useState(false);
  useEffect(() => {
    function handleVolume(event: Event) {
      const media = mediaRef.current;

      if (!media) {
        return;
      }

      const volume = (event as PlayerVolumeEvent).detail.volume;
      media.volume = volume;
      media.muted = volume <= 0;
    }

    window.addEventListener(PLAYER_VOLUME_EVENT, handleVolume);

    return () => window.removeEventListener(PLAYER_VOLUME_EVENT, handleVolume);
  }, [mediaRef]);

  useEffect(() => {
    function handleFullscreenChange() {
      const media = mediaRef.current;
      const fullscreenElement = document.fullscreenElement;

      setFullscreenControlsActive(
        mode === "watch" &&
          Boolean(
            media &&
            fullscreenElement &&
            !fullscreenElement.hasAttribute("data-watch-fullscreen") &&
            (fullscreenElement === media || fullscreenElement.contains(media)),
          ),
      );
    }

    handleFullscreenChange();
    document.addEventListener("fullscreenchange", handleFullscreenChange);

    return () =>
      document.removeEventListener("fullscreenchange", handleFullscreenChange);
  }, [mediaRef, mode]);

  return fullscreenControlsActive;
}
