import crypto from "node:crypto";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import {
  buildBrowserMp4FfmpegArgs,
  buildPosterFfmpegArgs,
  isCompletedMediaFile,
  isHdrVideoStream,
  parseSeriesEpisodeMetadata,
  probeMediaFile,
  runFfmpeg,
  selectAudioStream,
  verifyTranscodedMp4,
} from "./lib/media-transcode.mjs";
import {
  formatBytes,
  getPrivateR2Reference,
  getR2Config,
  getSupabaseConfig,
  loadDotEnv,
  supabaseRequest,
  uploadFileToR2Smart,
} from "./lib/r2-cli-helpers.mjs";

loadDotEnv(path.join(process.cwd(), ".env.local"));

const naturalSort = new Intl.Collator("en", { numeric: true, sensitivity: "base" });
const options = parseArgs(process.argv.slice(2));

if (!options.ownerUserId || options.inputs.length === 0) {
  console.error(
    "Usage: node scripts/ingest-local-media-assets.mjs [--owner-id <uuid>] [--folder-id <uuid> | --folder-name <name>] [--audio-lang eng] [--audio-stream <idx>] [--crf 20] [--preset medium] [--audio-bitrate 256k] [--max-upload-mbps <mbps>] [--burn-subtitle <spec>] [--skip-existing] [--keep-local <dir>] [--dry-run] <file-or-dir...>",
  );
  process.exit(1);
}

const supabase = getSupabaseConfig();
const r2 = getR2Config();
const sourceFiles = await collectInputFiles(options.inputs);

if (sourceFiles.length === 0) {
  console.error("No completed video files found in the provided paths.");
  process.exit(1);
}

const folderState = await resolveTargetFolder({
  dryRun: options.dryRun,
  folderId: options.folderId,
  folderName: options.folderName,
  ownerUserId: options.ownerUserId,
  supabase,
});
const existingTitles =
  options.skipExisting && folderState.id
    ? await fetchExistingFolderTitles(supabase, folderState.id)
    : new Set();

console.log(
  `${options.dryRun ? "[DRY RUN] " : ""}Ingesting ${sourceFiles.length} video(s) for owner ${options.ownerUserId} -> folder ${folderState.label}`,
);

let ingestedCount = 0;
let skippedCount = 0;

for (const sourcePath of sourceFiles) {
  const result = await ingestOneFile(sourcePath, folderState, existingTitles);

  if (result === "skipped") {
    skippedCount += 1;
  } else {
    ingestedCount += 1;
  }
}

console.log(
  `\nDone. ${options.dryRun ? "Planned" : "Ingested"}: ${ingestedCount}, Skipped existing: ${skippedCount}.`,
);

async function ingestOneFile(sourcePath, folder, existingSet) {
  const meta = parseSeriesEpisodeMetadata(path.basename(sourcePath));

  if (options.skipExisting && existingSet.has(meta.title.toLowerCase())) {
    console.log(`\n[SKIP existing] ${meta.title} (${path.basename(sourcePath)})`);
    return "skipped";
  }

  const probe = await probeMediaFile(sourcePath);
  const audioChoice = selectAudioStream(probe.streams, {
    preferredLang: options.audioLang,
    streamIndex: options.audioStreamIndex,
  });
  const hdr = isHdrVideoStream(probe.videoStream);
  const assetId = crypto.randomUUID();
  const tempDir = await fsp.mkdtemp(path.join(os.tmpdir(), "mistake-watch-ingest-"));
  const outputPath = path.join(tempDir, `${assetId}.browser.mp4`);
  const posterPath = path.join(tempDir, `${assetId}.jpg`);
  const ffmpegArgs = buildBrowserMp4FfmpegArgs({
    audioBitrate: options.audioBitrate,
    audioLang: options.audioLang,
    audioStreamIndex: options.audioStreamIndex,
    burnSubtitle: options.burnSubtitle,
    crf: options.crf,
    inputPath: sourcePath,
    outputPath,
    preset: options.preset,
    probe,
  });

  try {
    console.log(`\nProcessing: ${meta.title}`);
    console.log(
      `  Season/Episode: ${meta.seasonNumber ?? "-"} / ${meta.episodeNumber ?? "-"} (sortIndex=${meta.sortIndex})`,
    );
    console.log(
      `  Source: ${sourcePath} | ${probe.videoStream?.codec_name ?? "?"} ${probe.videoStream?.pix_fmt ?? "?"} ${probe.videoStream?.width ?? "?"}x${probe.videoStream?.height ?? "?"} | HDR=${hdr ? "yes (tonemap)" : "no"} | duration=${probe.durationSeconds ?? "?"}s`,
    );
    console.log(
      `  Audio: ${audioChoice ? `${audioChoice.audioMapArg} (${audioChoice.stream.codec_name}, ${audioChoice.stream.channels}ch, lang=${audioChoice.stream.tags?.language ?? "?"}) -> AAC stereo 48kHz ${options.audioBitrate}` : "none"}`,
    );

    if (options.dryRun) {
      console.log(`  [DRY RUN] ffmpeg args: ffmpeg ${ffmpegArgs.join(" ")}`);
      return "planned";
    }

    await runFfmpeg(ffmpegArgs);
    const verified = await verifyTranscodedMp4(outputPath);
    console.log(
      `  Verified MP4: ${verified.width}x${verified.height} ${verified.videoCodec}/${verified.audioCodec} ${verified.audioChannels}ch faststart=${verified.faststart} (${formatBytes(verified.fileSizeBytes)})`,
    );

    const processedObjectKey = createProcessedObjectKey({
      assetId,
      fileName: path.basename(sourcePath),
      ownerUserId: options.ownerUserId,
    });

    console.log(
      `  Uploading MP4 -> ${processedObjectKey}${options.maxUploadMbps ? ` (capped <= ${options.maxUploadMbps} Mbps)` : ""}...`,
    );
    await uploadFileToR2Smart({
      config: r2,
      contentType: "video/mp4",
      filePath: outputPath,
      maxUploadBytesPerSec: options.maxUploadBytesPerSec,
      objectKey: processedObjectKey,
    });

    console.log("  Generating & uploading poster...");
    await runFfmpeg(
      buildPosterFfmpegArgs({
        durationSeconds: verified.durationSeconds,
        inputPath: outputPath,
        outputPath: posterPath,
      }),
      { quiet: true },
    );
    const posterObjectKey = createPosterObjectKey({
      assetId,
      ownerUserId: options.ownerUserId,
    });

    await uploadFileToR2Smart({
      config: r2,
      contentType: "image/jpeg",
      filePath: posterPath,
      maxUploadBytesPerSec: options.maxUploadBytesPerSec,
      objectKey: posterObjectKey,
    });

    const processedReference = getPrivateR2Reference(r2.bucket, processedObjectKey);
    const posterReference = getPrivateR2Reference(r2.bucket, posterObjectKey);

    await supabaseRequest(supabase, "media_assets", {
      body: JSON.stringify({
        duration_seconds: verified.durationSeconds,
        episode_number: meta.episodeNumber,
        file_size_bytes: verified.fileSizeBytes,
        folder_id: folder.id,
        id: assetId,
        is_live: false,
        media_kind: "video",
        mime_type: "video/mp4",
        owner_user_id: options.ownerUserId,
        poster_status: "ready",
        processed_object_key: processedObjectKey,
        processing_provider: "local",
        processing_status: "not_required",
        processing_strategy: "direct_ready",
        public_url: processedReference,
        r2_bucket: r2.bucket,
        r2_object_key: processedObjectKey,
        season_number: meta.seasonNumber,
        sort_index: meta.sortIndex,
        source_object_key: null,
        source_type: "r2_object",
        status: "ready",
        thumbnail_object_key: posterObjectKey,
        thumbnail_url: posterReference,
        title: meta.title,
        visibility: "public",
      }),
      headers: {
        "Content-Type": "application/json",
        Prefer: "return=minimal",
      },
      method: "POST",
    });

    if (options.keepLocalDir) {
      await fsp.mkdir(options.keepLocalDir, { recursive: true });
      const safeName = `${meta.title.replace(/[<>:"/\\|?*]+/g, "_")}.mp4`;
      await fsp.copyFile(outputPath, path.join(options.keepLocalDir, safeName));
    }

    console.log(`  Asset ID: ${assetId}`);
    console.log(`  Processed ref: ${processedReference}`);
    console.log(`  Poster ref: ${posterReference}`);
    existingSet.add(meta.title.toLowerCase());
    return "ingested";
  } finally {
    await fsp.rm(tempDir, { force: true, recursive: true }).catch(() => undefined);
  }
}

async function collectInputFiles(inputPaths) {
  const collected = [];

  for (const rawPath of inputPaths) {
    const resolved = path.resolve(rawPath);
    const stat = await fsp.stat(resolved);

    if (stat.isDirectory()) {
      await walkDirectory(resolved, collected);
    } else if (stat.isFile()) {
      if (isCompletedMediaFile(resolved)) {
        collected.push(resolved);
      } else {
        console.warn(`Skipping non-completed/non-video file: ${resolved}`);
      }
    }
  }

  return collected.sort((a, b) => naturalSort.compare(a, b));
}

async function walkDirectory(dir, collected) {
  const entries = await fsp.readdir(dir, { withFileTypes: true });
  entries.sort((a, b) => naturalSort.compare(a.name, b.name));

  for (const entry of entries) {
    const fullPath = path.join(dir, entry.name);

    if (entry.isDirectory()) {
      await walkDirectory(fullPath, collected);
    } else if (entry.isFile()) {
      if (isCompletedMediaFile(fullPath)) {
        collected.push(fullPath);
      } else {
        console.log(`Skipping non-video/incomplete file: ${entry.name}`);
      }
    }
  }
}

async function resolveTargetFolder({
  dryRun,
  folderId,
  folderName,
  ownerUserId,
  supabase,
}) {
  if (folderId) {
    const rows = await supabaseRequest(
      supabase,
      `media_folders?id=eq.${encodeURIComponent(folderId)}&select=id,name`,
    );

    if (!rows[0]) {
      throw new Error(`Target folder not found: ${folderId}`);
    }

    return { id: rows[0].id, label: `${rows[0].name} (${rows[0].id})` };
  }

  if (!folderName) {
    return { id: null, label: "(unfiled)" };
  }

  const ownedFolders = await supabaseRequest(
    supabase,
    `media_folders?owner_user_id=eq.${encodeURIComponent(ownerUserId)}&select=id,name,slug`,
  );
  const slugTarget = slugify(folderName);
  const existing = ownedFolders.find(
    (f) =>
      f.name.trim().toLowerCase() === folderName.trim().toLowerCase() ||
      f.slug === slugTarget,
  );

  if (existing) {
    return { id: existing.id, label: `${existing.name} (${existing.id})` };
  }

  if (dryRun) {
    return { id: null, label: `${folderName} (would create series folder)` };
  }

  const created = await supabaseRequest(supabase, "media_folders", {
    body: JSON.stringify({
      default_sort_direction: "asc",
      default_sort_key: "name",
      folder_type: "series",
      name: folderName.trim(),
      owner_user_id: ownerUserId,
      slug: await findFreeSlug(ownedFolders, slugTarget),
    }),
    headers: {
      "Content-Type": "application/json",
      Prefer: "return=representation",
    },
    method: "POST",
  });

  return {
    id: created[0].id,
    label: `${created[0].name} (${created[0].id}, created)`,
  };
}

async function findFreeSlug(existingFolders, baseSlug) {
  const taken = new Set(existingFolders.map((f) => f.slug));

  if (!taken.has(baseSlug)) return baseSlug;

  for (let i = 2; i <= 50; i += 1) {
    const candidate = `${baseSlug}-${i}`;
    if (!taken.has(candidate)) return candidate;
  }

  return `${baseSlug}-${Date.now()}`;
}

async function fetchExistingFolderTitles(supabase, folderId) {
  const rows = await supabaseRequest(
    supabase,
    `media_assets?folder_id=eq.${encodeURIComponent(folderId)}&select=title`,
  );

  return new Set(rows.map((r) => r.title.trim().toLowerCase()));
}

function createProcessedObjectKey(input) {
  const day = new Date().toISOString().slice(0, 10);
  const baseName = slugify(input.fileName.replace(/\.[^/.]+$/, ""));

  return `media-processed/${input.ownerUserId}/${day}/${input.assetId}-${baseName}.browser.mp4`;
}

function createPosterObjectKey(input) {
  const day = new Date().toISOString().slice(0, 10);

  return `media-posters/${input.ownerUserId}/${day}/${input.assetId}.jpg`;
}

function slugify(value) {
  return (
    value
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 72) || "media"
  );
}

function parseArgs(argv) {
  const inputs = [];
  let ownerUserId = process.env.MEDIA_INGEST_OWNER_USER_ID || null;
  let folderId = process.env.MEDIA_INGEST_FOLDER_ID || null;
  let folderName = process.env.MEDIA_INGEST_FOLDER_NAME || null;
  let audioLang = "eng";
  let audioStreamIndex = null;
  let crf = 20;
  let preset = "medium";
  let audioBitrate = "256k";
  let burnSubtitle = null;
  let skipExisting = false;
  let dryRun = false;
  let keepLocalDir = null;
  let maxUploadMbps = null;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];

    if (arg === "--owner-id") ownerUserId = argv[++i] ?? null;
    else if (arg === "--folder-id") folderId = argv[++i] ?? null;
    else if (arg === "--folder-name") folderName = argv[++i] ?? null;
    else if (arg === "--audio-lang") audioLang = argv[++i] ?? "eng";
    else if (arg === "--audio-stream") audioStreamIndex = Number(argv[++i]);
    else if (arg === "--crf") crf = Number(argv[++i]);
    else if (arg === "--preset") preset = argv[++i] ?? "medium";
    else if (arg === "--audio-bitrate") audioBitrate = argv[++i] ?? "256k";
    else if (arg === "--max-upload-mbps") maxUploadMbps = Number(argv[++i]);
    else if (arg === "--burn-subtitle") burnSubtitle = argv[++i] ?? null;
    else if (arg === "--keep-local") keepLocalDir = argv[++i] ?? null;
    else if (arg === "--skip-existing") skipExisting = true;
    else if (arg === "--dry-run") dryRun = true;
    else if (arg.startsWith("-")) throw new Error(`Unknown flag: ${arg}`);
    else inputs.push(arg);
  }

  const maxUploadBytesPerSec =
    Number.isFinite(maxUploadMbps) && maxUploadMbps > 0
      ? Math.floor((maxUploadMbps * 1_000_000) / 8)
      : null;

  return {
    audioBitrate,
    audioLang,
    audioStreamIndex,
    burnSubtitle,
    crf,
    dryRun,
    folderId,
    folderName,
    inputs,
    keepLocalDir,
    maxUploadBytesPerSec,
    maxUploadMbps: maxUploadBytesPerSec ? maxUploadMbps : null,
    ownerUserId,
    preset,
    skipExisting,
  };
}
