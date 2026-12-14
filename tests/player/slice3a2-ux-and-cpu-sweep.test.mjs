import assert from "node:assert/strict";
import { access, readFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";

const repoRoot = path.resolve(import.meta.dirname, "..", "..");

async function read(relativePath) {
  return readFile(path.join(repoRoot, relativePath), "utf8");
}

test("Listen fullscreen forwards stageRef to Now Playing artwork container", async () => {
  const [experience, listenLayout, nowPlaying] = await Promise.all([
    read("components/room/room-experience.tsx"),
    read("components/room/listen/listen-mode-layout.tsx"),
    read("components/room/listen/now-playing/now-playing-panel.tsx"),
  ]);

  assert.match(experience, /<ListenModeLayout[\s\S]*stageRef=\{stageRef\}/);
  assert.match(listenLayout, /<ListenNowPlayingPanel[\s\S]*stageRef=\{stageRef\}/);
  assert.match(nowPlaying, /ref=\{stageRef\}/);
});

test("Listen TV shortcut ignores modifier chords (Ctrl+T / Cmd+T / Alt+T)", async () => {
  const source = await read("components/room/listen/listen-mode-layout.tsx");

  assert.match(
    source,
    /!event\.ctrlKey\s*&&\s*!event\.metaKey\s*&&\s*!event\.altKey\s*&&\s*event\.key\.toLowerCase\(\)\s*===\s*"t"/,
  );
});

test("Listen TV mode fixes Autoplay label, fullscreen exit toggle, mute button, and backdrop pointer-events", async () => {
  const tvSource = await read("components/room/listen/tv/tv-mode-layout.tsx");
  const nowPlayingSource = await read(
    "components/room/listen/now-playing/now-playing-panel.tsx",
  );

  assert.doesNotMatch(tvSource, />\s*Repeat\s*</);
  assert.match(tvSource, /Autoplay/);
  assert.match(tvSource, /document\.fullscreenElement/);
  assert.match(tvSource, /document\.exitFullscreen\(\)/);
  assert.match(tvSource, /pointer-events-none/);
  assert.match(tvSource, /Mute audio/);
  assert.match(nowPlayingSource, /Mute audio/);
});

test("Listen QueueDrawer gates play action on canControlPlayback rather than canManageQueue", async () => {
  const [listenLayout, drawer] = await Promise.all([
    read("components/room/listen/listen-mode-layout.tsx"),
    read("components/room/listen/queue/queue-drawer.tsx"),
  ]);

  assert.match(listenLayout, /canControlPlayback=\{canControl\}/);
  assert.match(
    drawer,
    /playDisabled\s*=\s*!\(canControlPlayback\s*\?\?\s*canManageQueue\)\s*\|\|\s*!isConnected/,
  );
});

test("Personal room settings hide Invite heading and Watch keeps its mode switch and Now Playing navigation", async () => {
  const [settings, watchHeader, watchLayout, viewBar] = await Promise.all([
    read("components/room/shared/room-settings.tsx"),
    read("components/room/watch/watch-room-header.tsx"),
    read("components/room/watch/watch-mode-layout.tsx"),
    read("components/room/watch/watch-view-bar.tsx"),
  ]);

  assert.match(
    settings,
    /room\.kind !== "personal"[\s\S]*Invite people[\s\S]*<InviteActions/,
  );
  assert.match(watchHeader, /<ModeSwitcher/);
  assert.match(watchHeader, /<LogOut/);
  assert.match(watchLayout, /<WatchViewBar/);
  assert.match(viewBar, /Now Playing/);
  assert.doesNotMatch(watchLayout, /<ModeSwitcher/);
  assert.doesNotMatch(watchHeader, /TV Mode/);
});

test("DESIGN.md fonts Geist and JetBrains Mono are loaded and wired into @theme", async () => {
  const [layout, globals] = await Promise.all([
    read("app/layout.tsx"),
    read("app/globals.css"),
  ]);

  assert.match(layout, /Geist/);
  assert.match(layout, /JetBrains_Mono/);
  assert.match(layout, /--font-geist-sans/);
  assert.match(layout, /--font-geist-mono/);
  assert.match(globals, /var\(--font-geist-sans\)/);
  assert.match(globals, /var\(--font-geist-mono\)/);
});

test("DashboardNav removes dead links, search, and inert bell; modals dismiss on Escape", async () => {
  const [nav, firstRun, accountPanel] = await Promise.all([
    read("components/dashboard/dashboard-nav.tsx"),
    read("components/dashboard/first-run-guide.tsx"),
    read("components/account/account-command-panel.tsx"),
  ]);

  assert.doesNotMatch(nav, /href="#"/);
  assert.doesNotMatch(nav, /<Bell\b/);
  assert.match(firstRun, /event\.key === "Escape"/);
  assert.match(accountPanel, /event\.key === "Escape"/);
  assert.doesNotMatch(accountPanel, /Foundation ready/);
});

test("TransportControls dead code is purged and orphaned room components are removed", async () => {
  const transport = await read("components/room/transport-controls.tsx");
  const lines = transport.split(/\r?\n/).length;

  assert.ok(lines < 250, `Expected compact transport-controls.tsx, got ${lines} lines`);
  assert.match(transport, /isClockActive/);

  for (const orphan of [
    "components/room/room-navigation-panel.tsx",
    "components/room/source-input.tsx",
    "components/room/youtube-room-stage.tsx",
  ]) {
    await assert.rejects(access(path.join(repoRoot, orphan)));
  }
});

test("Heavy subtrees are memoized and WatchModeLayout uses explicit useLayoutEffect deps", async () => {
  const [drawer, discovery, watchBrowser, watchLayout] = await Promise.all([
    read("components/room/listen/queue/queue-drawer.tsx"),
    read("components/room/listen/discovery/discovery-panel.tsx"),
    read("components/room/watch/browse/watch-browser.tsx"),
    read("components/room/watch/watch-mode-layout.tsx"),
  ]);

  assert.match(drawer, /export const ListenQueueDrawer = memo\(/);
  assert.match(discovery, /export const ListenDiscoveryPanel = memo\(/);
  assert.match(watchBrowser, /export const WatchBrowser = memo\(/);
  assert.match(
    watchLayout,
    /useLayoutEffect\([\s\S]*\[backToBrowse, cinema, fullscreenActive, minimizedSource\]/,
  );
});
