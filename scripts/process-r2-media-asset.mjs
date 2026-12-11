import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import {
  buildBrowserMp4FfmpegArgs,
  buildPosterFfmpegArgs,
  probeMediaFile,
  runFfmpeg,
  verifyTranscodedMp4,
} from "./lib/media-transcode.mjs";
import {
  deleteR2Object,
  formatBytes,
  getPrivateR2Reference,
  getR2Config,
  getSupabaseConfig,
  loadDotEnv,
  signR2Url,
  supabaseRequest,
  uploadFileToR2Smart,
} from "./lib/r2-cli-helpers.mjs";

loadDotEnv(path.join(process.cwd(), ".env.local"));

const assetId = process.argv[2];

if (!assetId) {
  console.error("Usage: node scripts/process-r2-media-asset.mjs <asset-id>");
  process.exit(1);
}

const supabase = getSupabaseConfig();
const r2 = getR2Config();
const assetRows = await supabaseRequest(
  supabase,
  `media_assets?id=eq.${encodeURIComponent(assetId)}&select=id,title,owner_user_id,r2_object_key,source_object_key,processed_object_key`,
);
const asset = assetRows[0];

if (!asset) {
  throw new Error(`Media asset not found: ${assetId}`);
}

const sourceObjectKey = asset.source_object_key || asset.r2_object_key;

if (!sourceObjectKey) {
  throw new Error("Media asset has no source object key.");
}

const tempDir = await fsp.mkdtemp(path.join(os.tmpdir(), "mistake-watch-process-"));
const outputPath = path.join(tempDir, `${asset.id}.browser.mp4`);
const posterPath = path.join(tempDir, `${asset.id}.jpg`);

try {
  console.log(`Processing: ${asset.title} (${asset.id})`);
  console.log(`Source object: ${sourceObjectKey}`);

  const sourceUrl = signR2Url({
    config: r2,
    expiresSeconds: 2 * 60 * 60,
    method: "GET",
    objectKey: sourceObjectKey,
  });
  const probe = await probeMediaFile(sourceUrl);
  const ffmpegArgs = buildBrowserMp4FfmpegArgs({
    inputPath: sourceUrl,
    outputPath,
    probe,
  });

  await runFfmpeg(ffmpegArgs);
  const verified = await verifyTranscodedMp4(outputPath);
  const processedObjectKey = createProcessedObjectKey(asset);

  console.log(
    `Uploading processed MP4 (${formatBytes(verified.fileSizeBytes)}) -> ${processedObjectKey}...`,
  );
  await uploadFileToR2Smart({
    config: r2,
    contentType: "video/mp4",
    filePath: outputPath,
    objectKey: processedObjectKey,
  });

  console.log("Generating poster...");
  await runFfmpeg(
    buildPosterFfmpegArgs({
      durationSeconds: verified.durationSeconds,
      inputPath: outputPath,
      outputPath: posterPath,
    }),
    { quiet: true },
  );
  const posterObjectKey = createPosterObjectKey(asset);

  await uploadFileToR2Smart({
    config: r2,
    contentType: "image/jpeg",
    filePath: posterPath,
    objectKey: posterObjectKey,
  });

  const processedReference = getPrivateR2Reference(r2.bucket, processedObjectKey);
  const posterReference = getPrivateR2Reference(r2.bucket, posterObjectKey);

  await supabaseRequest(
    supabase,
    `media_assets?id=eq.${encodeURIComponent(asset.id)}`,
    {
      body: JSON.stringify({
        duration_seconds: verified.durationSeconds,
        file_size_bytes: verified.fileSizeBytes,
        mime_type: "video/mp4",
        poster_status: "ready",
        processed_object_key: processedObjectKey,
        processing_provider: "local",
        processing_status: "not_required",
        processing_strategy: "direct_ready",
        public_url: processedReference,
        r2_object_key: processedObjectKey,
        source_object_key: null,
        status: "ready",
        thumbnail_object_key: posterObjectKey,
        thumbnail_url: posterReference,
      }),
      headers: {
        "Content-Type": "application/json",
        Prefer: "return=minimal",
      },
      method: "PATCH",
    },
  );

  if (
    asset.source_object_key &&
    asset.source_object_key !== processedObjectKey
  ) {
    await deleteR2Object(r2, asset.source_object_key).catch(() => undefined);
  }

  console.log(`Processed object: ${processedObjectKey}`);
  console.log(`Poster object: ${posterObjectKey}`);
  console.log("Asset repaired.");
} finally {
  await fsp.rm(tempDir, { force: true, recursive: true }).catch(() => undefined);
}

function createProcessedObjectKey(row) {
  const sourceKey =
    row.r2_object_key || `media/${row.owner_user_id}/${row.id}.mp4`;
  const base = sourceKey
    .replace(/^media\//, "media-processed/")
    .replace(/(?:\.browser)?\.[^/.]+$/, "");

  return `${base}.browser.mp4`;
}

function createPosterObjectKey(row) {
  const day = new Date().toISOString().slice(0, 10);

  return `media-posters/${row.owner_user_id}/${day}/${row.id}.jpg`;
}
