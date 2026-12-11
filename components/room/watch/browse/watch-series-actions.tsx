"use client";

import { useMemo, useState } from "react";
import { ListPlus, Play } from "lucide-react";

import { parseUploadedAssetReference } from "@/lib/media/uploaded-playback-reference";
import { createUploadedPlaybackSessionReference } from "@/lib/media/uploaded-room-session-client";
import type { LiveRoomState } from "@/lib/spacetime";
import type { WatchMediaHubItem } from "../contracts";
import { parseDurationSeconds } from "../presentation";
import type { WatchPlayCoordinator } from "./use-watch-media-actions";

export function computeRemainingSeriesEpisodes(
  episodes: WatchMediaHubItem[],
  activeAssetId: string | null | undefined,
  queuedSourceUrls: ReadonlySet<string>,
) {
  let startIndex = 0;

  if (activeAssetId) {
    const playingIndex = episodes.findIndex(
      (item) => parseUploadedAssetReference(item.sourceUrl) === activeAssetId,
    );

    if (playingIndex >= 0) {
      startIndex = playingIndex + 1;
    }
  }

  return episodes
    .slice(startIndex)
    .filter(
      (item) =>
        Boolean(item.sourceUrl && item.sourceType) &&
        !queuedSourceUrls.has(item.sourceUrl ?? ""),
    );
}

export function WatchSeriesActions({
  activeAssetId,
  episodes,
  folderName,
  liveRoom,
  playCoordinator,
  roomId,
}: {
  activeAssetId?: string | null;
  episodes: WatchMediaHubItem[];
  folderName: string;
  liveRoom: LiveRoomState;
  playCoordinator: WatchPlayCoordinator;
  roomId: string;
}) {
  const [busyAction, setBusyAction] = useState<"play" | "queue" | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const connected = liveRoom.connectionStatus === "connected";
  const canPlaySeries =
    connected &&
    liveRoom.canManageAuthority &&
    liveRoom.canControlPlayback &&
    episodes.length > 0;
  const queuedSourceUrls = useMemo(
    () =>
      new Set(
        liveRoom.snapshot.queue
          .filter((item) => item.status === "queued")
          .map((item) => item.sourceUrl),
      ),
    [liveRoom.snapshot.queue],
  );
  const remainingEpisodes = useMemo(
    () =>
      computeRemainingSeriesEpisodes(episodes, activeAssetId, queuedSourceUrls),
    [activeAssetId, episodes, queuedSourceUrls],
  );
  const canQueueRemaining =
    connected && liveRoom.canAddQueue && remainingEpisodes.length > 0;

  async function handlePlaySeries() {
    if (!canPlaySeries || busyAction) {
      return;
    }

    const [first, ...rest] = episodes;
    const firstAssetId = parseUploadedAssetReference(first?.sourceUrl);

    if (!first?.sourceUrl || !first.sourceType) {
      return;
    }

    const generation = playCoordinator.begin();
    setBusyAction("play");
    setStatusMessage(null);

    try {
      const resolvedUrl = firstAssetId
        ? await createUploadedPlaybackSessionReference({
            assetId: firstAssetId,
            roomId,
          })
        : first.sourceUrl;
      const admitted = playCoordinator.admit(generation, {
        sourceTitle: first.title,
        sourceType: first.sourceType,
        sourceUrl: resolvedUrl,
      });

      if (!admitted) {
        return;
      }

      let queuedCount = 0;

      if (liveRoom.canAddQueue) {
        for (const episode of rest) {
          if (!episode.sourceUrl || !episode.sourceType) {
            continue;
          }
          liveRoom.addQueueItem({
            allowDuplicate: true,
            durationSeconds: parseDurationSeconds(episode.duration),
            sourceTitle: episode.title,
            sourceType: episode.sourceType,
            sourceUrl: episode.sourceUrl,
            thumbnailUrl: episode.thumbnailUrl,
          });
          queuedCount += 1;
        }
      }

      setStatusMessage(
        queuedCount > 0
          ? `Playing ${first.title} and queued ${queuedCount} more.`
          : `Playing ${first.title}.`,
      );
    } catch (error) {
      setStatusMessage(
        error instanceof Error
          ? error.message
          : `Could not start ${folderName}.`,
      );
    } finally {
      setBusyAction(null);
    }
  }

  function handleQueueRemaining() {
    if (!canQueueRemaining || busyAction) {
      return;
    }

    setBusyAction("queue");

    try {
      for (const episode of remainingEpisodes) {
        if (!episode.sourceUrl || !episode.sourceType) {
          continue;
        }
        liveRoom.addQueueItem({
          durationSeconds: parseDurationSeconds(episode.duration),
          sourceTitle: episode.title,
          sourceType: episode.sourceType,
          sourceUrl: episode.sourceUrl,
          thumbnailUrl: episode.thumbnailUrl,
        });
      }

      setStatusMessage(
        `Queued ${remainingEpisodes.length} ${remainingEpisodes.length === 1 ? "episode" : "episodes"}.`,
      );
    } finally {
      setBusyAction(null);
    }
  }

  return (
    <div className="watch-series-actions">
      <button
        className="watch-series-action watch-series-action--primary"
        disabled={!canPlaySeries || busyAction !== null}
        onClick={() => void handlePlaySeries()}
        type="button"
      >
        <Play aria-hidden />
        {busyAction === "play" ? "Starting..." : "Play series"}
      </button>
      <button
        className="watch-series-action"
        disabled={!canQueueRemaining || busyAction !== null}
        onClick={handleQueueRemaining}
        type="button"
      >
        <ListPlus aria-hidden />
        Queue remaining ({remainingEpisodes.length})
      </button>
      {statusMessage ? (
        <span className="watch-series-status" role="status">
          {statusMessage}
        </span>
      ) : null}
    </div>
  );
}
