"use client";

import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useNativeControls } from "./use-native-controls";
import type Hls from "hls.js";
import { useLocalListener } from "@/lib/recommendations/use-local-listener";
import { boundDirectPlaybackState } from "@/lib/player/direct-media-sync";
import type { LiveRoomState } from "@/lib/spacetime";
import {
  chooseSyncCorrection,
  type CanonicalPlaybackState,
  type PlaybackMode,
  type PlaybackStatus,
} from "@/lib/player";
import { readStoredPlayerVolume } from "@/lib/player/local-controls";
import {
  parseUploadedAssetReference,
  parseUploadedSessionReference,
} from "@/lib/media/uploaded-playback-reference";
import {
  buildCanonicalPlaybackState,
  getActivePlaybackKey,
  playMedia,
  resolveUploadedPlaybackSession,
  resolveUploadedPlaybackUrl,
  safeDurationSeconds,
} from "@/lib/player/direct-media-helpers";
import {
  DirectMediaAutoplayButton,
  DirectMediaErrorAlert,
} from "./direct-media-alerts";

type DirectMediaPlayerProps = {
  className?: string;
  liveRoom: LiveRoomState;
  mode: PlaybackMode;
  renderVideo?: boolean;
  poster?: string;
};

const AUTOPLAY_ADVANCE_IN_FLIGHT_TIMEOUT_MS = 6_000;

export function DirectMediaPlayer({
  className,
  liveRoom,
  mode,
  renderVideo,
  poster,
}: DirectMediaPlayerProps) {
  const canonicalState = useMemo(
    () => buildCanonicalPlaybackState(liveRoom, mode),
    [liveRoom, mode],
  );
  const source = canonicalState?.source;
  const playerKey = `${source?.kind ?? "empty"}:${source?.url ?? "none"}`;

  return (
    <DirectMediaPlayerCore
      key={playerKey}
      canonicalState={canonicalState}
      className={className}
      liveRoom={liveRoom}
      mode={mode}
      renderVideo={renderVideo}
      poster={poster}
    />
  );
}

type DirectMediaPlayerCoreProps = DirectMediaPlayerProps & {
  canonicalState: CanonicalPlaybackState | null;
};

function DirectMediaPlayerCore({
  canonicalState,
  className,
  liveRoom,
  mode,
  renderVideo,
  poster,
}: DirectMediaPlayerCoreProps) {
  const mediaRef = useRef<HTMLMediaElement | null>(null);
  useLocalListener(mediaRef, liveRoom);
  const hlsRef = useRef<Hls | null>(null);
  const applyingRemoteState = useRef(false);
  const handleEndedRef = useRef<() => void>(() => {});
  const advanceToNextQueueItemRef = useRef(liveRoom.advanceToNextQueueItem);
  const autoplayAdvanceInFlightKeyRef = useRef<string | null>(null);
  const autoplayAdvanceInFlightAtMsRef = useRef(0);
  const canControlPlaybackRef = useRef(liveRoom.canControlPlayback);
  const canonicalStateRef = useRef<CanonicalPlaybackState | null>(
    canonicalState,
  );
  const hasNextQueueItemRef = useRef(false);
  const queueAutoplayEnabledRef = useRef(
    liveRoom.snapshot.session?.queueAutoplayEnabled ?? true,
  );
  const setPlaybackStateRef = useRef(liveRoom.setPlaybackState);
  const lastSyncSeek = useRef({ command: "", at: -Infinity });
  const updateMediaTitleRef = useRef(liveRoom.updateMediaTitle);
  const activeSourceUrlRef = useRef(liveRoom.snapshot.session?.sourceUrl);
  const mediaSourceUrlRef = useRef<string | null>(null);
  const silentRenewalAttemptedRef = useRef(false);
  const [autoplayBlocked, setAutoplayBlocked] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);
  const [reloadAttempt, setReloadAttempt] = useState(0);
  const source = canonicalState?.source;
  const sourceKind = source?.kind ?? null;
  const sourceUrl = source?.url ?? null;
  const roomId = canonicalState?.roomId ?? null;

  useLayoutEffect(() => {
    handleEndedRef.current = handleEnded;
  });

  useLayoutEffect(() => {
    advanceToNextQueueItemRef.current = liveRoom.advanceToNextQueueItem;
    canControlPlaybackRef.current = liveRoom.canControlPlayback;
    canonicalStateRef.current = canonicalState;
    hasNextQueueItemRef.current = liveRoom.snapshot.queue.some(
      (item) =>
        item.status === "queued" ||
        (liveRoom.snapshot.session?.queueMode === "loop" &&
          item.status === "played"),
    );
    queueAutoplayEnabledRef.current =
      liveRoom.snapshot.session?.queueAutoplayEnabled ?? true;
    setPlaybackStateRef.current = liveRoom.setPlaybackState;
    updateMediaTitleRef.current = liveRoom.updateMediaTitle;
    activeSourceUrlRef.current = liveRoom.snapshot.session?.sourceUrl;

    const activePlaybackKey = getActivePlaybackKey(canonicalState);

    if (
      autoplayAdvanceInFlightKeyRef.current &&
      autoplayAdvanceInFlightKeyRef.current !== activePlaybackKey
    ) {
      autoplayAdvanceInFlightKeyRef.current = null;
      autoplayAdvanceInFlightAtMsRef.current = 0;
    }
  }, [
    liveRoom.advanceToNextQueueItem,
    liveRoom.canControlPlayback,
    canonicalState,
    liveRoom.snapshot.queue,
    liveRoom.snapshot.session?.queueAutoplayEnabled,
    liveRoom.snapshot.session?.queueMode,
    liveRoom.setPlaybackState,
    liveRoom.snapshot.session?.sourceUrl,
    liveRoom.updateMediaTitle,
  ]);

  function requestAutoplayAdvance() {
    const activeKey = getActivePlaybackKey(canonicalStateRef.current);
    const inFlightKey = autoplayAdvanceInFlightKeyRef.current;
    const inFlightExpired =
      inFlightKey === activeKey &&
      Date.now() - autoplayAdvanceInFlightAtMsRef.current >
        AUTOPLAY_ADVANCE_IN_FLIGHT_TIMEOUT_MS;

    if (
      !activeKey ||
      (inFlightKey === activeKey && !inFlightExpired) ||
      !canControlPlaybackRef.current ||
      !queueAutoplayEnabledRef.current ||
      !hasNextQueueItemRef.current
    ) {
      return false;
    }

    autoplayAdvanceInFlightKeyRef.current = activeKey;
    autoplayAdvanceInFlightAtMsRef.current = Date.now();
    advanceToNextQueueItemRef.current({ autoplay: true });
    return true;
  }

  useEffect(() => {
    const media = mediaRef.current;

    if (!media) {
      return;
    }

    hlsRef.current?.destroy();
    hlsRef.current = null;
    mediaSourceUrlRef.current = null;
    media.removeAttribute("src");
    media.load();

    if (!sourceUrl || !sourceKind) {
      return;
    }

    let disposed = false;

    media.volume = readStoredPlayerVolume();
    media.muted = media.volume === 0;

    const resetStateTimer = window.setTimeout(() => {
      setAutoplayBlocked(false);
      setLocalError(null);
    }, 0);
    const cleanup = () => {
      window.clearTimeout(resetStateTimer);
      hlsRef.current?.destroy();
      hlsRef.current = null;
      if (mediaSourceUrlRef.current === sourceUrl) {
        mediaSourceUrlRef.current = null;
      }
    };

    if (sourceKind === "hls") {
      if (media.canPlayType("application/vnd.apple.mpegurl")) {
        mediaSourceUrlRef.current = sourceUrl;
        media.src = sourceUrl;
        media.load();
        return cleanup;
      }

      void import("hls.js")
        .then(({ default: Hls }) => {
          if (disposed || !mediaRef.current || mediaRef.current !== media) {
            return;
          }

          if (!Hls.isSupported()) {
            setLocalError("This browser cannot play HLS streams.");
            return;
          }

          const hls = new Hls({
            enableWorker: true,
            lowLatencyMode: true,
          });

          mediaSourceUrlRef.current = sourceUrl;
          hls.on(Hls.Events.ERROR, (_event, data) => {
            if (
              data.fatal &&
              mediaSourceUrlRef.current &&
              mediaSourceUrlRef.current === activeSourceUrlRef.current
            ) {
              setLocalError("The HLS stream failed to load.");
              setPlaybackStateRef.current({
                playbackRate: 1,
                positionSeconds: media.currentTime,
                status: "error",
              });
            }
          });
          hls.loadSource(sourceUrl);
          hls.attachMedia(media);
          hlsRef.current = hls;
        })
        .catch(() => {
          if (!disposed) {
            setLocalError("The HLS player could not be loaded.");
          }
        });

      return () => {
        disposed = true;
        cleanup();
      };
    }

    const uploadedSessionId = parseUploadedSessionReference(sourceUrl);

    if (uploadedSessionId) {
      if (!roomId) {
        window.setTimeout(() => {
          if (!disposed) {
            setLocalError("Uploaded media room context is missing.");
          }
        }, 0);
        return cleanup;
      }

      let renewTimer: number | null = null;
      const scheduleSilentRenewal = (expiresInSeconds: number | null) => {
        if (disposed || expiresInSeconds === null || expiresInSeconds <= 0) {
          return;
        }
        const delayMs = Math.max(
          30_000,
          Math.min((expiresInSeconds - 900) * 1_000, 6 * 60 * 60 * 1_000),
        );
        renewTimer = window.setTimeout(() => {
          renewTimer = null;
          if (disposed) return;
          void resolveUploadedPlaybackSession({
            roomId,
            sessionId: uploadedSessionId,
          })
            .then((refreshed) => {
              if (!disposed) {
                scheduleSilentRenewal(refreshed.expiresInSeconds);
              }
            })
            .catch(() => {
              // Keep playing; onError will attempt a recovery renewal if needed.
            });
        }, delayMs);
      };

      silentRenewalAttemptedRef.current = false;
      void resolveUploadedPlaybackSession({
        initial: reloadAttempt === 0,
        roomId,
        sessionId: uploadedSessionId,
      })
        .then((resolved) => {
          if (disposed || !mediaRef.current || mediaRef.current !== media) {
            return;
          }

          mediaSourceUrlRef.current = sourceUrl;
          media.src = resolved.playbackUrl;
          media.load();
          scheduleSilentRenewal(resolved.expiresInSeconds);
        })
        .catch(() => {
          if (!disposed) {
            setLocalError("Uploaded media access expired or is not allowed.");
            if (canControlPlaybackRef.current) {
              setPlaybackStateRef.current({
                playbackRate: 1,
                positionSeconds: media.currentTime,
                status: "error",
              });
            }
          }
        });

      return () => {
        disposed = true;
        if (renewTimer !== null) {
          window.clearTimeout(renewTimer);
          renewTimer = null;
        }
        cleanup();
      };
    }

    if (parseUploadedAssetReference(sourceUrl)) {
      window.setTimeout(() => {
        if (!disposed) {
          setLocalError(
            "Uploaded media must be started through a room session.",
          );
        }
      }, 0);
      setPlaybackStateRef.current({
        playbackRate: 1,
        positionSeconds: media.currentTime,
        status: "error",
      });
      return cleanup;
    }

    mediaSourceUrlRef.current = sourceUrl;
    media.src = sourceUrl;
    media.load();

    return cleanup;
  }, [reloadAttempt, roomId, sourceKind, sourceUrl]);

  const fullscreenControlsActive = useNativeControls(mediaRef, mode);

  const syncRef = useRef<() => void>(() => {});
  useLayoutEffect(() => {
    syncRef.current = () => {
      const media = mediaRef.current;
      const canonicalState = canonicalStateRef.current;
      if (!media || !canonicalState?.source || !mediaSourceUrlRef.current)
        return;
      const now = Date.now();
      const command = JSON.stringify([
        canonicalState.source?.url,
        canonicalState.activeQueueItemId,
        canonicalState.playbackOccurrenceId,
        canonicalState.serverRevisionMs,
        canonicalState.status,
        canonicalState.positionSeconds,
      ]);
      const newCommand = lastSyncSeek.current.command !== command;
      // Do not restart an asynchronous seek on each sync tick. A genuinely new
      // command may supersede it; stalled operations get a bounded retry.
      const seekPending =
        !newCommand &&
        (now - lastSyncSeek.current.at < 2500 ||
          (media.seeking && now - lastSyncSeek.current.at < 8000));
      if (media.readyState < 2 && canonicalState.status !== "paused") return;
      if (
        canonicalState.status === "buffering" &&
        media.paused &&
        !autoplayBlocked
      ) {
        void playMedia(media, setAutoplayBlocked);
        return;
      }
      const state = boundDirectPlaybackState(
        canonicalState,
        media.duration,
        now,
      );
      const correction = chooseSyncCorrection({
        clientNowMs: Date.now(),
        local: {
          autoplayBlocked,
          durationSeconds: Number.isFinite(media.duration)
            ? media.duration
            : undefined,
          paused: media.paused,
          playbackRate: media.playbackRate,
          positionSeconds: media.currentTime,
        },
        state,
      });

      applyingRemoteState.current = true;

      switch (correction.kind) {
        case "hard-seek":
        case "seek":
          if (!seekPending) {
            lastSyncSeek.current = { command, at: now };
            media.currentTime = correction.targetPositionSeconds;
          }
          if (correction.shouldPlay && media.paused) {
            void playMedia(media, setAutoplayBlocked);
          }
          break;
        case "pause-and-seek":
          if (seekPending) break;
          lastSyncSeek.current = { command, at: now };
          media.pause();
          media.currentTime = correction.targetPositionSeconds;
          break;
        case "play":
          media.playbackRate = correction.playbackRate;
          void playMedia(media, setAutoplayBlocked);
          break;
        case "set-playback-rate":
          media.preservesPitch = true;
          media.playbackRate = correction.playbackRate;
          break;
        case "user-interaction-required":
          setAutoplayBlocked(true);
          break;
        case "none":
        case "wait":
          break;
      }

      // Seeking to the end can consume the native ended event. Reconcile the
      // actual terminal element as well, using the same authority/queue guards.
      if (media.ended && state.status === "ended") {
        handleEndedRef.current();
      }

      window.setTimeout(() => {
        applyingRemoteState.current = false;
      }, 50);
    };
  });

  useEffect(() => {
    const timer = window.setInterval(() => syncRef.current(), 500);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    syncRef.current();
  }, [
    sourceUrl,
    canonicalState?.status,
    canonicalState?.positionSeconds,
    canonicalState?.serverRevisionMs,
    canonicalState?.playbackOccurrenceId,
    autoplayBlocked,
  ]);

  const [decoded, setDecoded] = useState(false);
  const [atIntro, setAtIntro] = useState(true);
  function onReady() {
    setDecoded(true);
    syncRef.current();
    setAtIntro((mediaRef.current?.currentTime ?? 0) < 1);
  }
  const pausedIntro =
    canonicalState?.status === "paused" &&
    canonicalState.positionSeconds < 1 &&
    atIntro;

  function publishMediaState(status: PlaybackStatus) {
    const media = mediaRef.current;
    const activePlaybackKey = getActivePlaybackKey(canonicalStateRef.current);

    if (
      activePlaybackKey &&
      autoplayAdvanceInFlightKeyRef.current === activePlaybackKey
    ) {
      return;
    }

    if (
      !media ||
      !mediaSourceUrlRef.current ||
      activeSourceUrlRef.current !== mediaSourceUrlRef.current ||
      !canControlPlaybackRef.current ||
      (applyingRemoteState.current && status !== "ended")
    ) {
      return;
    }

    setPlaybackStateRef.current({
      playbackRate: 1,
      positionSeconds: media.currentTime,
      status,
    });
  }

  function publishMediaMetadata() {
    const media = mediaRef.current;

    if (
      !media ||
      !mediaSourceUrlRef.current ||
      activeSourceUrlRef.current !== mediaSourceUrlRef.current ||
      !canControlPlaybackRef.current
    ) {
      return;
    }

    const durationSeconds = safeDurationSeconds(media.duration);
    const title = source?.title?.trim() || sourceUrl?.split("/").at(-1);

    if (title || durationSeconds) {
      updateMediaTitleRef.current(title || "Media", durationSeconds);
    }
  }

  function handleEnded() {
    // A queued native event may arrive after the host has already rewound.
    // A real end is not an echo of play/pause and must survive sync correction.
    if (
      !mediaRef.current?.ended ||
      canonicalStateRef.current?.status !== "playing"
    ) {
      return;
    }

    if (requestAutoplayAdvance()) {
      return;
    }

    publishMediaState("ended");
  }

  function handleRetry() {
    setLocalError(null);
    setAutoplayBlocked(false);
    setReloadAttempt((attempt) => attempt + 1);

    if (
      canControlPlaybackRef.current &&
      canonicalStateRef.current?.status === "error"
    ) {
      setPlaybackStateRef.current({
        playbackRate: 1,
        positionSeconds: canonicalStateRef.current.positionSeconds,
        status: "playing",
      });
    }
  }

  const Element = mode === "listen" && !renderVideo ? "audio" : "video";

  return (
    <>
      <Element
        aria-label={
          mode === "listen" ? "Synced audio player" : "Synced video player"
        }
        className={className}
        poster={poster}
        controls={fullscreenControlsActive}
        preload="auto"
        onLoadedData={onReady}
        onCanPlay={onReady}
        onEmptied={() => setDecoded(false)}
        onTimeUpdate={(event) =>
          setAtIntro(event.currentTarget.currentTime < 1)
        }
        onEnded={handleEnded}
        onError={() => {
          const uploadedSessionId = sourceUrl
            ? parseUploadedSessionReference(sourceUrl)
            : null;
          const media = mediaRef.current;

          if (
            uploadedSessionId &&
            roomId &&
            media &&
            !silentRenewalAttemptedRef.current
          ) {
            silentRenewalAttemptedRef.current = true;
            const resumeTime = Number.isFinite(media.currentTime)
              ? media.currentTime
              : 0;
            void resolveUploadedPlaybackUrl({
              roomId,
              sessionId: uploadedSessionId,
            })
              .then((playbackUrl) => {
                if (
                  mediaRef.current !== media ||
                  mediaSourceUrlRef.current !== sourceUrl
                ) {
                  return;
                }
                media.src = playbackUrl;
                media.load();
                if (resumeTime > 0) {
                  media.currentTime = resumeTime;
                }
                if (canonicalStateRef.current?.status === "playing") {
                  void playMedia(media, setAutoplayBlocked);
                }
              })
              .catch(() => {
                setLocalError("The browser could not load this media source.");
                publishMediaState("error");
              });
            return;
          }

          setLocalError("The browser could not load this media source.");
          publishMediaState("error");
        }}
        onLoadedMetadata={publishMediaMetadata}
        playsInline
        ref={(element) => {
          mediaRef.current = element;
        }}
      />
      {autoplayBlocked ? (
        <DirectMediaAutoplayButton
          onStartPlayback={() => {
            const media = mediaRef.current;

            if (media) {
              void playMedia(media, setAutoplayBlocked);
            }
          }}
        />
      ) : null}
      {localError ? (
        <DirectMediaErrorAlert localError={localError} onRetry={handleRetry} />
      ) : null}
      {Element === "video" &&
        poster &&
        !localError &&
        (!decoded || pausedIntro) && (
          <div className="pointer-events-none absolute inset-0 z-10 bg-black">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img className="h-full w-full object-contain" alt="" src={poster} />
            <span className="absolute top-3 left-3 rounded bg-black/70 px-2 py-1 text-xs text-white">
              {decoded ? "Paused" : "Loading..."}
            </span>
          </div>
        )}
    </>
  );
}
