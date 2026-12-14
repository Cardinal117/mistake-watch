import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const root = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../..",
);
const youtubePlayerSource = await readFile(
  path.join(root, "components/room/youtube-media-player.tsx"),
  "utf8",
);
const directPlayerSource = await readFile(
  path.join(root, "components/room/direct-media-player.tsx"),
  "utf8",
);
const liveRoomSource = await readFile(
  path.join(root, "lib/spacetime/use-live-room.ts"),
  "utf8",
);
const uploadedSessionClientSource = await readFile(
  path.join(root, "lib/media/uploaded-room-session-client.ts"),
  "utf8",
);
const spacetimeModuleSource = await readFile(
  path.join(root, "spacetime/src/index.ts"),
  "utf8",
);
const queueCalculationsSource = await readFile(
  path.join(root, "spacetime/src/queue-calculations.ts"),
  "utf8",
);

function sectionBetween(source, start, end) {
  const startIndex = source.indexOf(start);
  const endIndex = source.indexOf(end, startIndex + start.length);

  assert.notEqual(startIndex, -1, `${start} section should exist`);
  assert.notEqual(endIndex, -1, `${end} section should exist`);

  return source.slice(startIndex, endIndex);
}

test("live room autoplay uses the atomic advance reducer", () => {
  const advance = sectionBetween(
    liveRoomSource,
    "async function advanceToNextQueueItem",
    "function moveQueueItem",
  );

  assert.match(advance, /reducers\.advanceQueueItem/);
  assert.match(advance, /reducers\.advanceUploadedQueueItem/);
  assert.match(advance, /const session = snapshot\.session/);
  assert.match(advance, /predictNextQueueItem\(snapshot\)/);
  assert.match(
    advance,
    /expectedActiveQueueItemId:\s*session\.activeQueueItemId/,
  );
  assert.match(
    advance,
    /expectedNextQueueItemId:\s*nextQueueItem\.queueItemId/,
  );
  assert.match(advance, /expectedSourceUrl:\s*session\.sourceUrl/);
  assert.match(advance, /createUploadedPlaybackSessionReference/);
  assert.match(advance, /resolvedSourceUrl/);
  assert.match(
    advance,
    /catch \(error\)[\s\S]*setErrorMessage\([\s\S]*return;/,
  );
  assert.doesNotMatch(advance, /getNextQueueItemIdForMode/);
  assert.doesNotMatch(advance, /reducers\.loadMediaSource/);
  assert.doesNotMatch(advance, /reducers\.playQueueItem/);
  assert.doesNotMatch(advance, /reducers\.setPlaybackState/);
});

test("manual uploaded playback atomically promotes the selected queue item", () => {
  const manualPlay = sectionBetween(
    liveRoomSource,
    "async function playQueueItemNow",
    "async function advanceToNextQueueItem",
  );
  const uploadedReducer = sectionBetween(
    spacetimeModuleSource,
    "export const play_uploaded_queue_item",
    "export const report_media_failure",
  );

  assert.match(manualPlay, /reducers\.playUploadedQueueItem/);
  assert.match(manualPlay, /createUploadedPlaybackSessionReference/);
  assert.match(manualPlay, /resolvedSourceUrl/);
  assert.doesNotMatch(manualPlay, /reducers\.loadMediaSource/);
  assert.match(uploadedSessionClientSource, /\/api\/media\/room-sessions/);
  assert.match(
    uploadedSessionClientSource,
    /payload\.session\.assetId !== input\.assetId/,
  );
  assert.match(
    uploadedSessionClientSource,
    /const session = await createUploadedPlaybackSession\(input\);\s*return createUploadedSessionReference\(session\.id\)/,
  );
  assert.match(uploadedReducer, /getAuthorizedPlaybackActor/);
  assert.match(uploadedReducer, /resolveQueuePlaybackSource/);
  assert.match(uploadedReducer, /commitQueueAdvance/);
  assert.ok(
    uploadedReducer.indexOf("resolveQueuePlaybackSource") <
      uploadedReducer.indexOf("commitQueueAdvance"),
    "uploaded session source must be validated before queue mutation",
  );
});

test("queue advancement consumes one-shot play-next priority", () => {
  const queueCommit = sectionBetween(
    queueCalculationsSource,
    "export function calculateQueueAdvancePatches",
    "return patches;",
  );
  const failureAdvance = sectionBetween(
    spacetimeModuleSource,
    "export const report_media_failure",
    "export const play_queue_item",
  );
  const manualPlay = sectionBetween(
    spacetimeModuleSource,
    "export const play_queue_item",
    "export const move_queue_item",
  );

  assert.match(queueCommit, /is_play_next:\s*false/);
  assert.match(queueCommit, /status:\s*"playing"/);
  assert.match(failureAdvance, /commitQueueAdvance/);
  assert.match(manualPlay, /commitQueueAdvance/);
});

test("manual history navigation preserves a forward item for every source", () => {
  const queueCommit = sectionBetween(
    spacetimeModuleSource,
    "function commitQueueAdvance",
    "function normalizeQueuedPositions",
  );
  const uploadedManualPlay = sectionBetween(
    spacetimeModuleSource,
    "export const play_uploaded_queue_item",
    "export const report_media_failure",
  );
  const standardManualPlay = sectionBetween(
    spacetimeModuleSource,
    "export const play_queue_item",
    "export const move_queue_item",
  );

  assert.match(queueCommit, /options\?\.preserveCurrentAsNext/);
  for (const reducer of [uploadedManualPlay, standardManualPlay]) {
    assert.match(
      reducer,
      /preserveCurrentAsNext:\s*queueItem\.status === "played"/,
    );
  }
});

test("youtube ended event advances before publishing ended when autoplay can continue", () => {
  const ended = sectionBetween(
    youtubePlayerSource,
    "if (event.data === yt.PlayerState.ENDED)",
    "useEffect(() => {",
  );

  assert.match(ended, /queueAutoplayEnabledRef\.current/);
  assert.match(ended, /hasNextQueueItemRef\.current/);
  assert.match(ended, /requestAutoplayAdvance\(\)/);
  assert.match(ended, /publishPlaybackState\("ended"\)/);
  assert.ok(
    ended.indexOf("requestAutoplayAdvance()") <
      ended.indexOf('publishPlaybackState("ended")'),
    "autoplay advance should be requested before falling back to ended",
  );
});

test("youtube ended events survive an active remote-correction window", () => {
  const events = sectionBetween(
    youtubePlayerSource,
    "const handlePlayerStateChange = useCallback",
    "useEffect(() => {",
  );

  assert.match(
    events,
    /applyingRemoteState\.current\s*&&\s*event\.data\s*!==\s*yt\.PlayerState\.ENDED/,
  );
  const publish = sectionBetween(
    youtubePlayerSource,
    "const publishPlaybackState = useCallback",
    "const handlePlayerStateChange = useCallback",
  );
  assert.match(
    publish,
    /applyingRemoteState\.current\s*&&\s*status\s*!==\s*"ended"/,
  );
});

test("youtube sync leaves a locally ended player stopped while authority catches up", () => {
  const sync = sectionBetween(
    youtubePlayerSource,
    "const syncTimer = window.setInterval",
    "return () => window.clearInterval(syncTimer)",
  );

  assert.match(sync, /localState\s*===\s*window\.YT\?\.PlayerState\.ENDED/);
  assert.match(sync, /isCurrentYouTubeEnd/);
  assert.ok(
    sync.indexOf("PlayerState.ENDED") < sync.indexOf("chooseSyncCorrection"),
    "terminal local state must be handled before correction can replay the tail",
  );
});

test("youtube autoplay advance is guarded per active playback key", () => {
  assert.match(youtubePlayerSource, /autoplayAdvanceInFlightKeyRef/);
  assert.match(
    youtubePlayerSource,
    /autoplayAdvanceInFlightKeyRef\.current === activeKey/,
  );
  assert.match(
    youtubePlayerSource,
    /autoplayAdvanceInFlightKeyRef\.current = activeKey/,
  );
  assert.match(
    youtubePlayerSource,
    /autoplayAdvanceInFlightKeyRef\.current !== activePlaybackKey/,
  );
});

test("autoplay in-flight guard expires so stale no-op advances can retry", () => {
  for (const source of [youtubePlayerSource, directPlayerSource]) {
    assert.match(source, /AUTOPLAY_ADVANCE_IN_FLIGHT_TIMEOUT_MS = 6_000/);
    assert.match(source, /const inFlightExpired =/);
    assert.match(
      source,
      /Date\.now\(\) - autoplayAdvanceInFlightAtMsRef\.current/,
    );
    assert.match(
      source,
      /autoplayAdvanceInFlightAtMsRef\.current = Date\.now\(\)/,
    );
  }
});

test("direct media ended event uses atomic advance before publishing ended", () => {
  const ended = sectionBetween(
    directPlayerSource,
    "function handleEnded()",
    "const Element = mode",
  );

  assert.match(ended, /requestAutoplayAdvance\(\)/);
  assert.match(ended, /publishMediaState\("ended"\)/);
  assert.ok(
    ended.indexOf("requestAutoplayAdvance()") <
      ended.indexOf('publishMediaState("ended")'),
    "direct media should advance before falling back to ended",
  );
});

test("passive player pause and buffer events do not publish canonical room state", () => {
  const youtubeEvents = sectionBetween(
    youtubePlayerSource,
    "const handlePlayerStateChange = useCallback",
    "useEffect(() => {",
  );
  const directElement = sectionBetween(
    directPlayerSource,
    "<Element",
    "{autoplayBlocked ?",
  );

  assert.match(youtubeEvents, /yt\.PlayerState\.PAUSED/);
  assert.match(youtubeEvents, /yt\.PlayerState\.BUFFERING/);
  assert.doesNotMatch(youtubeEvents, /publishPlaybackState\("paused"\)/);
  assert.doesNotMatch(youtubeEvents, /publishPlaybackState\("buffering"\)/);
  assert.doesNotMatch(youtubeEvents, /publishPlaybackState\("playing"\)/);
  assert.doesNotMatch(directElement, /onPause=/);
  assert.doesNotMatch(directElement, /onWaiting=/);
  assert.doesNotMatch(directElement, /onSeeked=/);
  assert.doesNotMatch(directElement, /publishMediaState\("paused"\)/);
  assert.doesNotMatch(directElement, /publishMediaState\("buffering"\)/);
  assert.doesNotMatch(directElement, /publishMediaState\("playing"\)/);
});

test("room mode switching preserves canonical playback continuity", () => {
  const clientSwitch = sectionBetween(
    liveRoomSource,
    'async function switchMode(mode: "listen" | "watch")',
    "function setQueueAutoplay",
  );
  const serverSwitch = sectionBetween(
    spacetimeModuleSource,
    "export const update_room_mode",
    "export const set_queue_autoplay",
  );

  assert.doesNotMatch(clientSwitch, /setSnapshot/);
  assert.match(clientSwitch, /await setRoomModeAction/);
  assert.match(clientSwitch, /await reducers\.updateRoomMode/);
  assert.match(clientSwitch, /mode:\s*result\.mode/);
  assert.doesNotMatch(clientSwitch, /positionSeconds:\s*0/);
  assert.doesNotMatch(clientSwitch, /sourceDurationSeconds:\s*(?:0|null)/);
  assert.match(serverSwitch, /\.\.\.authority\.session/);
  assert.match(serverSwitch, /mode:\s*normalizeRoomMode\(mode\)/);
  assert.doesNotMatch(serverSwitch, /position_seconds:\s*0/);
  assert.doesNotMatch(serverSwitch, /source_duration_seconds:\s*(?:0|null)/);
});

test("youtube iframe errors report stale-safe failure decisions to room authority", () => {
  const errorHandler = sectionBetween(
    youtubePlayerSource,
    "onError: (event: YoutubePlayerEvent)",
    "onReady: () =>",
  );

  assert.match(errorHandler, /reportMediaFailureRef\.current\(\{/);
  assert.match(errorHandler, /allowAutoplayAdvance: true/);
  assert.match(errorHandler, /allowAutoplayAdvance: false/);
  assert.doesNotMatch(errorHandler, /requestAutoplayAdvance\(\)/);
});

test("youtube player claims its initial source before the iframe ready callback", () => {
  const playerCreation = sectionBetween(
    youtubePlayerSource,
    "const initialSourceUrl = activeSourceUrlRef.current",
    "  useEffect(() => {",
  );

  assert.match(
    playerCreation,
    /playerSourceUrlRef\.current = initialSourceUrl;/,
  );
  assert.match(playerCreation, /playerVideoIdRef\.current = initialVideoId;/);
  assert.ok(
    playerCreation.indexOf("playerSourceUrlRef.current = initialSourceUrl;") <
      playerCreation.indexOf("new yt.Player"),
    "the initial source should be claimed before YouTube reports ready",
  );
  assert.ok(
    playerCreation.indexOf("playerVideoIdRef.current = initialVideoId;") <
      playerCreation.indexOf("new yt.Player"),
    "the initial video id should be claimed before YouTube reports ready",
  );
});

test("youtube player serializes iframe replacement across room mode layouts", () => {
  assert.match(youtubePlayerSource, /youtubePlayerLifecycle\s*\.acquire/);
  assert.ok(
    youtubePlayerSource.indexOf("youtubePlayerLifecycle") <
      youtubePlayerSource.indexOf("new yt.Player"),
    "the iframe lifecycle lease should be acquired before player creation",
  );
  assert.match(
    youtubePlayerSource,
    /destroyYouTubePlayer\(playerRef\.current\)[\s\S]*lifecycleLease\?\.release\(\)/,
  );
});
