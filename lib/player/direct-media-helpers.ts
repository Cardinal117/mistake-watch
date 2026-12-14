import {
  recentUploadedStart,
  rememberUploadedSessionAsset,
} from "@/lib/media/uploaded-room-session-client";
import type { CanonicalPlaybackState, PlaybackMode } from "@/lib/player";
import type { LiveRoomState } from "@/lib/spacetime";

export function getActivePlaybackKey(state: CanonicalPlaybackState | null) {
  if (!state?.source?.url) {
    return null;
  }

  return `${state.activeQueueItemId ?? "source"}:${state.source.url}`;
}

export function buildCanonicalPlaybackState(
  liveRoom: LiveRoomState,
  mode: PlaybackMode,
): CanonicalPlaybackState | null {
  const session = liveRoom.snapshot.session;

  if (!session || !session.sourceUrl || !session.sourceType) {
    return null;
  }

  return {
    activeQueueItemId: session.activeQueueItemId,
    controllerMemberId: null,
    hostMemberId: session.hostMemberId,
    mode,
    playbackRate: 1,
    positionSeconds: session.positionSeconds,
    roomId: session.roomId,
    serverUpdatedAtMs: session.serverUpdatedMs,
    serverRevisionMs: session.serverRevisionMs,
    playbackOccurrenceId: session.playbackOccurrenceId,
    source: {
      durationSeconds: session.sourceDurationSeconds ?? undefined,
      kind:
        session.sourceType === "hls" || session.sourceType === "youtube"
          ? session.sourceType
          : "direct",
      title: session.sourceTitle ?? undefined,
      url: session.sourceUrl,
    },
    status: session.status,
  };
}

export async function playMedia(
  media: HTMLMediaElement,
  setAutoplayBlocked: (blocked: boolean) => void,
) {
  try {
    await media.play();
    setAutoplayBlocked(false);
  } catch (error) {
    // pause(), seeking and load() can interrupt a pending play promise. The
    // next sync tick may retry; this is not a browser permission denial.
    if (
      error &&
      typeof error === "object" &&
      "name" in error &&
      error.name === "AbortError"
    ) {
      return;
    }
    setAutoplayBlocked(true);
  }
}

export type ResolvedUploadedPlayback = {
  expiresInSeconds: number | null;
  playbackUrl: string;
};

export async function resolveUploadedPlaybackSession(input: {
  roomId: string;
  sessionId: string;
  initial?: boolean;
}): Promise<ResolvedUploadedPlayback> {
  if (input.initial) {
    const start = recentUploadedStart(input.roomId, input.sessionId);
    if (start) return start;
  }
  const response = await fetch(
    `/api/media/room-sessions/${encodeURIComponent(
      input.sessionId,
    )}/playback?roomId=${encodeURIComponent(input.roomId)}`,
    { method: "GET" },
  );
  const payload = (await response.json()) as {
    error?: string;
    expiresInSeconds?: number;
    playbackUrl?: string;
    session?: { assetId?: string; id?: string };
  };

  if (!response.ok || !payload.playbackUrl) {
    throw new Error(payload.error ?? "Uploaded media playback URL failed.");
  }

  if (payload.session?.assetId) {
    rememberUploadedSessionAsset(
      payload.session.id ?? input.sessionId,
      payload.session.assetId,
    );
  }

  return {
    expiresInSeconds:
      typeof payload.expiresInSeconds === "number" &&
      Number.isFinite(payload.expiresInSeconds)
        ? payload.expiresInSeconds
        : null,
    playbackUrl: payload.playbackUrl,
  };
}

export async function resolveUploadedPlaybackUrl(input: {
  roomId: string;
  sessionId: string;
}) {
  const resolved = await resolveUploadedPlaybackSession(input);
  return resolved.playbackUrl;
}

export function safeDurationSeconds(value: number) {
  return Number.isFinite(value) && value > 0 ? Math.round(value) : undefined;
}
