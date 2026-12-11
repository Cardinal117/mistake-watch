"use client";

import { useMemo, type CSSProperties } from "react";
import { useUploadedSessionAssetId } from "@/lib/media/uploaded-room-session-client";
import type { LiveRoomState } from "@/lib/spacetime";
import { getListenPresentationVariables } from "@/lib/player/listen-visualization";
import { getListenTheme, useArtworkTheme } from "../listen/theme/listen-theme";
import { useListenAmbientPreference } from "../listen/theme/use-listen-ambient-preference";
import { readableWatchAccent } from "./watch-accent";
import { resolveWatchActiveMedia } from "./watch-active-media";
import type { MediaLibraryAsset, WatchMediaHubItem } from "./contracts";

/** Share Listen's extraction and presentation preferences without mounting its player. */
export function useWatchTheme(
  liveRoom: LiveRoomState,
  items: WatchMediaHubItem[],
  libraryAssets: MediaLibraryAsset[] = [],
) {
  const session = liveRoom.snapshot.session;
  const source = session?.sourceUrl;
  const resolvedSessionAssetId = useUploadedSessionAssetId(source);
  const { thumbnailUrl: artwork } = resolveWatchActiveMedia({
    items,
    libraryAssets,
    resolvedSessionAssetId,
    session,
  });
  const fallback = useMemo(() => getListenTheme(source), [source]);
  const theme = useArtworkTheme(artwork, fallback);
  const { visualIntensity, backgroundDimming, backgroundVibrancy } =
    useListenAmbientPreference();
  const style = {
    ...getListenPresentationVariables(
      visualIntensity,
      backgroundDimming,
      backgroundVibrancy,
    ),
    "--listen-background-primary": theme.backgroundPrimary,
    "--listen-background-secondary": theme.backgroundSecondary,
    "--listen-primary": readableWatchAccent(theme.primary),
    "--brand-primary": readableWatchAccent(theme.primary),
    "--brand-secondary": readableWatchAccent(theme.secondary),
    "--listen-secondary": theme.secondary,
    "--listen-shadow": theme.shadow,
    "--listen-wave": theme.wave,
  } as CSSProperties;
  return { style, artwork };
}
