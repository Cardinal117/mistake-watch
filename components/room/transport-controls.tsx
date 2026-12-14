"use client";

import { useCallback, useEffect, useMemo, useState } from "react";

import { expectedPositionAt } from "@/lib/player";
import {
  dispatchPlayerVolume,
  readStoredPlayerVolume,
} from "@/lib/player/local-controls";
import type { RoomSnapshot } from "@/lib/rooms";
import type { LiveRoomState } from "@/lib/spacetime";
import { buildCanonicalState } from "./transport-state";
import { useRoomMediaSession } from "./use-room-media-session";
import { WatchTransportView } from "./watch/watch-transport-view";

type TransportControlsProps = {
  liveRoom: LiveRoomState;
  presentation?: "watch";
  room: RoomSnapshot;
};

const DEFAULT_TRANSPORT_VOLUME = 72;

export function TransportControls({
  liveRoom,
  presentation = "watch",
  room,
}: TransportControlsProps) {
  const [clockMs, setClockMs] = useState(() => Date.now());
  const [volume, setVolume] = useState(DEFAULT_TRANSPORT_VOLUME);
  const session = liveRoom.snapshot.session;
  const awaitingMedia = !session?.sourceUrl;
  const canControl =
    liveRoom.canControlPlayback &&
    (presentation !== "watch" || liveRoom.connectionStatus === "connected");
  const queueAutoplayEnabled = session?.queueAutoplayEnabled ?? true;
  const isClockActive =
    session?.status === "playing" || session?.status === "buffering";

  const currentPosition = useMemo(() => {
    const canonicalState = buildCanonicalState(liveRoom, room.mode);

    return canonicalState ? expectedPositionAt(canonicalState, clockMs) : 0;
  }, [clockMs, liveRoom, room.mode]);

  const currentQueueItem = session?.activeQueueItemId
    ? (liveRoom.snapshot.queue.find(
        (item) => item.queueItemId === session.activeQueueItemId,
      ) ?? null)
    : null;
  const title = session?.sourceTitle ?? room.nowPlaying.title;
  const durationSeconds =
    currentQueueItem?.durationSeconds ?? session?.sourceDurationSeconds ?? 0;
  const nextQueueItem = useMemo(
    () =>
      liveRoom.snapshot.queue
        .filter((item) => item.status === "queued")
        .sort((left, right) => left.position - right.position)[0] ?? null,
    [liveRoom.snapshot.queue],
  );
  const previousQueueItem = useMemo(
    () =>
      liveRoom.snapshot.queue
        .filter((item) => item.status === "played")
        .sort(
          (left, right) =>
            (left.playedSequence ?? 0) - (right.playedSequence ?? 0),
        )
        .at(-1) ?? null,
    [liveRoom.snapshot.queue],
  );

  useEffect(() => {
    if (!isClockActive) {
      return;
    }

    const timer = window.setInterval(() => setClockMs(Date.now()), 250);

    return () => window.clearInterval(timer);
  }, [isClockActive]);

  useEffect(() => {
    const frame = window.requestAnimationFrame(() => {
      setVolume(Math.round(readStoredPlayerVolume() * 100));
    });

    return () => window.cancelAnimationFrame(frame);
  }, []);

  const setPlayback = useCallback(
    (status: "paused" | "playing") => {
      const state = buildCanonicalState(liveRoom, room.mode);
      liveRoom.setPlaybackState({
        positionSeconds: state ? expectedPositionAt(state, Date.now()) : 0,
        status,
      });
    },
    [liveRoom, room.mode],
  );

  const seekRelative = useCallback(
    (deltaSeconds: number) => {
      const canonicalState = buildCanonicalState(liveRoom, room.mode);
      liveRoom.setPlaybackState({
        positionSeconds: Math.max(
          0,
          (canonicalState
            ? expectedPositionAt(canonicalState, Date.now())
            : 0) + deltaSeconds,
        ),
        status: session?.status === "playing" ? "playing" : "paused",
      });
    },
    [room.mode, liveRoom, session?.status],
  );

  const seekTo = useCallback(
    (positionSeconds: number) => {
      liveRoom.setPlaybackState({
        positionSeconds: Math.max(0, positionSeconds),
        status: session?.status === "playing" ? "playing" : "paused",
      });
    },
    [liveRoom, session?.status],
  );

  const playPreviousQueueItem = useCallback(() => {
    if (previousQueueItem) {
      liveRoom.playQueueItemNow(previousQueueItem.queueItemId);
    }
  }, [liveRoom, previousQueueItem]);

  const playNextQueueItem = useCallback(() => {
    if (nextQueueItem) {
      liveRoom.playQueueItemNow(nextQueueItem.queueItemId);
    }
  }, [liveRoom, nextQueueItem]);

  useRoomMediaSession({
    canControlPlayback: canControl,
    currentPositionSeconds: currentPosition,
    currentQueueItem,
    durationSeconds,
    nextQueueItem,
    onNextTrack: playNextQueueItem,
    onPause: () => setPlayback("paused"),
    onPlay: () => setPlayback("playing"),
    onPreviousTrack: playPreviousQueueItem,
    onSeekRelative: seekRelative,
    onSeekTo: seekTo,
    previousQueueItem,
    room,
    session,
  });

  function setLocalVolume(nextVolume: number) {
    const safeVolume = Math.min(100, Math.max(0, nextVolume));
    setVolume(safeVolume);
    window.localStorage.setItem("mw_player_volume", String(safeVolume));
    dispatchPlayerVolume(safeVolume / 100);
  }

  return (
    <WatchTransportView
      title={title}
      awaitingMedia={awaitingMedia}
      canControl={canControl}
      currentPosition={currentPosition}
      durationSeconds={durationSeconds}
      playing={session?.status === "playing"}
      previous={Boolean(previousQueueItem)}
      next={Boolean(nextQueueItem)}
      volume={volume}
      autoplay={queueAutoplayEnabled}
      sourceKey={JSON.stringify([
        session?.sourceUrl,
        session?.playbackOccurrenceId,
        session?.activeQueueItemId,
      ])}
      revision={JSON.stringify([
        session?.serverRevisionMs,
        session?.positionSeconds,
        session?.status,
      ])}
      onPlayback={setPlayback}
      onSeek={(value) => {
        if (canControl) seekTo(value);
      }}
      onRelative={(value) => {
        if (canControl) seekRelative(value);
      }}
      onPrevious={() => {
        if (canControl) playPreviousQueueItem();
      }}
      onNext={() => {
        if (canControl) playNextQueueItem();
      }}
      onVolume={setLocalVolume}
      onAutoplay={() => {
        if (canControl) liveRoom.setQueueAutoplay(!queueAutoplayEnabled);
      }}
    />
  );
}
