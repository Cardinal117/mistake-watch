import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

import ts from "typescript";

const rootDir = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../..",
);
const tempDir = await mkdtemp(
  path.join(tmpdir(), "mistake-watch-deletion-plan-"),
);
const sourcePath = path.join(rootDir, "lib/media/deletion-plan.ts");
const sourceJs = ts.transpileModule(await readFile(sourcePath, "utf8"), {
  compilerOptions: {
    module: ts.ModuleKind.ES2022,
    target: ts.ScriptTarget.ES2022,
  },
  fileName: sourcePath,
}).outputText;
const modulePath = path.join(tempDir, "deletion-plan.mjs");

await writeFile(modulePath, sourceJs);

const { collectAssetR2ObjectKeys, isRedundantSourceObjectKey } = await import(
  pathToFileURL(modulePath)
);

test.after(async () => {
  await rm(tempDir, { force: true, recursive: true });
});

test("collectAssetR2ObjectKeys collects and deduplicates all 5 object key columns", () => {
  const keys = collectAssetR2ObjectKeys({
    processed_object_key: "media-processed/u/asset.browser.mp4",
    r2_object_key: "media-processed/u/asset.browser.mp4",
    source_object_key: "media/u/raw.mkv",
    thumbnail_object_key: "media-posters/u/asset.jpg",
    waveform_peaks_key: "  media-waveforms/u/asset.json  ",
  });

  assert.deepEqual(keys, [
    "media-processed/u/asset.browser.mp4",
    "media/u/raw.mkv",
    "media-posters/u/asset.jpg",
    "media-waveforms/u/asset.json",
  ]);
});

test("isRedundantSourceObjectKey is true only for ready assets with distinct source key", () => {
  assert.equal(
    isRedundantSourceObjectKey({
      r2_object_key: "media-processed/u/out.mp4",
      source_object_key: "media/u/raw.mkv",
      status: "ready",
    }),
    true,
  );
  assert.equal(
    isRedundantSourceObjectKey({
      r2_object_key: "media/u/direct.mp4",
      source_object_key: "media/u/direct.mp4",
      status: "ready",
    }),
    false,
  );
  assert.equal(
    isRedundantSourceObjectKey({
      r2_object_key: "media/u/raw.mkv",
      source_object_key: "media/u/raw.mkv",
      status: "processing",
    }),
    false,
  );
});
