import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import {
  buildPosterFfmpegArgs,
  probeMediaFile,
  runFfmpeg,
} from "./lib/media-transcode.mjs";
import {
  getPrivateR2Reference,
  getR2Config,
  getSupabaseConfig,
  loadDotEnv,
  signR2Url,
  supabaseRequest,
  uploadFileToR2Smart,
} from "./lib/r2-cli-helpers.mjs";

loadDotEnv(path.join(process.cwd(), ".env.local"));

const supabase = getSupabaseConfig();
const r2 = getR2Config();
const assets = await fetchMissingPosterAssets();

if (assets.length === 0) {
  console.log("No ready media assets need poster backfill.");
  process.exit(0);
}

console.log(`Backfilling ${assets.length} poster thumbnail(s).`);

let completed = 0;

for (const asset of assets) {
  const tempFile = path.join(
    os.tmpdir(),
    `mistake-watch-poster-${asset.id}.jpg`,
  );

  try {
    console.log(`- ${asset.title}`);
    const sourceObjectKey = asset.processed_object_key || asset.r2_object_key;

    if (!sourceObjectKey) {
      throw new Error("Media asset has no playable object key.");
    }

    const sourceUrl = signR2Url({
      config: r2,
      expiresSeconds: 60 * 60,
      method: "GET",
      objectKey: sourceObjectKey,
    });
    const probe = await probeMediaFile(sourceUrl).catch(() => ({
      durationSeconds: asset.duration_seconds ?? null,
    }));

    await runFfmpeg(
      buildPosterFfmpegArgs({
        durationSeconds: probe.durationSeconds ?? asset.duration_seconds,
        inputPath: sourceUrl,
        outputPath: tempFile,
      }),
      { quiet: true },
    );

    const objectKey = createPosterObjectKey(asset);

    await uploadFileToR2Smart({
      config: r2,
      contentType: "image/jpeg",
      filePath: tempFile,
      objectKey,
    });

    const thumbnailReference = getPrivateR2Reference(r2.bucket, objectKey);

    await supabaseRequest(
      supabase,
      `media_assets?id=eq.${encodeURIComponent(asset.id)}`,
      {
        body: JSON.stringify({
          poster_status: "ready",
          thumbnail_object_key: objectKey,
          thumbnail_url: thumbnailReference,
        }),
        headers: {
          "Content-Type": "application/json",
          Prefer: "return=minimal",
        },
        method: "PATCH",
      },
    );

    completed += 1;
    console.log(`  ready: ${objectKey}`);
  } catch (error) {
    await supabaseRequest(
      supabase,
      `media_assets?id=eq.${encodeURIComponent(asset.id)}`,
      {
        body: JSON.stringify({ poster_status: "failed" }),
        headers: {
          "Content-Type": "application/json",
          Prefer: "return=minimal",
        },
        method: "PATCH",
      },
    ).catch(() => undefined);
    console.error(
      `  failed: ${error instanceof Error ? error.message : String(error)}`,
    );
  } finally {
    await fsp.rm(tempFile, { force: true }).catch(() => undefined);
  }
}

console.log(`Poster backfill complete: ${completed}/${assets.length} updated.`);

async function fetchMissingPosterAssets() {
  const query = new URLSearchParams({
    or: "(thumbnail_url.is.null,poster_status.eq.failed)",
    order: "created_at.asc",
    select:
      "id,title,owner_user_id,duration_seconds,processed_object_key,r2_object_key",
    status: "eq.ready",
  });

  return supabaseRequest(supabase, `media_assets?${query}`);
}

function createPosterObjectKey(asset) {
  const day = new Date().toISOString().slice(0, 10);

  return `media-posters/${asset.owner_user_id}/${day}/${asset.id}.jpg`;
}
