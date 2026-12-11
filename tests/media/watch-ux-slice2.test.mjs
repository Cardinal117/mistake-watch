import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";

const rootDir = process.cwd();

function loadTsModule(relativePath) {
  const cache = new Map();

  function load(filePath) {
    const abs = path.resolve(filePath);
    if (cache.has(abs)) return cache.get(abs).exports;
    const mod = { exports: {} };
    cache.set(abs, mod);
    const transpiled = ts.transpileModule(readFileSync(abs, "utf8"), {
      compilerOptions: {
        jsx: ts.JsxEmit.ReactJSX,
        module: ts.ModuleKind.CommonJS,
        target: ts.ScriptTarget.ES2022,
      },
      fileName: abs,
    }).outputText;

    vm.runInNewContext(
      transpiled,
      {
        exports: mod.exports,
        module: mod,
        require: (spec) => {
          if (spec === "react" || spec === "lucide-react" || spec === "react/jsx-runtime") {
            return {};
          }
          let resolved = spec.startsWith("@/")
            ? path.join(rootDir, spec.slice(2))
            : path.resolve(path.dirname(abs), spec);
          if (existsSync(resolved + ".ts")) resolved += ".ts";
          else if (existsSync(resolved + ".tsx")) resolved += ".tsx";
          else if (existsSync(path.join(resolved, "index.ts")))
            resolved = path.join(resolved, "index.ts");
          return load(resolved);
        },
      },
      { filename: abs },
    );

    return mod.exports;
  }

  return load(path.join(rootDir, relativePath));
}

const { resolveWatchActiveMedia, resolveWatchPreferenceItem } = loadTsModule(
  "components/room/watch/watch-active-media.ts",
);
const { computeRemainingSeriesEpisodes } = loadTsModule(
  "components/room/watch/browse/watch-series-actions.tsx",
);

test("resolveWatchActiveMedia matches uploaded session playback to queued mw-uploaded-asset items and library posters", () => {
  const assetId = "11111111-2222-3333-4444-555555555555";
  const sessionId = "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee";
  const queueItem = {
    addedBy: "Host",
    duration: "41:00",
    id: "q-1",
    sourceType: "direct",
    sourceUrl: `mw-uploaded-asset:${assetId}`,
    status: "now",
    thumbnailUrl: `/api/media/assets/${assetId}/poster`,
    title: "Arcane S01E01",
  };
  const session = {
    activeQueueItemId: "q-1",
    hostMemberId: "m-1",
    mode: "watch",
    playbackOccurrenceId: "occ-1",
    positionSeconds: 12,
    queueAutoplayEnabled: true,
    roomId: "r-1",
    serverUpdatedMs: Date.now(),
    sourceDurationSeconds: 2460,
    sourceTitle: "Arcane S01E01",
    sourceType: "direct",
    sourceUrl: `mw-uploaded-session:${sessionId}`,
    status: "playing",
  };

  const resolved = resolveWatchActiveMedia({
    items: [queueItem],
    libraryAssets: [],
    resolvedSessionAssetId: assetId,
    session,
  });

  assert.equal(resolved.activeAssetId, assetId);
  assert.equal(resolved.matchedQueueItem?.id, "q-1");
  assert.equal(resolved.thumbnailUrl, `/api/media/assets/${assetId}/poster`);
});

test("resolveWatchActiveMedia and resolveWatchPreferenceItem synthesize poster and Like target for direct-loaded uploaded media", () => {
  const assetId = "11111111-2222-3333-4444-555555555555";
  const sessionId = "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee";
  const libraryAsset = {
    id: assetId,
    thumbnailUrl: `/api/media/assets/${assetId}/poster`,
    title: "Arcane S01E02",
  };
  const session = {
    activeQueueItemId: null,
    hostMemberId: "m-1",
    mode: "watch",
    playbackOccurrenceId: "occ-2",
    positionSeconds: 0,
    queueAutoplayEnabled: true,
    roomId: "r-1",
    serverUpdatedMs: Date.now(),
    sourceDurationSeconds: 2300,
    sourceTitle: "Arcane S01E02",
    sourceType: "direct",
    sourceUrl: `mw-uploaded-session:${sessionId}`,
    status: "playing",
  };

  const resolved = resolveWatchActiveMedia({
    items: [],
    libraryAssets: [libraryAsset],
    resolvedSessionAssetId: assetId,
    session,
  });
  const prefItem = resolveWatchPreferenceItem({
    activeAssetId: resolved.activeAssetId,
    matchedLibraryAsset: resolved.matchedLibraryAsset,
    matchedQueueItem: resolved.matchedQueueItem,
    session,
  });

  assert.equal(resolved.thumbnailUrl, `/api/media/assets/${assetId}/poster`);
  assert.equal(prefItem?.sourceUrl, `mw-uploaded-asset:${assetId}`);
  assert.equal(prefItem?.title, "Arcane S01E02");
});

test("computeRemainingSeriesEpisodes slices after active episode and excludes already-queued items", () => {
  const episodes = [
    {
      id: "e1",
      sourceType: "direct",
      sourceUrl: "mw-uploaded-asset:11111111-1111-1111-1111-111111111111",
      title: "S01E01",
    },
    {
      id: "e2",
      sourceType: "direct",
      sourceUrl: "mw-uploaded-asset:22222222-2222-2222-2222-222222222222",
      title: "S01E02",
    },
    {
      id: "e3",
      sourceType: "direct",
      sourceUrl: "mw-uploaded-asset:33333333-3333-3333-3333-333333333333",
      title: "S01E03",
    },
    {
      id: "e4",
      sourceType: "direct",
      sourceUrl: "mw-uploaded-asset:44444444-4444-4444-4444-444444444444",
      title: "S01E04",
    },
  ];
  const queued = new Set([
    "mw-uploaded-asset:33333333-3333-3333-3333-333333333333",
  ]);

  const remaining = computeRemainingSeriesEpisodes(
    episodes,
    "22222222-2222-2222-2222-222222222222",
    queued,
  );
  assert.deepEqual(
    remaining.map((e) => e.id),
    ["e4"],
  );

  const fromStart = computeRemainingSeriesEpisodes(episodes, null, queued);
  assert.deepEqual(
    fromStart.map((e) => e.id),
    ["e1", "e2", "e4"],
  );
});

test("executeOwnerUploadFile does not block on CloudConvert polling and WatchModeLayout shares library across Manage tab", async () => {
  const executeSource = await readFile(
    path.join(rootDir, "components/room/watch/uploads/execute-owner-upload.ts"),
    "utf8",
  );
  const layoutSource = await readFile(
    path.join(rootDir, "components/room/watch/watch-mode-layout.tsx"),
    "utf8",
  );

  assert.doesNotMatch(executeSource, /pollMediaProcessing/);
  assert.match(layoutSource, /hidden=\{screen !== "manage"\}/);
  assert.match(layoutSource, /<WatchMediaHubDiscovery[\s\S]*library=\{library\}/);
});
