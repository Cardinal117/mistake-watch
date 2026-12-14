"use client";
import { useEffect, useRef, type MouseEvent, type RefObject } from "react";
import type { LiveRoomState } from "@/lib/spacetime";

export function useWatchGestures({
  playerRef,
  cinema,
  fullscreen,
  sourceUrl,
  openCinema,
  browse,
  toggleFullscreen,
  liveRoom,
}: {
  playerRef: RefObject<HTMLElement | null>;
  cinema: boolean;
  fullscreen: boolean;
  sourceUrl: string;
  openCinema(): void;
  browse(): void;
  toggleFullscreen(): void;
  liveRoom: LiveRoomState;
}) {
  const pending = useRef<number | undefined>(undefined);
  const controller =
    liveRoom.canControlPlayback && liveRoom.connectionStatus === "connected";
  // Invoke the same guarded actions as the transport, including local preview.
  function press(selector: string) {
    playerRef.current?.querySelector<HTMLButtonElement>(selector)?.click();
  }
  useEffect(
    () => () => window.clearTimeout(pending.current),
    [controller, sourceUrl, fullscreen, cinema],
  );
  useEffect(() => {
    function key(event: KeyboardEvent) {
      if (
        !sourceUrl ||
        event.defaultPrevented ||
        event.repeat ||
        event.isComposing ||
        event.ctrlKey ||
        event.metaKey ||
        event.altKey ||
        event.shiftKey ||
        document.querySelector('dialog[open], [aria-modal="true"]')
      )
        return;
      const target = event.target;
      if (
        target instanceof HTMLElement &&
        (target.isContentEditable ||
          target.closest(
            'input,textarea,select,[role="textbox"],[role="slider"],[role="menu"]',
          ) ||
          (target.closest('button,a,summary,[role="tab"]') &&
            [" ", "ArrowRight", "ArrowLeft"].includes(event.key)))
      )
        return;
      switch (event.key.toLowerCase()) {
        case "f":
          toggleFullscreen();
          break;
        case "m":
          press(".watch-mute");
          break;
        case "c":
          if (fullscreen) return;
          if (cinema) browse();
          else openCinema();
          break;
        case " ":
        case "k":
          if (!controller) return;
          press(".watch-play");
          break;
        case "arrowleft":
        case "arrowright":
          if (!controller) return;
          press(
            event.key === "ArrowLeft"
              ? '[aria-label="Back 10 seconds"]'
              : '[aria-label="Forward 10 seconds"]',
          );
          break;
        default:
          return;
      }
      event.preventDefault();
    }
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  });
  return {
    onClick(event: MouseEvent<HTMLDivElement>) {
      if (!(event.target instanceof HTMLVideoElement)) return;
      window.clearTimeout(pending.current);
      if (event.detail > 1) return;
      pending.current = window.setTimeout(() => {
        if (!cinema && !fullscreen) openCinema();
        else if (controller) press(".watch-play");
      }, 250);
    },
    onDoubleClick(event: MouseEvent<HTMLDivElement>) {
      if (!(event.target instanceof HTMLVideoElement)) return;
      window.clearTimeout(pending.current);
      toggleFullscreen();
    },
  };
}
