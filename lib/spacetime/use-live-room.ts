"use client";
import { removeSharedMemberAction } from "@/lib/rooms/shared-actions";
import type { QueuePlacement } from "@/lib/queue/move-intent";

import { useEffect, useLayoutEffect, useMemo, useState } from "react";

import { renameRoomAction, setRoomModeAction } from "@/lib/rooms/actions";
import type { QueueMode } from "@/lib/queue/model";
import type { RoomParticipant, RoomSnapshot } from "@/lib/rooms";
import { parseUploadedAssetReference } from "@/lib/media/uploaded-playback-reference";
import { createUploadedPlaybackSessionReference } from "@/lib/media/uploaded-room-session-client";
import {
  PreparedYouTubeAutoplay,
  type PreparedSession,
} from "@/lib/youtube/prepared-autoplay";
import { predictNextQueueItem } from "@/lib/player/next-item-preparation";
import type { LiveRoomState } from "./live-room/client-types";
import { hasLiveRoomAdmission } from "./live-room/admission";
import { commitLatestPlayAdmission } from "./live-room/latest-play-request";
import { mapLiveParticipants } from "./live-room/snapshot";
import { useLatestPlayRequest } from "./live-room/use-latest-play-request";
import { useRoomConnection } from "./live-room/use-room-connection";

export type { LiveRoomState } from "./live-room/client-types";

const LIVE_ROOM_MEMBER_MISSING_NOTICE_MS = 30_000;

export function useLiveRoom(room: RoomSnapshot): LiveRoomState {
  const currentMember = room.currentMember;
  const {
    admissionId,
    listenerIdentity,
    connectionReadiness,
    presentationReadiness,
    connectionStatus,
    errorMessage,
    memberMissingNotice,
    reducers,
    retryConnection,
    setErrorMessage,
    setMemberMissingNotice,
    setSnapshot,
    snapshot,
  } = useRoomConnection(room);
  const hasCurrentLiveAuthority = hasLiveRoomAdmission({
    admissionId,
    memberId: currentMember?.id,
    presences: snapshot.participantPresences,
  });
  const canManageAuthority =
    currentMember?.role === "host" && hasCurrentLiveAuthority;
  const currentLiveParticipant = snapshot.participants.find(
    (participant) => participant.memberId === currentMember?.id,
  );
  const currentLivePermission = snapshot.permissions.find(
    (permission) => permission.memberId === currentMember?.id,
  );
  const canControlPlayback =
    hasCurrentLiveAuthority &&
    Boolean(
      currentMember?.role === "host" ||
      (currentLiveParticipant?.status === "online" &&
        currentLivePermission?.canControlPlayback),
    );
  const [youtubeAutoplayPreparation] = useState(
    () => new PreparedYouTubeAutoplay(),
  );
  useLayoutEffect(() => {
    youtubeAutoplayPreparation.observe(
      snapshot.session,
      canControlPlayback,
      connectionStatus === "connected",
    );
  }, [
    youtubeAutoplayPreparation,
    snapshot.session,
    canControlPlayback,
    connectionStatus,
  ]);
  useEffect(
    () => () => youtubeAutoplayPreparation.cancel(),
    [youtubeAutoplayPreparation],
  );
  const canAddQueue =
    hasCurrentLiveAuthority &&
    Boolean(
      currentMember?.role === "host" ||
      (currentLiveParticipant?.status === "online" &&
        currentLivePermission?.canAddQueue),
    );
  const canManageQueue =
    hasCurrentLiveAuthority &&
    Boolean(
      currentMember?.role === "host" ||
      (currentLiveParticipant?.status === "online" &&
        currentLivePermission?.canManageQueue),
    );
  const latestPlayRequest = useLatestPlayRequest({
    actorMemberId: currentMember?.id,
    authorized: connectionStatus === "connected" && canControlPlayback,
    reducers,
    roomId: room.id,
  });

  const currentMemberKick = currentMember
    ? snapshot.kicks.find((kick) => kick.memberId === currentMember.id)
    : null;
  const removalNotice = currentMemberKick
    ? "You were removed from this room by the host."
    : hasCurrentLiveAuthority || !currentMember
      ? null
      : memberMissingNotice;

  useEffect(() => {
    if (!currentMember || connectionStatus !== "connected") {
      return;
    }

    if (hasCurrentLiveAuthority) {
      return;
    }

    const timer = window.setTimeout(() => {
      setMemberMissingNotice(
        "Your live room connection could not be restored. Please reopen the room to reconnect.",
      );
    }, LIVE_ROOM_MEMBER_MISSING_NOTICE_MS);

    return () => window.clearTimeout(timer);
  }, [
    connectionStatus,
    hasCurrentLiveAuthority,
    currentMember,
    setMemberMissingNotice,
  ]);

  const participants = useMemo(
    () => mapLiveParticipants(room, snapshot),
    [room, snapshot],
  );

  function setPermission(
    memberId: string,
    permission: keyof RoomParticipant["permissions"],
    value: boolean,
  ) {
    if (!currentMember || !canManageAuthority || !reducers) {
      return;
    }

    const participant = participants.find((person) => person.id === memberId);

    if (!participant || participant.role === "host") {
      return;
    }

    const nextPermissions = {
      ...participant.permissions,
      [permission]: value,
    };
    const queueAuthority = nextPermissions.queue;

    void reducers.setMemberPermissions({
      actorMemberId: currentMember.id,
      canAddQueue: queueAuthority,
      canControlBrowser: nextPermissions.browser,
      canControlPlayback: nextPermissions.playback,
      canManageQueue: queueAuthority,
      roomId: room.id,
      targetMemberId: memberId,
    });
  }

  function grantControl(memberId: string) {
    if (!currentMember || !canManageAuthority || !reducers) {
      return;
    }

    void reducers.grantRoomControl({
      actorMemberId: currentMember.id,
      roomId: room.id,
      targetMemberId: memberId,
    });
  }

  function revokeControl() {
    if (!currentMember || !canManageAuthority || !reducers) {
      return;
    }

    void reducers.revokeRoomControl({
      actorMemberId: currentMember.id,
      roomId: room.id,
    });
  }

  function kickMember(memberId: string) {
    if (!currentMember || !canManageAuthority || !reducers) {
      return;
    }

    if (room.kind === "shared") {
      void removeSharedMemberAction(room.id, memberId)
        .then((result) => {
          if (result.error) setErrorMessage(result.error);
        })
        .catch(() =>
          setErrorMessage("Membership removal failed. Please retry."),
        );
      return;
    }
    void reducers.kickMember({
      actorMemberId: currentMember.id,
      roomId: room.id,
      targetMemberId: memberId,
    });
  }

  function removeIdleMember(memberId: string) {
    if (!currentMember || !canManageAuthority || !reducers) {
      return;
    }

    void reducers.removeIdleMember({
      actorMemberId: currentMember.id,
      roomId: room.id,
      targetMemberId: memberId,
    });
  }

  function loadMediaSource(input: {
    sourceTitle: string;
    sourceType: "direct" | "hls" | "youtube";
    sourceUrl: string;
    thumbnailUrl?: string;
  }) {
    latestPlayRequest.invalidate();
    if (!currentMember || !canManageAuthority || !reducers) {
      return;
    }

    void reducers.loadMediaSource({
      actorMemberId: currentMember.id,
      roomId: room.id,
      ...input,
    });
  }

  function setPlaybackState(input: {
    playbackRate?: number;
    positionSeconds: number;
    status: "buffering" | "ended" | "error" | "paused" | "playing";
  }) {
    if (!currentMember || !canControlPlayback || !reducers) {
      return;
    }

    const session = snapshot.session;
    if (
      session?.sourceType === "youtube" &&
      session.sourceUrl &&
      session.status === "paused" &&
      input.status === "playing" &&
      Math.abs(input.positionSeconds - session.positionSeconds) < 0.01
    ) {
      youtubeAutoplayPreparation.armCurrent(
        preparedYouTubeIntent(
          session.activeQueueItemId ?? "",
          session.sourceUrl,
          false,
        ),
      );
      return;
    }
    youtubeAutoplayPreparation.cancel();
    const replayCompletedMedia =
      (session?.sourceType === "direct" ||
        session?.sourceType === "hls" ||
        session?.sourceType === "youtube") &&
      session.status === "ended" &&
      input.status === "playing" &&
      session.positionSeconds > 0 &&
      input.positionSeconds >= session.positionSeconds;

    void reducers.setPlaybackState({
      actorMemberId: currentMember.id,
      playbackRate: input.playbackRate ?? 1,
      positionSeconds: replayCompletedMedia ? 0 : input.positionSeconds,
      roomId: room.id,
      status: input.status,
    });
  }

  function updateMediaTitle(sourceTitle: string, durationSeconds?: number) {
    if (!currentMember || !canControlPlayback || !reducers) {
      return;
    }

    void reducers.updateMediaTitle({
      actorMemberId: currentMember.id,
      durationSeconds,
      roomId: room.id,
      sourceTitle,
    });
  }

  function addQueueItem(input: {
    clientActionId?: string;
    artist?: string;
    channelName?: string;
    durationSeconds?: number;
    isPinned?: boolean;
    isPlayNext?: boolean;
    isUnavailable?: boolean;
    allowDuplicate?: boolean;
    playlistId?: string;
    playlistTitle?: string;
    sourceTitle: string;
    sourceType: "direct" | "hls" | "youtube";
    sourceUrl: string;
    thumbnailUrl?: string;
  }) {
    if (!currentMember || !canAddQueue || !reducers) {
      const request = Promise.reject(
        new Error("Queue permission or connection is unavailable."),
      );
      void request.catch(() =>
        setErrorMessage("Queue permission or connection is unavailable."),
      );
      return request;
    }

    const request = reducers.addQueueItem({
      actorMemberId: currentMember.id,
      artist: input.artist ?? "",
      channelName: input.channelName,
      durationSeconds: input.durationSeconds,
      allowDuplicate: input.allowDuplicate ?? false,
      clientActionId: input.clientActionId ?? crypto.randomUUID(),
      isPinned: input.isPinned ?? false,
      isPlayNext: input.isPlayNext ?? false,
      isUnavailable: input.isUnavailable ?? false,
      playlistId: input.playlistId,
      playlistTitle: input.playlistTitle,
      roomId: room.id,
      sourceTitle: input.sourceTitle,
      sourceType: input.sourceType,
      sourceUrl: input.sourceUrl,
      thumbnailUrl: input.thumbnailUrl,
    });
    void request.catch(() =>
      setErrorMessage("Could not add this track. Please try again."),
    );
    return request;
  }

  function playQueueItem(queueItemId: string) {
    if (!currentMember || !canManageQueue || !reducers) {
      return;
    }

    void reducers.playQueueItem({
      actorMemberId: currentMember.id,
      clientActionId: crypto.randomUUID(),
      queueItemId,
      roomId: room.id,
    });
  }

  async function playQueueItemNow(
    queueItemId: string,
    options?: { isCurrent?(): boolean },
  ) {
    const expectedActorMemberId = currentMember?.id;
    const expectedRoomId = room.id;
    const request = latestPlayRequest.begin(options?.isCurrent);
    if (!expectedActorMemberId || !request.isCurrent()) {
      return;
    }

    const clientActionId = crypto.randomUUID();
    const uploadedQueueItem = snapshot.queue.find(
      (item) => item.queueItemId === queueItemId,
    );
    const uploadedAssetId = parseUploadedAssetReference(
      uploadedQueueItem?.sourceUrl,
    );

    if (uploadedQueueItem && uploadedAssetId) {
      try {
        await commitLatestPlayAdmission(
          request,
          createUploadedPlaybackSessionReference({
            assetId: uploadedAssetId,
            roomId: expectedRoomId,
          }),
          async (resolvedSourceUrl) => {
            const current = latestPlayRequest.getCurrent();
            if (!request.isCurrent() || !current.reducers) return;
            await current.reducers.playUploadedQueueItem({
              actorMemberId: expectedActorMemberId,
              clientActionId,
              queueItemId: uploadedQueueItem.queueItemId,
              resolvedSourceUrl,
              roomId: expectedRoomId,
            });
          },
        );
      } catch (error) {
        if (request.isCurrent())
          setErrorMessage(
            error instanceof Error && error.message.trim()
              ? error.message
              : "Uploaded media session could not start.",
          );
      }

      return;
    }

    const currentReducers = latestPlayRequest.getCurrent().reducers;
    if (!currentReducers || !request.isCurrent()) return;
    const prepareYouTube = uploadedQueueItem?.sourceType === "youtube";
    if (prepareYouTube && uploadedQueueItem.sourceUrl) {
      youtubeAutoplayPreparation.arm(
        preparedYouTubeIntent(queueItemId, uploadedQueueItem.sourceUrl, false),
      );
    } else youtubeAutoplayPreparation.cancel();
    try {
      await currentReducers.playQueueItem({
        actorMemberId: expectedActorMemberId,
        clientActionId,
        queueItemId,
        roomId: expectedRoomId,
      });

      if (prepareYouTube || !request.isCurrent()) return;

      const followOnReducers = latestPlayRequest.getCurrent().reducers;
      if (!followOnReducers) return;
      await followOnReducers.setPlaybackState({
        actorMemberId: expectedActorMemberId,
        playbackRate: 1,
        positionSeconds: 0,
        roomId: expectedRoomId,
        status: "playing",
      });
    } catch {
      if (request.isCurrent()) {
        youtubeAutoplayPreparation.cancel();
        setErrorMessage("This track could not start. Please try again.");
      }
    }
  }

  function preparedYouTubeIntent(
    queueItemId: string,
    sourceUrl: string,
    requireAutoplay: boolean,
  ) {
    return {
      queueItemId,
      sourceUrl,
      requireAutoplay,
      commit: (positionSeconds: number, expected: PreparedSession) => {
        if (!reducers || !currentMember) return;
        void reducers
          .startPreparedYoutube({
            actorMemberId: currentMember.id,
            positionSeconds,
            roomId: room.id,
            expectedSourceUrl: expected.sourceUrl ?? "",
            expectedActiveQueueItemId: expected.activeQueueItemId ?? "",
            expectedPlaybackOccurrenceId:
              expected.playbackOccurrenceId ?? undefined,
            expectedServerUpdatedMs:
              expected.serverRevisionMs ?? expected.serverUpdatedMs,
          })
          .catch(() => {
            youtubeAutoplayPreparation.cancel();
            setErrorMessage(
              "YouTube could not start. Press play to try again.",
            );
          });
      },
      fail: setErrorMessage,
    };
  }

  async function advanceToNextQueueItem(input?: { autoplay?: boolean }) {
    const session = snapshot.session;

    if (
      !currentMember ||
      !canControlPlayback ||
      !reducers ||
      !session ||
      (input?.autoplay !== false && !session.queueAutoplayEnabled)
    ) {
      return;
    }

    const nextQueueItem = predictNextQueueItem(snapshot);
    const nextUploadedAssetId = parseUploadedAssetReference(
      nextQueueItem?.sourceUrl,
    );
    if (nextQueueItem && nextUploadedAssetId) {
      try {
        const resolvedSourceUrl = await createUploadedPlaybackSessionReference({
          assetId: nextUploadedAssetId,
          roomId: room.id,
        });

        await reducers.advanceUploadedQueueItem({
          actorMemberId: currentMember.id,
          autoplay: input?.autoplay ?? false,
          expectedActiveQueueItemId: session.activeQueueItemId ?? undefined,
          expectedNextQueueItemId: nextQueueItem.queueItemId,
          expectedPlaybackOccurrenceId:
            session.playbackOccurrenceId ?? undefined,
          expectedSourceUrl: session.sourceUrl ?? undefined,
          resolvedSourceUrl,
          roomId: room.id,
        });
      } catch (error) {
        setErrorMessage(
          error instanceof Error && error.message.trim()
            ? error.message
            : "Uploaded media session could not start.",
        );
      }

      return;
    }

    const prepareYouTube =
      input?.autoplay === true && nextQueueItem?.sourceType === "youtube";
    if (prepareYouTube && nextQueueItem?.sourceUrl) {
      youtubeAutoplayPreparation.arm(
        preparedYouTubeIntent(
          nextQueueItem.queueItemId,
          nextQueueItem.sourceUrl,
          true,
        ),
      );
    }
    try {
      if (prepareYouTube && nextQueueItem) {
        await reducers.prepareYoutubeAutoplay({
          actorMemberId: currentMember.id,
          roomId: room.id,
          expectedNextQueueItemId: nextQueueItem.queueItemId,
          expectedServerUpdatedMs:
            session.serverRevisionMs ?? session.serverUpdatedMs,
          expectedActiveQueueItemId: session.activeQueueItemId ?? undefined,
          expectedPlaybackOccurrenceId:
            session.playbackOccurrenceId ?? undefined,
          expectedSourceUrl: session.sourceUrl ?? "",
        });
      } else {
        await reducers.advanceQueueItem({
          actorMemberId: currentMember.id,
          autoplay: input?.autoplay ?? false,
          expectedActiveQueueItemId: session.activeQueueItemId ?? undefined,
          expectedPlaybackOccurrenceId:
            session.playbackOccurrenceId ?? undefined,
          expectedSourceUrl: session.sourceUrl ?? undefined,
          roomId: room.id,
        });
      }
    } catch (error) {
      youtubeAutoplayPreparation.cancel();
      setErrorMessage(
        error instanceof Error
          ? error.message
          : "The next song could not start.",
      );
    }
  }

  function reportMediaFailure(input: {
    allowAutoplayAdvance: boolean;
    failureCode: string;
  }) {
    const session = snapshot.session;

    if (
      !currentMember ||
      !canControlPlayback ||
      !reducers ||
      !session?.sourceUrl
    ) {
      return;
    }

    const nextQueueItem = predictNextQueueItem(snapshot);
    const nextIsUploaded = Boolean(
      parseUploadedAssetReference(nextQueueItem?.sourceUrl),
    );
    const isPermanentFailure =
      input.failureCode === "removed-private" ||
      input.failureCode === "embed-blocked";
    const handoffToUploadedNext =
      input.allowAutoplayAdvance &&
      isPermanentFailure &&
      session.queueAutoplayEnabled &&
      nextIsUploaded;

    void Promise.resolve(
      reducers.reportMediaFailure({
        actorMemberId: currentMember.id,
        allowAutoplayAdvance: handoffToUploadedNext
          ? false
          : input.allowAutoplayAdvance,
        expectedActiveQueueItemId: session.activeQueueItemId ?? undefined,
        expectedPlaybackOccurrenceId: session.playbackOccurrenceId ?? undefined,
        expectedSourceUrl: session.sourceUrl,
        failureCode: input.failureCode,
        roomId: room.id,
      }),
    ).then(() => {
      if (handoffToUploadedNext) {
        return advanceToNextQueueItem({ autoplay: true });
      }
    });
  }

  async function moveQueueItem(
    queueItemId: string,
    position: number,
    clientActionId = crypto.randomUUID(),
    placement?: QueuePlacement,
  ) {
    if (
      !currentMember ||
      !canManageQueue ||
      !reducers ||
      connectionStatus !== "connected"
    ) {
      if (placement)
        throw new Error(
          "You cannot reorder the queue while disconnected or without permission.",
        );
      return;
    }
    if (placement) {
      await reducers.moveQueueItemRelative({
        actorMemberId: currentMember.id,
        clientActionId,
        roomId: room.id,
        queueItemId,
        ...placement,
      });
      return;
    }
    await reducers
      .moveQueueItem({
        actorMemberId: currentMember.id,
        clientActionId,
        position,
        queueItemId,
        roomId: room.id,
      })
      .catch(() => setErrorMessage("The queue move failed. Please try again."));
  }

  function removeQueueItem(queueItemId: string) {
    if (!currentMember || !canManageQueue || !reducers) {
      return;
    }

    void reducers.removeQueueItem({
      actorMemberId: currentMember.id,
      queueItemId,
      roomId: room.id,
    });
  }

  function clearQueue() {
    if (!currentMember || !canManageQueue || !reducers) {
      return;
    }

    void reducers.clearQueue({
      actorMemberId: currentMember.id,
      roomId: room.id,
    });
  }

  function publishRoomRhythmProfile(input: {
    algorithmVersion: string;
    beatIntervalSeconds: number;
    bpm: number;
    confidence: number;
    mediaBeatOffsetSeconds: number;
    mediaId: string;
    playbackOccurrenceId: string;
    revision: number;
    ttlMs: number;
  }) {
    if (!currentMember || !canManageAuthority || !reducers) return;

    void reducers.publishRoomRhythmProfile({
      actorMemberId: currentMember.id,
      roomId: room.id,
      ...input,
    });
  }

  function clearRoomRhythmProfile(input: {
    expectedPlaybackOccurrenceId: string;
    expectedRevision: number;
  }) {
    if (!currentMember || !canManageAuthority || !reducers) return;

    void reducers.clearRoomRhythmProfile({
      actorMemberId: currentMember.id,
      roomId: room.id,
      ...input,
    });
  }

  async function sendChatMessage(input: {
    clientMessageId: string;
    text: string;
  }) {
    if (!currentMember || !reducers || connectionStatus !== "connected") {
      throw new Error("Room chat is not connected.");
    }

    await reducers.sendRoomChatMessage({
      actorMemberId: currentMember.id,
      clientMessageId: input.clientMessageId,
      roomId: room.id,
      text: input.text,
    });
  }

  async function renameRoom(roomName: string) {
    if (!currentMember || !canManageAuthority || !reducers) {
      return;
    }

    const result = await renameRoomAction({
      roomId: room.id,
      roomName,
    });

    await reducers.updateRoomName({
      actorMemberId: currentMember.id,
      roomId: room.id,
      roomName: result.roomName,
    });
  }

  async function switchMode(mode: "listen" | "watch") {
    if (!currentMember || !canManageAuthority || !reducers) {
      throw new Error("Only the current room host can change mode.");
    }

    // Keep the rendered mode authoritative. The persistent presentation host
    // supplies immediate feedback while durable and live updates converge.
    const result = await setRoomModeAction({ mode, roomId: room.id });
    await reducers.updateRoomMode({
      actorMemberId: currentMember.id,
      mode: result.mode,
      roomId: room.id,
    });
  }
  function setQueueAutoplay(enabled: boolean) {
    if (!currentMember || !canControlPlayback || !reducers) {
      return;
    }

    void reducers.setQueueAutoplay({
      actorMemberId: currentMember.id,
      enabled,
      roomId: room.id,
    });
  }

  function setQueueMode(mode: QueueMode) {
    if (!currentMember || !canManageQueue || !reducers) {
      return;
    }

    void reducers.setQueueMode({
      actorMemberId: currentMember.id,
      mode,
      roomId: room.id,
    });
  }

  function setQueueItemPriority(
    queueItemId: string,
    input: { isPinned?: boolean; isPlayNext?: boolean },
  ) {
    if (!currentMember || !canManageQueue || !reducers) {
      return;
    }

    const queueItem = snapshot.queue.find(
      (item) => item.queueItemId === queueItemId,
    );

    if (!queueItem) {
      return;
    }

    void reducers.setQueueItemPriority({
      actorMemberId: currentMember.id,
      clientActionId: crypto.randomUUID(),
      isPinned: input.isPinned ?? queueItem.isPinned,
      isPlayNext: input.isPlayNext ?? queueItem.isPlayNext,
      queueItemId,
      roomId: room.id,
    });
  }

  return {
    listenerConnection:
      hasCurrentLiveAuthority && admissionId && listenerIdentity
        ? { admissionId, identityHex: listenerIdentity, roomId: room.id }
        : undefined,
    observeListenerPlayback(sample) {
      if (!hasCurrentLiveAuthority || !reducers || !currentMember) return;
      void reducers
        .observeListenerPlayback({
          ...sample,
          roomId: room.id,
          memberId: currentMember.id,
        })
        .catch(() => {
          /* Telemetry never interrupts playback. */
        });
    },
    youtubeAutoplayPreparation,
    addQueueItem,
    advanceToNextQueueItem,
    canAddQueue,
    canManageAuthority,
    canManageQueue,
    canControlPlayback,
    clearQueue,
    clearRoomRhythmProfile,
    connectionStatus,
    connectionReadiness,
    presentationReadiness,
    errorMessage,
    grantControl,
    kickMember,
    loadMediaSource,
    moveQueueItem,
    participants,
    playQueueItemNow,
    playQueueItem,
    publishRoomRhythmProfile,
    removalNotice,
    removalReason: currentMemberKick ? "removed" : "admission-failed",
    retryConnection,
    removeIdleMember,
    removeQueueItem,
    reportMediaFailure,
    renameRoom,
    revokeControl,
    sendChatMessage,
    switchMode,
    setPermission,
    setPlaybackState,
    setQueueAutoplay,
    setQueueItemPriority,
    setQueueMode,
    updateMediaTitle,
    snapshot,
  };
}
