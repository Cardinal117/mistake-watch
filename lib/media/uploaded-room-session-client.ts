import { useSyncExternalStore } from "react";

import {
  createUploadedSessionReference,
  parseUploadedSessionReference,
} from "./uploaded-playback-reference";

const sessionAssetIds = new Map<string, string>();
// Only bridge the POST-to-mount gap. Never persist or reuse for renewal.
const starts = new Map<
  string,
  { roomId: string; playbackUrl: string; expiresAt: number; createdAt: number }
>();

export function recentUploadedStart(roomId: string, sessionId: string) {
  const start = starts.get(sessionId);
  const now = Date.now();
  if (
    !start ||
    start.roomId !== roomId ||
    now - start.createdAt > 30000 ||
    start.expiresAt <= now
  )
    return null;
  return {
    playbackUrl: start.playbackUrl,
    expiresInSeconds: Math.floor((start.expiresAt - now) / 1000),
  };
}

const listeners = new Set<() => void>();

function emitSessionAssetUpdate() {
  for (const listener of listeners) {
    listener();
  }
}

function subscribeSessionAssetIds(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function rememberUploadedSessionAsset(
  sessionId: string,
  assetId: string,
) {
  const cleanSessionId = sessionId.trim();
  const cleanAssetId = assetId.trim();

  if (!cleanSessionId || !cleanAssetId) {
    return;
  }

  if (sessionAssetIds.get(cleanSessionId) === cleanAssetId) {
    return;
  }

  sessionAssetIds.set(cleanSessionId, cleanAssetId);
  emitSessionAssetUpdate();
}

export function getUploadedSessionAssetId(
  sourceUrl?: string | null,
): string | null {
  const sessionId = parseUploadedSessionReference(sourceUrl);

  if (!sessionId) {
    return null;
  }

  return sessionAssetIds.get(sessionId) ?? null;
}

export function useUploadedSessionAssetId(
  sourceUrl?: string | null,
): string | null {
  return useSyncExternalStore(
    subscribeSessionAssetIds,
    () => getUploadedSessionAssetId(sourceUrl),
    () => null,
  );
}

export async function createUploadedPlaybackSessionReference(input: {
  assetId: string;
  roomId: string;
}) {
  const session = await createUploadedPlaybackSession(input);
  return createUploadedSessionReference(session.id);
}
export async function createUploadedPlaybackSession(input: {
  assetId: string;
  roomId: string;
}) {
  const response = await fetch("/api/media/room-sessions", {
    body: JSON.stringify(input),
    headers: { "Content-Type": "application/json" },
    method: "POST",
  });
  const payload = (await response.json()) as {
    error?: string;
    session?: { assetId: string; id: string; roomId: string };
    playbackUrl?: string;
    expiresInSeconds?: number;
  };

  if (!response.ok || !payload.session) {
    throw new Error(payload.error ?? "Uploaded media session could not start.");
  }

  if (payload.session.assetId !== input.assetId) {
    throw new Error("Uploaded media session did not match the queued asset.");
  }

  if (
    payload.session.roomId === input.roomId &&
    payload.playbackUrl &&
    payload.expiresInSeconds &&
    payload.expiresInSeconds > 0
  ) {
    const createdAt = Date.now();
    for (const [key, value] of starts)
      if (createdAt - value.createdAt > 30000) starts.delete(key);
    starts.set(payload.session.id, {
      roomId: input.roomId,
      playbackUrl: payload.playbackUrl,
      createdAt,
      expiresAt: createdAt + payload.expiresInSeconds * 1000,
    });
  }
  rememberUploadedSessionAsset(payload.session.id, payload.session.assetId);

  return payload.session;
}
