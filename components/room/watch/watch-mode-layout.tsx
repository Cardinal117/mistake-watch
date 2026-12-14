"use client";
import {
  useRoomShellReady,
  useRoomBrandTheme,
} from "@/components/ui/room-loading/hooks";

import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import dynamic from "next/dynamic";
import { ArrowLeft } from "lucide-react";
import { useWatchGestures } from "./use-watch-gestures";
import { useUploadedSessionAssetId } from "@/lib/media/uploaded-room-session-client";
import { useMediaPreferences } from "@/lib/recommendations/use-media-preferences";

import { MediaStage } from "../media-stage";
import { TransportControls } from "../transport-controls";
import type { RoomQueueItem } from "@/lib/rooms";
import type { WatchMediaHubItem, WatchModeLayoutProps } from "./contracts";
import { getQueueItems } from "./presentation";
import { useMediaLibrary } from "./media-hub/use-media-library";
import { WatchBrowser } from "./browse/watch-browser";
import { WatchQueueRail } from "./watch-queue-rail";
import { WatchArtworkBackdrop } from "./watch-artwork-backdrop";
import { WatchMiniQueue } from "./watch-mini-queue";
import { WatchMobileNav, WatchViewBar } from "./watch-view-bar";
import { WatchRoomHeader } from "./watch-room-header";
import {
  resolveWatchActiveMedia,
  resolveWatchPreferenceItem,
} from "./watch-active-media";
import {
  WatchDockFrame,
  WatchMinimizedBar,
  WatchPlayingDetails,
  WatchUpNextPreview,
} from "./watch-player-chrome";
import { useWatchViewport } from "./use-watch-viewport";
import { useWatchDockBounds } from "./use-watch-dock-bounds";
import { useWatchDock } from "./use-watch-dock";
import type { WatchHomeView, WatchWorkspace } from "./watch-navigation";
import { ListenAmbientBackdrop } from "../listen/theme/listen-theme";
import { useWatchTheme } from "./use-watch-theme";
import {
  useWatchFullscreen,
  WatchFullscreenContext,
} from "./use-watch-fullscreen";
import "./watch-room.css";
import "./watch-browse-layout.css";
import "./watch-fullscreen.css";
import "./watch-product-polish.css";
import "./watch-navigation.css";

function WatchPanelLoading() {
  return (
    <div className="watch-workspace-content" role="status">
      Loading panel…
    </div>
  );
}
const WatchWorkspaces = dynamic(
  () => import("./watch-workspaces").then((m) => m.WatchWorkspaces),
  { loading: WatchPanelLoading },
);
const WatchMediaHubDiscovery = dynamic(
  () =>
    import("./media-hub/watch-media-hub").then((m) => m.WatchMediaHubDiscovery),
  { loading: WatchPanelLoading },
);
export function WatchModeLayout({
  account,
  accountNotice,
  liveRoom,
  room,
  stageRef,
}: WatchModeLayoutProps) {
  const [screen, setScreen] = useState<WatchWorkspace>("home");
  const [homeView, setHomeView] = useState<WatchHomeView>("browse");
  const [cinemaRequested, setCinema] = useState(false);
  const [floating, setFloating] = useState(false);
  const [selected, setSelected] = useState<WatchMediaHubItem | null>(null);
  const [searchQuery, setSearchQuery] = useState("");
  const [cinemaReturn, setCinemaReturn] = useState<WatchWorkspace>("home");
  const [minimizedSource, setMinimizedSource] = useState<string | null>(null);
  const [manageMounted, setManageMounted] = useState(false);
  const restoreFocus = useRef<HTMLElement | null>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const {
    active: fullscreenActive,
    error: fullscreenError,
    playerRef: fullscreenPlayerRef,
    reveal: revealFullscreen,
    hide,
    roomControls,
    toggleRoomControls,
    shown: fullscreenShown,
    toggle: toggleFullscreen,
  } = useWatchFullscreen(
    liveRoom.snapshot.session?.status === "playing",
    liveRoom.snapshot.session?.sourceType,
  );
  const shellRef = useWatchDockBounds();
  const dock = useWatchDock(shellRef);
  useRoomShellReady(
    room.id,
    "watch",
    liveRoom.presentationReadiness?.epoch ?? 0,
  );
  const viewport = useWatchViewport();
  const library = useMediaLibrary();
  const preferences = useMediaPreferences({
    roomId: room.id,
    identityKey: `${account.status === "signed-in" ? account.id : "guest"}:${room.currentMember?.id ?? "none"}`,
    allowUploaded: library.libraryAccess?.canAccessUploadedCatalogue === true,
  });
  const items = useMemo(() => getQueueItems(liveRoom, room), [liveRoom, room]);
  const { style: themeStyle, artwork } = useWatchTheme(
    liveRoom,
    items,
    library.assets,
  );
  useRoomBrandTheme(room.id, themeStyle);
  const upcoming = items.filter((i) => i.status === "queued");
  const connected = liveRoom.connectionStatus === "connected";
  const isOwner =
    account.status === "signed-in" &&
    account.role === "owner" &&
    account.accountStatus === "active";
  const hasSource = Boolean(liveRoom.snapshot.session?.sourceUrl);
  const cinema =
    hasSource && (cinemaRequested || (viewport.desktop && screen === "queue"));
  // Only a resolved denial changes the default source surface. Loading and errors
  // remain in the catalogue so its status and retry action stay available.
  const catalogueDenied =
    !library.assetLoading &&
    !library.assetError &&
    library.libraryAccess?.canAccessUploadedCatalogue === false;
  const workspace = screen === "home" && catalogueDenied ? "add" : screen;
  const visibleHome = hasSource ? homeView : "browse";
  const paused = liveRoom.snapshot.session?.status === "paused";
  const canMinimizeWhilePlaying =
    account.status === "signed-in" &&
    account.accountStatus === "active" &&
    account.canUseCompactPlayback === true;
  const sourceUrl = liveRoom.snapshot.session?.sourceUrl ?? "";
  const resolvedSessionAssetId = useUploadedSessionAssetId(sourceUrl);
  const activeMedia = resolveWatchActiveMedia<RoomQueueItem>({
    items,
    libraryAssets: library.assets,
    resolvedSessionAssetId,
    session: liveRoom.snapshot.session,
  });
  const activeItem = activeMedia.matchedQueueItem;
  const preferenceItem = resolveWatchPreferenceItem({
    activeAssetId: activeMedia.activeAssetId,
    matchedLibraryAsset: activeMedia.matchedLibraryAsset,
    matchedQueueItem: activeItem,
    session: liveRoom.snapshot.session,
  });
  const docked =
    hasSource && !cinema && (screen !== "home" || visibleHome === "browse");

  const minimized =
    docked &&
    (paused || canMinimizeWhilePlaying) &&
    minimizedSource === sourceUrl;

  useEffect(() => {
    // Each workspace starts at its heading; the catalogue owns its own preserved scroll.
    contentRef.current?.scrollTo({ top: 0, left: 0 });
  }, [screen]);

  function navigate(next: WatchWorkspace) {
    if (next === "manage" && isOwner) {
      setManageMounted(true);
    }
    setScreen(next);
    setCinema(false);
    setFloating(false);
    setMinimizedSource(null);
    if (next === "home") setHomeView(hasSource ? "watch" : "browse");
    requestAnimationFrame(() =>
      (next === "home" && hasSource
        ? stageRef.current
        : contentRef.current
      )?.focus(),
    );
  }
  const browse = useCallback(() => {
    setScreen("home");
    setHomeView("browse");
    setCinema(false);
    setFloating(false);
    setMinimizedSource(null);
  }, []);
  function openCinema() {
    setMinimizedSource(null);
    setCinemaReturn(viewport.desktop && screen === "queue" ? "home" : screen);
    restoreFocus.current = document.activeElement as HTMLElement;
    setCinema(true);
    setFloating(false);
    setScreen("home");
  }
  const backToBrowse = useCallback(() => {
    if (
      cinemaReturn === "home" ||
      (viewport.desktop && cinemaReturn === "queue")
    )
      browse();
    else {
      setScreen(cinemaReturn);
      setCinema(false);
    }
    requestAnimationFrame(() => restoreFocus.current?.focus());
  }, [browse, cinemaReturn, viewport.desktop]);
  // Install against the committed view before the next keyboard event, including
  // a fast Escape immediately after the dock's Cinema button is activated.
  useLayoutEffect(() => {
    function escape(event: KeyboardEvent) {
      if (
        event.key !== "Escape" ||
        document.querySelector('[aria-modal="true"]')
      )
        return;
      if (fullscreenActive) return;
      if (cinema) backToBrowse();
      else if (minimizedSource) setMinimizedSource(null);
    }
    window.addEventListener("keydown", escape);
    return () => window.removeEventListener("keydown", escape);
  }, [backToBrowse, cinema, fullscreenActive, minimizedSource]);

  const youtube = liveRoom.snapshot.session?.sourceType === "youtube";
  const gestures = useWatchGestures({
    playerRef: fullscreenPlayerRef,
    cinema,
    fullscreen: fullscreenActive,
    sourceUrl,
    openCinema,
    browse,
    toggleFullscreen,
    liveRoom,
  });
  const fullscreenContextValue = useMemo(
    () => ({ active: fullscreenActive, toggle: toggleFullscreen }),
    [fullscreenActive, toggleFullscreen],
  );

  return (
    <WatchFullscreenContext.Provider value={fullscreenContextValue}>
      <div
        className="watch-redesign"
        ref={shellRef}
        style={{ ...themeStyle, ...viewport.style }}
        data-short={viewport.short}
        data-cinema={cinema && hasSource}
        data-floating={floating}
        data-screen={screen}
        data-home={visibleHome}
        data-has-source={hasSource}
        data-docked={docked}
        data-provider={liveRoom.snapshot.session?.sourceType}
        data-minimized={minimized}
        data-anchor={dock.anchor}
        data-dragging={dock.dragging}
      >
        <div className="watch-ambient" aria-hidden="true">
          <ListenAmbientBackdrop mode="static-artwork" />
          <WatchArtworkBackdrop src={artwork} />
          <div className="watch-ambient-wash" />
        </div>
        <WatchRoomHeader
          account={account}
          room={room}
          liveRoom={liveRoom}
          navigate={navigate}
          themeStyle={themeStyle}
        />
        <WatchViewBar
          hasSource={hasSource}
          cinema={cinema}
          catalogueDenied={catalogueDenied}
          workspace={workspace}
          queueCount={upcoming.length}
          searchQuery={searchQuery}
          setSearchQuery={(value) => {
            setSelected(null);
            setSearchQuery(value);
          }}
          browse={() => {
            setSelected(null);
            browse();
          }}
          openCinema={openCinema}
          navigate={navigate}
        />
        <main className="watch-main">
          <section
            className="watch-player"
            hidden={!hasSource}
            aria-label="Watch stage"
            ref={fullscreenPlayerRef}
            data-watch-fullscreen
            data-provider={liveRoom.snapshot.session?.sourceType}
            data-controls-visible={fullscreenShown || (youtube && roomControls)}
            data-room-controls={youtube && roomControls}
            onPointerLeave={hide}
            onPointerMove={revealFullscreen}
            onPointerDown={revealFullscreen}
            onFocusCapture={revealFullscreen}
          >
            {fullscreenActive && (
              <div className="watch-fullscreen-top">
                <span>{liveRoom.snapshot.session?.sourceTitle}</span>
                {youtube && (
                  <button
                    aria-expanded={roomControls}
                    onClick={toggleRoomControls}
                  >
                    Room controls
                  </button>
                )}
                <button onClick={toggleFullscreen}>Exit fullscreen</button>
              </div>
            )}
            <WatchMinimizedBar
              dock={dock}
              minimized={minimized}
              onRestore={() => setMinimizedSource(null)}
              paused={paused}
              thumbnailUrl={activeMedia.thumbnailUrl}
              title={liveRoom.snapshot.session?.sourceTitle ?? "Paused media"}
            />
            <WatchDockFrame
              canMinimizeWhilePlaying={canMinimizeWhilePlaying}
              dock={dock}
              floating={floating}
              onMinimize={() => setMinimizedSource(sourceUrl)}
              onOpenCinema={openCinema}
              onToggleFloat={() => {
                setFloating(!floating);
                setMinimizedSource(null);
              }}
              paused={paused}
            />
            <div
              className="watch-viewport room-stage-mode-panel"
              data-mode="watch"
              ref={stageRef}
              {...gestures}
              tabIndex={-1}
            >
              <MediaStage
                liveRoom={liveRoom}
                poster={activeMedia.thumbnailUrl ?? undefined}
                room={room}
                showYouTubeControls={true}
              />
            </div>
            <TransportControls
              liveRoom={liveRoom}
              room={room}
              presentation="watch"
            />
            <WatchPlayingDetails
              activeItem={activeItem}
              preferenceItem={preferenceItem}
              preferences={preferences}
              sourceTitle={liveRoom.snapshot.session?.sourceTitle}
              sourceType={liveRoom.snapshot.session?.sourceType}
              sourceUrl={sourceUrl}
            />
            {fullscreenError && (
              <p className="watch-fullscreen-error" role="alert">
                {fullscreenError}
              </p>
            )}
            {!cinema && (
              <WatchUpNextPreview onNavigate={navigate} upcoming={upcoming} />
            )}
          </section>
          <div className="watch-content" ref={contentRef} tabIndex={-1}>
            <div className="watch-home-content" hidden={workspace !== "home"}>
              <WatchBrowser
                selected={selected}
                setSelected={setSelected}
                activeAssetId={activeMedia.activeAssetId}
                library={library}
                items={items}
                liveRoom={liveRoom}
                roomId={room.id}
                preferences={preferences}
                onPlay={openCinema}
                onAdd={() => navigate("add")}
                onManage={() => navigate("manage")}
                isOwner={isOwner}
                searchQuery={searchQuery}
                onSearchQueryChange={setSearchQuery}
              />
            </div>
            {workspace !== "home" &&
              workspace !== "manage" &&
              !(viewport.desktop && hasSource && workspace === "queue") && (
                <WatchWorkspaces
                  screen={workspace}
                  catalogueAvailable={!catalogueDenied}
                  room={room}
                  liveRoom={liveRoom}
                  account={account}
                  accountNotice={accountNotice}
                  items={items}
                  onClose={browse}
                  onManage={() => navigate("manage")}
                />
              )}
            {(manageMounted || (screen === "manage" && isOwner)) && isOwner && (
              <div
                className="watch-workspace-content"
                hidden={screen !== "manage"}
              >
                <button
                  className="room-settings-back"
                  onClick={() => navigate("more")}
                >
                  <ArrowLeft aria-hidden />
                  Back to settings
                </button>
                <h2 className="watch-page-title">Manage library</h2>
                <WatchMediaHubDiscovery
                  initialTab="uploads"
                  isOwner
                  items={items}
                  library={library}
                  roomId={room.id}
                  canAddQueue={liveRoom.canAddQueue && connected}
                  canLoadSource={liveRoom.canManageAuthority && connected}
                  canManageQueue={liveRoom.canManageQueue && connected}
                  onAddQueueItem={liveRoom.addQueueItem}
                  onLoadSource={liveRoom.loadMediaSource}
                  onPlayQueueItem={liveRoom.playQueueItemNow}
                  onPlayNext={(id) =>
                    liveRoom.setQueueItemPriority(id, { isPlayNext: true })
                  }
                />
              </div>
            )}
          </div>
          {viewport.desktop && hasSource && (screen === "home" || cinema) && (
            <aside
              className="watch-side-rail"
              aria-label="Room sidebar"
              hidden={!hasSource || (screen !== "home" && !cinema)}
            >
              {cinema ? (
                <WatchMiniQueue
                  items={items}
                  liveRoom={liveRoom}
                  roomId={room.id}
                />
              ) : (
                <WatchQueueRail
                  items={items}
                  liveRoom={liveRoom}
                  onOpenQueue={() => {
                    openCinema();
                    requestAnimationFrame(() =>
                      document
                        .querySelector<HTMLElement>(
                          ".watch-mini-queue-search input",
                        )
                        ?.focus(),
                    );
                  }}
                />
              )}
            </aside>
          )}
        </main>
        {liveRoom.errorMessage && (
          <div className="watch-room-error" role="alert">
            {liveRoom.errorMessage}
          </div>
        )}
        <WatchMobileNav screen={screen} navigate={navigate} />
      </div>
    </WatchFullscreenContext.Provider>
  );
}
