"use client";

import { useMemo } from "react";

import { useRoomMediaSession } from "@/components/room/use-room-media-session";
import type { LiveQueueItem, LiveRoomSession } from "@/lib/spacetime";
import type { RoomSnapshot } from "@/lib/rooms";

export function useListenMediaSession({
  canControlPlayback,
  currentPositionSeconds,
  currentQueueItem,
  durationSeconds,
  onNextTrack,
  onPause,
  onPlay,
  onPreviousTrack,
  onSeekTo,
  queue,
  room,
  session,
}: {
  canControlPlayback: boolean;
  currentPositionSeconds: number;
  currentQueueItem: LiveQueueItem | null;
  durationSeconds: number;
  onNextTrack: () => void;
  onPause: () => void;
  onPlay: () => void;
  onPreviousTrack: () => void;
  onSeekTo: (positionSeconds: number) => void;
  queue: LiveQueueItem[];
  room: RoomSnapshot;
  session: LiveRoomSession | null;
}) {
  const nextQueueItem = useMemo(
    () =>
      queue
        .filter((item) => item.status === "queued")
        .sort((left, right) => left.position - right.position)[0] ?? null,
    [queue],
  );
  const previousQueueItem = useMemo(
    () =>
      queue
        .filter((item) => item.status === "played")
        .sort(
          (left, right) =>
            (left.playedSequence ?? left.position) -
            (right.playedSequence ?? right.position),
        )
        .at(-1) ?? null,
    [queue],
  );

  useRoomMediaSession({
    canControlPlayback,
    currentPositionSeconds,
    currentQueueItem,
    durationSeconds,
    nextQueueItem,
    onNextTrack,
    onPause,
    onPlay,
    onPreviousTrack,
    onSeekRelative: (deltaSeconds) =>
      onSeekTo(Math.max(0, currentPositionSeconds + deltaSeconds)),
    onSeekTo: (positionSeconds) => onSeekTo(Math.max(0, positionSeconds)),
    previousQueueItem,
    room,
    session,
  });
}
