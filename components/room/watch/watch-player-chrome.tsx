"use client";

import { useWatchFullscreenControls } from "./use-watch-fullscreen";
import { useRef } from "react";
import {
  ChevronUp,
  ExternalLink,
  GripHorizontal,
  Maximize2,
  Minus,
  PanelRight,
} from "lucide-react";

import { artistLabel } from "@/lib/ui/artist-label";
import type { RoomQueueItem } from "@/lib/rooms";
import type { useMediaPreferences } from "@/lib/recommendations/use-media-preferences";
import { PreferenceHeartButton } from "../listen/preference-heart-button";
import { YouTubeMetadataLine } from "../youtube-metadata-line";
import { LazyMediaPoster } from "./library/lazy-media-poster";
import type { useWatchDock } from "./use-watch-dock";
import type { WatchWorkspace } from "./watch-navigation";

export function WatchMinimizedBar({
  dock,
  minimized,
  onRestore,
  paused,
  thumbnailUrl,
  title,
}: {
  dock: ReturnType<typeof useWatchDock>;
  minimized: boolean;
  onRestore: () => void;
  paused: boolean;
  thumbnailUrl: string | null;
  title: string;
}) {
  const restoreTouchRef = useRef<{ x: number; y: number } | null>(null);
  return (
    <div className="watch-paused-bar" hidden={!minimized}>
      <button
        className="watch-paused-grip"
        aria-label="Move minimized player"
        title="Drag to move. Arrow keys move; Shift moves precisely."
        onKeyDown={dock.keyDown}
        onPointerMove={dock.moveDrag}
        onPointerDown={dock.startDrag}
        onPointerUp={dock.endDrag}
        onPointerCancel={dock.cancelDrag}
        onLostPointerCapture={dock.cancelDrag}
      >
        <GripHorizontal aria-hidden />
      </button>
      <button
        className="watch-paused-restore"
        onPointerDown={(event) => {
          if (event.pointerType !== "touch") return;
          // Restore on the touch gesture itself: mobile browsers can
          // suppress a synthesized click after a captured dock drag.
          event.preventDefault();
          restoreTouchRef.current = { x: event.clientX, y: event.clientY };
        }}
        onPointerCancel={() => {
          restoreTouchRef.current = null;
        }}
        onPointerUp={(event) => {
          const start = restoreTouchRef.current;
          restoreTouchRef.current = null;
          if (
            event.pointerType === "touch" &&
            start &&
            Math.hypot(event.clientX - start.x, event.clientY - start.y) < 8
          ) {
            onRestore();
          }
        }}
        aria-label={`Restore player: ${title}`}
        onClick={onRestore}
      >
        <span className="watch-paused-art">
          {thumbnailUrl && <LazyMediaPoster src={thumbnailUrl} />}
        </span>
        <span>
          <strong>{title}</strong>
          <small>{paused ? "Paused" : "Playing"}</small>
        </span>
        <ChevronUp aria-hidden />
      </button>
    </div>
  );
}

export function WatchDockFrame({
  canMinimizeWhilePlaying,
  dock,
  floating,
  onMinimize,
  onOpenCinema,
  onToggleFloat,
  paused,
}: {
  canMinimizeWhilePlaying: boolean;
  dock: ReturnType<typeof useWatchDock>;
  floating: boolean;
  onMinimize: () => void;
  onOpenCinema: () => void;
  onToggleFloat: () => void;
  paused: boolean;
}) {
  const fullscreen = useWatchFullscreenControls();
  return (
    <div className="watch-dock-frame">
      <button
        className="watch-drag-handle"
        aria-label="Move player"
        onKeyDown={dock.keyDown}
        onPointerMove={dock.moveDrag}
        onPointerDown={dock.startDrag}
        onPointerUp={dock.endDrag}
        onPointerCancel={dock.cancelDrag}
        onLostPointerCapture={dock.cancelDrag}
      >
        <GripHorizontal />
      </button>
      <button
        aria-label="Minimize player"
        disabled={!paused && !canMinimizeWhilePlaying}
        title={
          paused || canMinimizeWhilePlaying
            ? "Minimize player"
            : "Pause to minimize"
        }
        onClick={onMinimize}
      >
        <Minus />
      </button>
      <button
        aria-label="Fullscreen from dock"
        title="Fullscreen"
        onClick={fullscreen.toggle}
      >
        <Maximize2 aria-hidden />
      </button>
      <button aria-label="Open cinema" onClick={onOpenCinema}>
        <PanelRight />
      </button>
      <button
        className="watch-float-toggle"
        aria-label={floating ? "Dock player" : "Float player"}
        onClick={onToggleFloat}
      >
        <ExternalLink aria-hidden />
      </button>
    </div>
  );
}

export function WatchPlayingDetails({
  activeItem,
  preferenceItem,
  preferences,
  sourceTitle,
  sourceType,
  sourceUrl,
}: {
  activeItem: RoomQueueItem | null;
  preferenceItem: RoomQueueItem | null;
  preferences: ReturnType<typeof useMediaPreferences>;
  sourceTitle: string | null | undefined;
  sourceType: string | null | undefined;
  sourceUrl: string;
}) {
  return (
    <div className="watch-playing-details">
      <div>
        <h2>{sourceTitle ?? activeItem?.title ?? "Now playing"}</h2>
        {preferenceItem && (
          <PreferenceHeartButton
            item={preferenceItem}
            preference={preferences.getPreference(preferenceItem)}
            onToggle={() => void preferences.togglePreference(preferenceItem)}
            variant="inline"
          />
        )}
      </div>
      <p>
        {artistLabel(
          activeItem?.artist ?? activeItem?.channelName ?? "Room source",
        )}
      </p>
      {sourceType === "youtube" && (
        <YouTubeMetadataLine
          className="watch-playing-metadata"
          showChannel={false}
          sourceUrl={sourceUrl}
          tone="dynamic"
        />
      )}
    </div>
  );
}

export function WatchUpNextPreview({
  onNavigate,
  upcoming,
}: {
  onNavigate: (next: WatchWorkspace) => void;
  upcoming: RoomQueueItem[];
}) {
  return (
    <div className="watch-up-next">
      <div className="watch-shelf-heading">
        <h3>
          Up next <small>{upcoming.length}</small>
        </h3>
        <button onClick={() => onNavigate("queue")}>View queue</button>
      </div>
      {upcoming.slice(0, 3).map((item, index) => (
        <button
          className="watch-up-next-item"
          key={item.id}
          onClick={() => onNavigate("queue")}
        >
          <span>{index + 1}</span>
          <span className="watch-up-next-art">
            {item.thumbnailUrl && <LazyMediaPoster src={item.thumbnailUrl} />}
          </span>
          <span>
            <strong>{item.title}</strong>
            <small>{item.duration}</small>
          </span>
        </button>
      ))}
      {!upcoming.length && <p>Nothing queued yet. Find your next watch.</p>}
    </div>
  );
}
