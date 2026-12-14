"use client";

import { useEffect, useRef, useState } from "react";

import { readStoredAvatarKey } from "@/lib/identity/avatar-selection";
import { touchRoomActivityAction } from "@/lib/rooms/actions";
import type { RoomSnapshot } from "@/lib/rooms";
import { getRoomSubscriptions } from "../adapter";
import type { SpacetimeConnectionStatus } from "../adapter";
import { getSpacetimeConfig } from "../config";
import { DbConnection } from "../generated";
import type { LiveRoomSnapshot } from "../types";
import {
  readSpacetimeIdentityHex,
  requestLiveRoomAdmission,
} from "./admission";
import type { LiveDb, LiveReducers } from "./client-types";
import {
  readReducerClockOffset,
  readJoinClockOffset,
  StableClockOffset,
} from "./clock";
import {
  beginRoomConnectionAttempt,
  getFailedRoomConnectionReadiness,
  getRoomReconnectDelayMs,
  type RoomConnectionReadiness,
} from "./connection-readiness";
import {
  adjustSnapshotClock,
  buildFallbackSnapshot,
  readLiveSnapshot,
  shouldPreserveCurrentSnapshotDuringReconnect,
} from "./snapshot";

export function useRoomConnection(room: RoomSnapshot) {
  const [connectionStatus, setConnectionStatus] =
    useState<SpacetimeConnectionStatus>(() =>
      room.currentMember && room.hostMemberId ? "connecting" : "idle",
    );
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [connectionReadiness, setConnectionReadiness] =
    useState<RoomConnectionReadiness>({ status: "connecting" });
  const [memberMissingNotice, setMemberMissingNotice] = useState<string | null>(
    null,
  );
  const [admissionId, setAdmissionId] = useState<string | null>(null);
  const [listenerIdentity, setListenerIdentity] = useState<string | null>(null);
  const [snapshot, setSnapshot] = useState<LiveRoomSnapshot>(() =>
    buildFallbackSnapshot(room),
  );
  const [reducers, setReducers] = useState<LiveReducers | null>(null);
  const serverClockOffsetMs = useRef<number | null>(null);
  const reconnectAttemptRef = useRef(0);
  const reconnectTimerRef = useRef<number | null>(null);
  const recoveringConnectionRef = useRef(false);
  const presentationEpoch = useRef(0);
  const [presentationReadiness, setPresentationReadiness] = useState({
    roomId: room.id,
    epoch: 0,
    ready: false,
    mode: room.mode === "listen" ? ("listen" as const) : ("watch" as const),
  });
  const [connectionRunId, setConnectionRunId] = useState(0);
  const currentMember = room.currentMember;
  const latestRoom = useRef(room);
  useEffect(() => {
    latestRoom.current = room;
  }, [room]);
  const tokenStorageKey = `mw_spacetime_token_${room.id}`;

  const participantPresent = snapshot.participants.some(
    (participant) => participant.memberId === currentMember?.id,
  );
  useEffect(() => {
    let disposed = false;
    let pending = false;
    const checkActivity = async () => {
      if (disposed || pending) return;
      pending = true;
      try {
        const result = await touchRoomActivityAction({ roomId: room.id });
        if (!disposed && "expired" in result && result.expired)
          window.location.replace("/?notice=temporary-room-expired");
        else if (!disposed && "ended" in result && result.ended)
          window.location.replace("/?notice=room-ended");
      } catch {
        /* A network failure is not proof of expiry. Retry when online. */
      } finally {
        pending = false;
      }
    };
    const onVisible = () => {
      if (document.visibilityState === "visible") void checkActivity();
    };
    const timer = window.setInterval(() => void checkActivity(), 60_000);
    window.addEventListener("focus", onVisible);
    window.addEventListener("pageshow", onVisible);
    window.addEventListener("online", onVisible);
    document.addEventListener("visibilitychange", onVisible);
    void checkActivity();
    return () => {
      disposed = true;
      window.clearInterval(timer);
      window.removeEventListener("focus", onVisible);
      window.removeEventListener("pageshow", onVisible);
      window.removeEventListener("online", onVisible);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [room.id, room.kind, memberMissingNotice, participantPresent]);

  function retryConnection() {
    setPresentationReadiness((previous) => ({ ...previous, ready: false }));
    if (reconnectTimerRef.current !== null) {
      window.clearTimeout(reconnectTimerRef.current);
      reconnectTimerRef.current = null;
    }

    reconnectAttemptRef.current = 0;
    setErrorMessage(null);
    setMemberMissingNotice(null);
    setAdmissionId(null);
    setConnectionStatus("connecting");
    setConnectionReadiness({ status: "connecting" });
    setConnectionRunId((current) => current + 1);
  }

  useEffect(() => {
    // Seed labels and member metadata are snapshots, not connection identity.
    const room = latestRoom.current;
    const currentMember = room.currentMember;
    if (!currentMember || !room.hostMemberId) {
      return;
    }

    const epoch = ++presentationEpoch.current;
    let subscriptionApplied = false;
    let currentEpochClockReady = false;
    let localAdmission: string | null = null;
    setPresentationReadiness({
      roomId: room.id,
      epoch,
      ready: false,
      mode: room.mode === "listen" ? "listen" : "watch",
    });
    const hostMemberId = room.hostMemberId;
    let disposed = false;
    let heartbeatTimer: number | undefined;
    let liveDb: LiveDb | undefined;
    let activeReducers: LiveReducers | undefined;
    let shouldLeaveOnCleanup = true;
    const config = getSpacetimeConfig();
    const storedToken = window.localStorage.getItem(tokenStorageKey);
    const clock = new StableClockOffset();
    let pendingClockJoin: { admissionId: string; sentAt: number } | null = null;

    let scheduled = false;
    const refreshSnapshot = (context?: unknown) => {
      if (!liveDb || disposed) {
        return;
      }

      const receivedAt = Date.now();
      const joinOffset = readJoinClockOffset(
        context,
        pendingClockJoin,
        receivedAt,
      );
      if (joinOffset !== null) {
        pendingClockJoin = null;
      }
      const clockOffset =
        joinOffset ?? readReducerClockOffset(context, receivedAt);

      if (clockOffset !== null) {
        currentEpochClockReady = true;
        serverClockOffsetMs.current = clock.sample(
          clockOffset,
          receivedAt,
          joinOffset !== null,
        );
      }

      if (scheduled) return;
      scheduled = true;
      queueMicrotask(flushSnapshot);
    };

    const flushSnapshot = () => {
      scheduled = false;
      if (disposed || !liveDb) return;
      // The initial subscription may contain an old playback update. Wait for
      // a reducer result from this connection epoch before exposing it.
      if (!currentEpochClockReady || serverClockOffsetMs.current === null) {
        return;
      }

      const nextSnapshot = readLiveSnapshot(liveDb);

      const adjustedSnapshot = adjustSnapshotClock(
        nextSnapshot,
        serverClockOffsetMs.current,
      );

      if (adjustedSnapshot.session) {
        recoveringConnectionRef.current = false;
      }
      const session = adjustedSnapshot.session;
      const memberReady = adjustedSnapshot.participantPresences.some(
        (presence) =>
          presence.memberId === currentMember.id &&
          presence.admissionId === localAdmission &&
          presence.status === "online",
      );
      const ready = subscriptionApplied && memberReady && !!session;
      setPresentationReadiness((previous) => {
        const mode = session
          ? session.mode === "listen"
            ? "listen"
            : "watch"
          : previous.mode;
        return previous.roomId === room.id &&
          previous.epoch === epoch &&
          previous.ready === ready &&
          previous.mode === mode
          ? previous
          : { roomId: room.id, epoch, ready, mode };
      });

      setSnapshot((currentSnapshot) =>
        shouldPreserveCurrentSnapshotDuringReconnect(
          currentSnapshot,
          adjustedSnapshot,
          recoveringConnectionRef.current,
        )
          ? {
              ...currentSnapshot,
              connection: adjustedSnapshot.connection,
              errors: adjustedSnapshot.errors,
            }
          : adjustedSnapshot,
      );
    };

    const handleRowChange = (context: unknown) => refreshSnapshot(context);
    const handleSessionChange = handleRowChange;

    const clearLiveTimers = () => {
      if (heartbeatTimer) {
        window.clearInterval(heartbeatTimer);
        heartbeatTimer = undefined;
      }
    };

    const removeLiveListeners = () => {
      if (!liveDb) {
        return;
      }

      liveDb.room_participant.removeOnInsert(handleRowChange);
      liveDb.room_participant.removeOnUpdate(handleRowChange);
      liveDb.room_participant.removeOnDelete(handleRowChange);
      liveDb.room_participant_presence.removeOnInsert(handleRowChange);
      liveDb.room_participant_presence.removeOnUpdate(handleRowChange);
      liveDb.room_participant_presence.removeOnDelete(handleRowChange);
      liveDb.room_permission.removeOnInsert(handleRowChange);
      liveDb.room_permission.removeOnUpdate(handleRowChange);
      liveDb.room_permission.removeOnDelete(handleRowChange);
      liveDb.room_rhythm_profile.removeOnInsert(handleRowChange);
      liveDb.room_rhythm_profile.removeOnUpdate(handleRowChange);
      liveDb.room_rhythm_profile.removeOnDelete(handleRowChange);
      liveDb.room_session.removeOnInsert(handleSessionChange);
      liveDb.room_session.removeOnUpdate(handleSessionChange);
      liveDb.room_session.removeOnDelete(handleSessionChange);
      liveDb.room_error.removeOnInsert(handleRowChange);
      liveDb.room_error.removeOnDelete(handleRowChange);
      liveDb.room_kick.removeOnInsert(handleRowChange);
      liveDb.room_kick.removeOnDelete(handleRowChange);
      liveDb.live_queue_item.removeOnInsert(handleRowChange);
      liveDb.live_queue_item.removeOnUpdate(handleRowChange);
      liveDb.live_queue_item.removeOnDelete(handleRowChange);
      liveDb.room_chat_message.removeOnInsert(handleRowChange);
      liveDb.room_chat_message.removeOnDelete(handleRowChange);
      liveDb = undefined;
    };

    const scheduleReconnect = (message: string) => {
      if (disposed || reconnectTimerRef.current !== null) {
        return;
      }

      setPresentationReadiness((previous) => ({ ...previous, ready: false }));
      shouldLeaveOnCleanup = false;
      recoveringConnectionRef.current = true;
      clearLiveTimers();
      removeLiveListeners();
      activeReducers = undefined;
      setReducers(null);
      setAdmissionId(null);

      const attempt = reconnectAttemptRef.current + 1;
      reconnectAttemptRef.current = attempt;
      const nextReadiness = getFailedRoomConnectionReadiness(attempt, message);

      setConnectionReadiness(nextReadiness);
      setErrorMessage(message);

      if (nextReadiness.status === "error") {
        setConnectionStatus("error");
      }

      if (
        typeof document !== "undefined" &&
        document.visibilityState === "hidden"
      ) {
        return;
      }

      const delayMs = getRoomReconnectDelayMs(attempt);

      reconnectTimerRef.current = window.setTimeout(() => {
        reconnectTimerRef.current = null;
        setConnectionStatus("connecting");
        setConnectionRunId((current) => current + 1);
      }, delayMs);
    };

    const resumeIfDisconnected = () => {
      if (disposed || document.visibilityState === "hidden") return;
      if (!recoveringConnectionRef.current) return;
      if (reconnectTimerRef.current !== null) {
        window.clearTimeout(reconnectTimerRef.current);
        reconnectTimerRef.current = null;
      }
      reconnectAttemptRef.current = 0;
      setConnectionStatus("connecting");
      setConnectionReadiness({ status: "connecting" });
      setConnectionRunId((current) => current + 1);
    };
    window.addEventListener("online", resumeIfDisconnected);
    document.addEventListener("visibilitychange", resumeIfDisconnected);

    const connection = beginRoomConnectionAttempt({
      connect: ({ onConnect, onConnectError, onDisconnect }) =>
        DbConnection.builder()
          .withUri(config.uri)
          .withDatabaseName(config.databaseName)
          .withToken(storedToken ?? "")
          .onConnect((connected, identity, token) => {
            try {
              onConnect({
                connected,
                identityHex: readSpacetimeIdentityHex(identity),
                token,
              });
            } catch {
              onConnectError();
            }
          })
          .onDisconnect(onDisconnect)
          .onConnectError(onConnectError)
          .build(),
      onConnect: ({ connected, identityHex, token }) => {
        setListenerIdentity(identityHex);
        reconnectAttemptRef.current = 0;
        window.localStorage.setItem(tokenStorageKey, token);
        setConnectionStatus("connected");
        setErrorMessage(null);
        setMemberMissingNotice(null);

        liveDb = connected.db as unknown as LiveDb;
        activeReducers = connected.reducers as unknown as LiveReducers;
        setReducers(activeReducers);

        liveDb.room_participant.onInsert(handleRowChange);
        liveDb.room_participant.onUpdate(handleRowChange);
        liveDb.room_participant.onDelete(handleRowChange);
        liveDb.room_participant_presence.onInsert(handleRowChange);
        liveDb.room_participant_presence.onUpdate(handleRowChange);
        liveDb.room_participant_presence.onDelete(handleRowChange);
        liveDb.room_permission.onInsert(handleRowChange);
        liveDb.room_permission.onUpdate(handleRowChange);
        liveDb.room_permission.onDelete(handleRowChange);
        liveDb.room_rhythm_profile.onInsert(handleRowChange);
        liveDb.room_rhythm_profile.onUpdate(handleRowChange);
        liveDb.room_rhythm_profile.onDelete(handleRowChange);
        liveDb.room_session.onInsert(handleSessionChange);
        liveDb.room_session.onUpdate(handleSessionChange);
        liveDb.room_session.onDelete(handleSessionChange);
        liveDb.room_error.onInsert(handleRowChange);
        liveDb.room_error.onDelete(handleRowChange);
        liveDb.room_kick.onInsert(handleRowChange);
        liveDb.room_kick.onDelete(handleRowChange);
        liveDb.live_queue_item.onInsert(handleRowChange);
        liveDb.live_queue_item.onUpdate(handleRowChange);
        liveDb.live_queue_item.onDelete(handleRowChange);
        liveDb.room_chat_message.onInsert(handleRowChange);
        liveDb.room_chat_message.onDelete(handleRowChange);

        connected
          .subscriptionBuilder()
          .onApplied(() => {
            subscriptionApplied = true;
            refreshSnapshot();
          })
          .onError(() => {
            setConnectionStatus("error");
            scheduleReconnect("Live room subscription failed. Reconnecting...");
          })
          .subscribe(getRoomSubscriptions(room.id));

        void (async () => {
          let seed;
          if (currentMember.role === "host" && room.liveSeedToken) {
            seed = connected.reducers.seedRoomSession({
              hostMemberId,
              mode: room.mode,
              roomId: room.id,
              roomName: room.name,
              seedToken: room.liveSeedToken,
            });
          } else if (currentMember.role === "host") {
            throw new Error(
              "Live room host authority is not configured. Set SPACETIME_SERVER_AUTH_TOKEN and trusted_seed_issuer before opening live rooms.",
            );
          }

          const [admission] = await Promise.all([
            requestLiveRoomAdmission({ identityHex, roomId: room.id }),
            seed,
          ]);

          if (disposed) {
            return;
          }

          localAdmission = admission.admissionId;
          setAdmissionId(admission.admissionId);
          pendingClockJoin = {
            admissionId: admission.admissionId,
            sentAt: Date.now(),
          };
          await connected.reducers.joinRoom({
            admissionId: admission.admissionId,
            admissionToken: admission.admissionToken,
            avatarKey: readStoredAvatarKey(currentMember.id),
            displayName: currentMember.name,
            memberId: currentMember.id,
            role: currentMember.role,
            roomId: room.id,
          });

          heartbeatTimer = window.setInterval(() => {
            void connected.reducers.heartbeat({
              memberId: currentMember.id,
              roomId: room.id,
            });
          }, 15_000);
        })().catch((error: unknown) => {
          const message =
            error instanceof Error && error.message.trim()
              ? error.message
              : "Live room admission failed. Reconnecting...";
          setErrorMessage(message);
          scheduleReconnect(message);
          connected.disconnect();
        });
      },
      onDisconnect: () => {
        setConnectionStatus("disconnected");
        scheduleReconnect("Live room signal disconnected. Reconnecting...");
      },
      onConnectError: () => {
        setConnectionStatus("error");
        scheduleReconnect("Live room connection failed. Retrying...");
      },
      onReadiness: setConnectionReadiness,
    });

    return () => {
      disposed = true;
      window.removeEventListener("online", resumeIfDisconnected);
      document.removeEventListener("visibilitychange", resumeIfDisconnected);

      if (reconnectTimerRef.current !== null) {
        window.clearTimeout(reconnectTimerRef.current);
        reconnectTimerRef.current = null;
      }

      clearLiveTimers();
      removeLiveListeners();

      if (shouldLeaveOnCleanup && activeReducers) {
        void activeReducers.leaveRoom({
          memberId: currentMember.id,
          roomId: room.id,
        });
      }

      connection.disconnect();
      setReducers(null);
      setAdmissionId(null);
    };
  }, [
    connectionRunId,
    currentMember?.id,
    currentMember?.role,
    room.hostMemberId,
    room.id,
    tokenStorageKey,
  ]);

  return {
    admissionId,
    presentationReadiness,
    listenerIdentity,
    connectionReadiness,
    connectionStatus,
    errorMessage,
    memberMissingNotice,
    reducers,
    retryConnection,
    setErrorMessage,
    setMemberMissingNotice,
    setSnapshot,
    snapshot,
  };
}
