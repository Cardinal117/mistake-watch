import { chooseSyncCorrection } from "../player/sync";
import type { CanonicalPlaybackState, SyncCorrection } from "../player/types";
import type { YoutubePlayer } from "./iframe-api";
import type { YouTubeCorrectionGate } from "./correction-gate";

/** All immediate resync paths use the same settling policy as periodic sync. */
export function applyYouTubeCorrection(
  player: YoutubePlayer,
  state: CanonicalPlaybackState,
  gate: YouTubeCorrectionGate,
  now: number,
  forcePlayAttempt = false,
) {
  const playing = player.getPlayerState() === 1;
  const correction = chooseSyncCorrection({
    state,
    clientNowMs: now,
    local: {
      positionSeconds: player.getCurrentTime() || 0,
      playbackRate: player.getPlaybackRate() || 1,
      paused: !playing,
    },
  });
  if (
    !forcePlayAttempt &&
    !gate.allow({
      state,
      correction,
      now,
      buffering: player.getPlayerState() === 3,
    })
  )
    return false;
  if (forcePlayAttempt) gate.applied(state, now);
  if (["seek", "hard-seek", "pause-and-seek"].includes(correction.kind)) {
    player.seekTo(correction.targetPositionSeconds, true);
  }
  if (state.status === "playing" && (forcePlayAttempt || !playing))
    player.playVideo();
  else if (state.status === "paused" || state.status === "ended")
    player.pauseVideo();
  return true;
}

export function executeYouTubeSyncCorrection({
  correction,
  isPlaying,
  onAutoplayBlocked,
  player,
}: {
  correction: SyncCorrection;
  isPlaying: boolean;
  onAutoplayBlocked: () => void;
  player: YoutubePlayer;
}) {
  switch (correction.kind) {
    case "hard-seek":
    case "seek":
      player.seekTo(correction.targetPositionSeconds, true);
      if (correction.shouldPlay && !isPlaying) {
        player.playVideo();
      }
      break;
    case "pause-and-seek":
      player.pauseVideo();
      player.seekTo(correction.targetPositionSeconds, true);
      break;
    case "play":
      player.setPlaybackRate(correction.playbackRate);
      player.playVideo();
      break;
    case "set-playback-rate":
      player.setPlaybackRate(correction.playbackRate);
      break;
    case "user-interaction-required":
      onAutoplayBlocked();
      break;
    case "none":
    case "wait":
      break;
  }
}
