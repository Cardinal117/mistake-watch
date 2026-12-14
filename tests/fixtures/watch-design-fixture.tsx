"use client";

import { Suspense, useEffect, useLayoutEffect, useRef, useState } from "react";
import type { AccountSummary } from "@/lib/account/types";
import type { QueuePlacement } from "@/lib/queue/move-intent";
import type { RoomSnapshot } from "@/lib/rooms";

import { PreparedYouTubeAutoplay } from "@/lib/youtube/prepared-autoplay";
import type { LiveRoomState } from "@/lib/spacetime";
import { ListenModeLayout } from "@/components/room/listen/listen-mode-layout";
import { WatchModeLayout } from "@/components/room/watch/watch-mode-layout";

import { previewArtwork, previewCatalogue } from "./watch-preview-data";
const id = "00000000-0000-4000-8000-000000000001";
const member = {
  id: "host",
  name: "Jayden",
  role: "host" as const,
  avatarKey: "processor",
};
const participant = {
  ...member,
  status: "online" as const,
  isController: true,
  permissions: {
    queue: true,
    manageQueue: true,
    playback: true,
    browser: false,
  },
};
const room: RoomSnapshot = {
  id,
  code: "WATCH-QA",
  name: "Friday Night",
  mode: "watch",
  host: "Jayden",
  hostMemberId: "host",
  currentMember: member,
  participants: 2,
  isAttachedToAccount: false,
  isSaved: false,
  queue: [],
  participantsList: [participant],
  nowPlaying: {
    title: "Afterlight",
    source: "Direct video",
    elapsed: "0:00",
    duration: "1:00",
    resolution: "",
    latency: "",
    sync: "connected",
  },
};
const names = [
  "Afterlight",
  "The Long Way Home",
  "Into the Canopy",
  "Building Other Worlds",
];
const queue = names.map((title, index) => ({
  queueItemId: "queue-" + index,
  roomId: id,
  title,
  artist: "Room library",
  position: index,
  sourceType: "direct",
  sourceUrl: "/dev/watch-fixture.webm",
  thumbnailUrl: previewArtwork(index),
  durationSeconds: 60,
  isPinned: false,
  isPlayNext: false,
  isUnavailable: false,
  status: index ? "queued" : "playing",
  addedByMemberId: "host",
  playedSequence: 0,
  failureCount: 0,
  failureCode: null,
  failureReason: null,
  failureCreatedMs: null,
  playlistId: null,
  playlistTitle: null,
  channelName: null,
}));

declare global {
  interface Window {
    watchQA?: {
      setAccount(account: AccountSummary): void;
      setQueueCount(count: number): void;
      setQueueNextFlag(id: string, value: boolean): void;
      confirmPersonalAdd(videoId: string, title: string): void;
      deferQueueAdds?: boolean;
      rejectQueueAdd(index: number): void;
      setMoveDelay(ms: number): void;
      setMoveFailure(fail: boolean): void;
      changeQueuedItem(
        id: string,
        status: "queued" | "playing" | "played" | "removed",
      ): void;
      autoplayYouTube(sourceUrl: string): void;
      calls: Array<{ action: string; input: unknown }>;
      setPermission: (allowed: boolean) => void;
      setRoomName: (name: string) => void;
      setRenameFailure: (fail: boolean) => void;
      setSaveFailure: (fail: boolean) => void;
      setParticipants: (members: LiveRoomState["participants"]) => void;
      setArtwork: (artwork: string | null) => void;
      setConnected: (connected: boolean) => void;
      setPosition: (positionSeconds: number) => void;
      setPlaybackPermission: (allowed: boolean) => void;
      setSource: (
        sourceUrl: string,
        sourceType: "direct" | "youtube",
        title?: string,
      ) => void;
    };
  }
}

export function WatchDesignFixture({
  mode = "watch",
}: {
  mode?: "watch" | "listen";
}) {
  const Layout = mode === "listen" ? ListenModeLayout : WatchModeLayout;
  const [youtubeAutoplayPreparation] = useState(
    () => new PreparedYouTubeAutoplay(),
  );
  const [queueState, setQueueState] = useState(queue);
  const moveDelay = useRef(0);
  const moveFailure = useRef(false);
  const [ready, setReady] = useState(false);
  const [accountOverride, setAccountOverride] = useState<AccountSummary | null>(
    null,
  );
  const [owner, setOwner] = useState(false);
  const [personal, setPersonal] = useState(false);
  const [listenerPreview, setListenerPreview] = useState(false);
  const [compactAccount, setCompactAccount] = useState(false);
  const stageRef = useRef<HTMLDivElement>(null);
  const calls = useRef<Array<{ action: string; input: unknown }>>([]);
  const [activeArtwork, setArtwork] = useState<string | null>(
    previewArtwork(0),
  );
  const [allowed, setAllowed] = useState(true);
  const [playbackAllowed, setPlaybackAllowed] = useState(true);
  const renameFailure = useRef(false);
  const saveFailure = useRef(false);
  const [participants, setParticipants] = useState<
    LiveRoomState["participants"]
  >([
    participant,
    {
      ...participant,
      id: "returning-friend",
      name: "Alex",
      role: "guest",
      status: "idle",
      isController: false,
    },
  ]);
  const [connected, setConnected] = useState(true);
  const [session, setSession] = useState({
    roomId: id,
    supabaseRoomId: id,
    mode: "watch",
    status: "paused",
    positionSeconds: 0,
    playbackRate: 1,
    playbackOccurrenceId: "fixture",
    queueAutoplayEnabled: false,
    queueMode: "normal",
    serverUpdatedMs: 0,
    roomName: room.name,
    sourceTitle: names[0],
    sourceType: "direct",
    sourceUrl: "/dev/watch-fixture.webm",
    sourceDurationSeconds: 60,
    hostMemberId: "host",
    controllerIdentity: null,
    activeQueueItemId: "queue-0",
  });
  useLayoutEffect(
    () =>
      youtubeAutoplayPreparation.observe(
        session,
        allowed && playbackAllowed,
        connected,
      ),
    [youtubeAutoplayPreparation, session, allowed, playbackAllowed, connected],
  );
  const record = (action: string, input?: unknown) => {
    calls.current.push({ action, input });
  };
  const queueRejections = useRef<Array<(reason: Error) => void>>([]);
  const liveRoom = {
    listenerConnection: listenerPreview
      ? { roomId: id, admissionId: "a".repeat(24), identityHex: "a".repeat(64) }
      : undefined,
    observeListenerPlayback: (sample: unknown) => record("listener", sample),
    youtubeAutoplayPreparation,
    snapshot: {
      session,
      queue: queueState
        .filter((i) => i.status !== "removed")
        .map((item, index) =>
          index ? item : { ...item, thumbnailUrl: activeArtwork },
        ),
      participants: [],
      participantPresences: [],
      permissions: [],
      chatMessages: [],
      errors: [],
      kicks: [],
      rhythmProfiles: [],
    },
    participants,
    canManageAuthority: allowed,
    canAddQueue: allowed,
    canManageQueue: allowed,
    canControlPlayback: allowed && playbackAllowed,
    connectionStatus: connected ? "connected" : "disconnected",
    connectionReadiness: { status: "ready" },
    errorMessage: null,
    removalNotice: null,
    setPlaybackState: (input: { status: string; positionSeconds: number }) => {
      record("playback", input);
      setSession((current) => ({
        ...current,
        ...input,
        serverUpdatedMs: Date.now(),
      }));
    },
    loadMediaSource: (input: {
      initialStatus?: "paused" | "playing";
      sourceUrl: string;
      sourceTitle: string;
      sourceType: string;
    }) => {
      record("load", input);
      setSession((current) => ({
        ...current,
        ...input,
        status: input.initialStatus ?? "paused",
        positionSeconds: 0,
        serverUpdatedMs: Date.now(),
      }));
    },
    addQueueItem: (input: unknown) => {
      record("add", input);
      if (window.watchQA?.deferQueueAdds)
        return new Promise<void>((_resolve, reject) =>
          queueRejections.current.push(reject),
        );
    },
    playQueueItemNow: (input: unknown) => record("playQueue", input),
    playQueueItem: (input: unknown) => record("playQueue", input),
    setQueueItemPriority: (id: string, priority: unknown) =>
      record("priority", { id, priority }),
    moveQueueItem: async (
      id: string,
      position: number,
      _actionId?: string,
      placement?: QueuePlacement,
    ) => {
      record("move", { id, position });
      record("movePlacement", { id, placement });
      await new Promise((resolve) => setTimeout(resolve, moveDelay.current));
      if (moveFailure.current) throw new Error("Queue move rejected for QA");
      setQueueState((current) => {
        const upcoming = current
          .filter((i) => i.status === "queued")
          .sort((a, b) => a.position - b.position);
        const moving = upcoming.find((i) => i.queueItemId === id);
        if (!moving) return current;
        const ordered = upcoming.filter((i) => i !== moving);
        const anchor = ordered.findIndex(
          (i) => i.queueItemId === placement?.anchorQueueItemId,
        );
        if (placement?.edge === "before" && anchor < 0) return current;
        const target =
          placement?.edge === "start"
            ? 0
            : placement?.edge === "end"
              ? ordered.length
              : placement?.edge === "before"
                ? anchor
                : position;
        ordered.splice(target, 0, moving);
        return current
          .map((i) =>
            i.status === "queued"
              ? {
                  ...i,
                  position: ordered.findIndex(
                    (q) => q.queueItemId === i.queueItemId,
                  ),
                }
              : i,
          )
          .sort((a, b) => a.position - b.position);
      });
    },
    removeQueueItem: (input: unknown) => record("remove", input),
    clearQueue: () => record("clear"),
    setQueueMode: () => {},
    setQueueAutoplay: () => {},
    advanceToNextQueueItem: () => record("advance"),
    reportMediaFailure: () => {},
    updateMediaTitle: () => {},
    switchMode: async (mode: string) => {
      record("switchMode", mode);
    },
    renameRoom: async (roomName: string) => {
      record("rename", roomName);
      if (renameFailure.current)
        throw new Error("Room name could not be saved. Try again.");
      setSession((current) => ({ ...current, roomName }));
    },
    retryConnection: () => {},
    grantControl: () => {},
    revokeControl: () => {},
    kickMember: () => {},
    removeIdleMember: (memberId: string) => {
      record("removeIdle", memberId);
      setParticipants((current) =>
        current.filter((member) => member.id !== memberId),
      );
    },
    setPermission: () => {},
    sendChatMessage: async () => {},
    clearRoomRhythmProfile: () => {},
    publishRoomRhythmProfile: () => {},
  } as unknown as LiveRoomState;
  useEffect(() => {
    const originalFetch = window.fetch;
    const useNetwork = new URLSearchParams(location.search).has("network");
    if (!useNetwork)
      window.fetch = async (input, init) => {
        const url =
          typeof input === "string"
            ? input
            : input instanceof URL
              ? input.href
              : input.url;
        // Simulate only the dev fixture's save-room Server Action response.
        if (
          new Headers(init?.headers).has("Next-Action") &&
          typeof init?.body === "string"
        ) {
          const [args] = JSON.parse(init.body);
          if (args?.roomId === id && typeof args.saved === "boolean") {
            record("saveRoom", args);
            if (saveFailure.current)
              throw new Error("Saved-room update failed.");
            const result = `1:${JSON.stringify({ isSaved: args.saved })}\n`;
            return new Response(
              '0:{"a":"$@1","f":"","b":"development"}\n' + result,
              { headers: { "Content-Type": "text/x-component" } },
            );
          }
        }
        if (url.startsWith("/api/media/assets")) {
          const access = new URLSearchParams(location.search).get("access");
          if (access === "error")
            return Response.json(
              { error: "Catalogue temporarily unavailable" },
              { status: 503 },
            );
          if (access === "denied")
            return Response.json({
              assets: [],
              folders: [],
              access: {
                canAccessUploadedCatalogue: false,
                message: "Private catalogue",
              },
            });
          return Response.json(previewCatalogue());
        }
        if (url.startsWith("/api/recommendations/preferences"))
          return Response.json({ items: [] });
        if (url.startsWith("/api/"))
          return Response.json(
            {
              error:
                "This is a local design preview. Connected account and provider operations require a real room.",
            },
            { status: 403 },
          );
        return originalFetch(input, init);
      };
    const frame = requestAnimationFrame(() => {
      setPersonal(new URLSearchParams(location.search).has("personal"));
      setListenerPreview(new URLSearchParams(location.search).has("listener"));
      setOwner(new URLSearchParams(location.search).has("owner"));
      setCompactAccount(new URLSearchParams(location.search).has("compact"));
      if (new URLSearchParams(location.search).has("youtube"))
        setSession((current) => ({
          ...current,
          sourceType: "youtube",
          sourceUrl: "https://www.youtube.com/watch?v=M7lc1UVf-VE",
        }));
      if (new URLSearchParams(location.search).has("empty"))
        setSession((current) => ({ ...current, sourceUrl: "" }));
      setReady(true);
    });
    window.watchQA = {
      calls: calls.current,
      rejectQueueAdd: (index) =>
        queueRejections.current[index]?.(new Error("Delayed queue rejection")),
      confirmPersonalAdd: (videoId, title) =>
        setQueueState((current) => [
          ...current,
          {
            ...queue[0],
            queueItemId: `qa:${videoId}:${crypto.randomUUID()}`,
            clientActionId: (
              calls.current.findLast(
                (c) =>
                  c.action === "add" &&
                  (c.input as { sourceUrl?: string }).sourceUrl?.includes(
                    videoId,
                  ),
              )?.input as { clientActionId?: string } | undefined
            )?.clientActionId,
            position: current.length,
            title,
            sourceType: "youtube",
            sourceUrl: `https://www.youtube.com/watch?v=${videoId}`,
            status: "queued",
          },
        ]),
      setAccount: setAccountOverride,
      setMoveDelay: (ms) => {
        moveDelay.current = ms;
      },
      setMoveFailure: (fail) => {
        moveFailure.current = fail;
      },
      changeQueuedItem: (id, status) =>
        setQueueState((current) =>
          current.map((i) => (i.queueItemId === id ? { ...i, status } : i)),
        ),
      setQueueNextFlag: (id, value) =>
        setQueueState((current) =>
          current.map((item) =>
            item.queueItemId === id ? { ...item, isPlayNext: value } : item,
          ),
        ),
      setQueueCount: (count) =>
        setQueueState(
          Array.from({ length: count }, (_, index) => ({
            ...queue[index % 4],
            queueItemId: `queue-${index}`,
            title: index < 4 ? names[index] : `Queue item ${index}`,
            position: index,
            status: index ? "queued" : "playing",
          })),
        ),
      setPermission: setAllowed,
      setRoomName: (roomName) =>
        setSession((current) => ({ ...current, roomName })),
      setRenameFailure: (fail) => {
        renameFailure.current = fail;
      },
      setSaveFailure: (fail) => {
        saveFailure.current = fail;
      },
      setParticipants,
      setArtwork,
      setConnected,
      setPlaybackPermission: setPlaybackAllowed,
      setPosition: (positionSeconds) =>
        setSession((current) => ({ ...current, positionSeconds })),
      autoplayYouTube: (sourceUrl) => {
        youtubeAutoplayPreparation.arm({
          queueItemId: "queue-1",
          sourceUrl,
          commit: (positionSeconds) => {
            record("playback", { positionSeconds, status: "playing" });
            setSession((current) => ({
              ...current,
              status: "playing",
              positionSeconds,
              serverUpdatedMs: Date.now(),
            }));
          },
          fail: (message) => record("startupError", message),
        });
        setSession((current) => ({
          ...current,
          sourceUrl,
          sourceType: "youtube",
          activeQueueItemId: "queue-1",
          playbackOccurrenceId: "autoplay-next",
          queueAutoplayEnabled: true,
          positionSeconds: 0,
          status: "paused",
          serverUpdatedMs: Date.now(),
        }));
      },
      setSource: (sourceUrl, sourceType, title) =>
        setSession((current) => ({
          ...current,
          sourceUrl,
          sourceType,
          ...(title ? { sourceTitle: title } : {}),
        })),
    };
    return () => {
      cancelAnimationFrame(frame);
      window.fetch = originalFetch;
      delete window.watchQA;
    };
  }, [youtubeAutoplayPreparation]);
  return ready ? (
    // Match RoomExperience's dynamic layout boundary, including cold subpanels.
    <Suspense fallback={<p>Loading room</p>}>
      <Layout
        account={
          accountOverride ??
          (owner
            ? {
                status: "signed-in",
                role: "owner",
                accountStatus: "active",
                canUseCompactPlayback: compactAccount,
                id,
                displayName: "Jayden",
                email: null,
                avatarKey: "processor",
                avatarSource: "guest_avatar",
                avatarUrl: null,
                googleAvatarUrl: null,
                handle: null,
              }
            : { status: "guest" })
        }
        liveRoom={liveRoom}
        room={{
          ...room,
          mode,
          ...(personal
            ? ({ kind: "personal", name: "Personal room" } as const)
            : {}),
        }}
        stageRef={stageRef}
      />
    </Suspense>
  ) : (
    <p>Loading local Watch preview…</p>
  );
}
