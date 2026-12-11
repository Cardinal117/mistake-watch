import { useSyncExternalStore } from "react";

import {
  createUploadedSessionReference,
  parseUploadedSessionReference,
} from "./uploaded-playback-reference";

const sessionAssetIds = new Map<string, string>();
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
  const response = await fetch("/api/media/room-sessions", {
    body: JSON.stringify(input),
    headers: { "Content-Type": "application/json" },
    method: "POST",
  });
  const payload = (await response.json()) as {
    error?: string;
    session?: { assetId: string; id: string };
  };

  if (!response.ok || !payload.session) {
    throw new Error(payload.error ?? "Uploaded media session could not start.");
  }

  if (payload.session.assetId !== input.assetId) {
    throw new Error("Uploaded media session did not match the queued asset.");
  }

  rememberUploadedSessionAsset(payload.session.id, payload.session.assetId);

  return createUploadedSessionReference(payload.session.id);
}
