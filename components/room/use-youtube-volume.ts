import { useEffect, type RefObject } from "react";
import type { YoutubePlayer } from "@/lib/youtube/iframe-api";
import {
  isUsableYouTubePlayer,
  applyYouTubePlayerVolume,
} from "@/lib/youtube/player-instance";
import {
  PLAYER_VOLUME_EVENT,
  type PlayerVolumeEvent,
} from "@/lib/player/local-controls";
export function useYouTubeVolume(playerRef: RefObject<YoutubePlayer | null>) {
  useEffect(() => {
    function handleVolume(event: Event) {
      const player = playerRef.current;

      if (!isUsableYouTubePlayer(player)) {
        return;
      }

      applyYouTubePlayerVolume(
        player,
        (event as PlayerVolumeEvent).detail.volume,
      );
    }

    window.addEventListener(PLAYER_VOLUME_EVENT, handleVolume);

    return () => window.removeEventListener(PLAYER_VOLUME_EVENT, handleVolume);
  }, [playerRef]);
}
