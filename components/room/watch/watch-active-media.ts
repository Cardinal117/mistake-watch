import {
  createUploadedAssetReference,
  parseUploadedAssetReference,
  parseUploadedSessionReference,
} from "@/lib/media/uploaded-playback-reference";
import { getYouTubeThumbnailUrl } from "@/lib/player/source";
import { activeMediaPreferenceItem } from "@/lib/recommendations/room-client";
import type { RoomQueueItem } from "@/lib/rooms";
import type { LiveRoomSession } from "@/lib/spacetime";
import type { MediaLibraryAsset, WatchMediaHubItem } from "./contracts";

export type ResolvedWatchActiveMedia = {
  activeAssetId: string | null;
  matchedLibraryAsset: MediaLibraryAsset | null;
  matchedQueueItem: RoomQueueItem | null;
  preferenceItem: RoomQueueItem | null;
  thumbnailUrl: string | null;
  title: string | null;
};

function matchesSessionSource(
  itemSourceUrl: string | undefined,
  sessionSourceUrl: string | null | undefined,
  resolvedSessionAssetId: string | null,
) {
  if (!itemSourceUrl || !sessionSourceUrl) {
    return false;
  }

  if (itemSourceUrl === sessionSourceUrl) {
    return true;
  }

  if (!parseUploadedSessionReference(sessionSourceUrl)) {
    return false;
  }

  const itemAssetId = parseUploadedAssetReference(itemSourceUrl);

  if (!itemAssetId) {
    return false;
  }

  return !resolvedSessionAssetId || itemAssetId === resolvedSessionAssetId;
}

export function resolveWatchActiveMedia<TItem extends WatchMediaHubItem>({
  items,
  libraryAssets = [],
  resolvedSessionAssetId = null,
  session,
}: {
  items: readonly TItem[];
  libraryAssets?: MediaLibraryAsset[];
  resolvedSessionAssetId?: string | null;
  session: LiveRoomSession | null;
}): Omit<ResolvedWatchActiveMedia, "matchedQueueItem" | "preferenceItem"> & {
  matchedQueueItem: TItem | null;
} {
  const source = session?.sourceUrl ?? null;
  const matchedQueueItem =
    items.find(
      (item) =>
        item.id === session?.activeQueueItemId &&
        matchesSessionSource(item.sourceUrl, source, resolvedSessionAssetId),
    ) ??
    items.find(
      (item) =>
        item.status === "now" &&
        matchesSessionSource(item.sourceUrl, source, resolvedSessionAssetId),
    ) ??
    null;
  const activeAssetId =
    resolvedSessionAssetId ??
    parseUploadedAssetReference(matchedQueueItem?.sourceUrl) ??
    parseUploadedAssetReference(source);
  const matchedLibraryAsset = activeAssetId
    ? (libraryAssets.find((asset) => asset.id === activeAssetId) ?? null)
    : null;
  const thumbnailUrl =
    matchedQueueItem?.thumbnailUrl ??
    matchedLibraryAsset?.thumbnailUrl ??
    (session?.sourceType === "youtube" && source
      ? getYouTubeThumbnailUrl(source)
      : null);

  return {
    activeAssetId,
    matchedLibraryAsset,
    matchedQueueItem,
    thumbnailUrl,
    title: session?.sourceTitle ?? matchedLibraryAsset?.title ?? null,
  };
}

export function resolveWatchPreferenceItem({
  activeAssetId,
  matchedLibraryAsset,
  matchedQueueItem,
  session,
}: {
  activeAssetId: string | null;
  matchedLibraryAsset: MediaLibraryAsset | null;
  matchedQueueItem: RoomQueueItem | null;
  session: LiveRoomSession | null;
}): RoomQueueItem | null {
  if (matchedQueueItem) {
    return matchedQueueItem;
  }

  if (activeAssetId) {
    return {
      addedBy: "Uploaded catalogue",
      duration: "",
      id: `active:uploaded:${activeAssetId}`,
      sourceType: "direct",
      sourceUrl: createUploadedAssetReference(activeAssetId),
      status: "now",
      thumbnailUrl: matchedLibraryAsset?.thumbnailUrl ?? undefined,
      title:
        session?.sourceTitle?.trim() ||
        matchedLibraryAsset?.title ||
        "Uploaded media",
    };
  }

  return activeMediaPreferenceItem({
    currentItem: null,
    sourceTitle: session?.sourceTitle ?? null,
    sourceType: session?.sourceType ?? null,
    sourceUrl: session?.sourceUrl ?? null,
  });
}
