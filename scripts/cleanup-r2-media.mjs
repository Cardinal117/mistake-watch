import path from "node:path";

import {
  abortMultipartUpload,
  deleteR2Object,
  formatBytes,
  getR2Config,
  getSupabaseConfig,
  headR2Object,
  listAllR2Objects,
  loadDotEnv,
  supabaseRequest,
} from "./lib/r2-cli-helpers.mjs";

loadDotEnv(path.join(process.cwd(), ".env.local"));

const flags = new Set(process.argv.slice(2));
const apply = flags.has("--apply");
const cleanStaleUploads = flags.has("--clean-stale-uploads");

for (const flag of flags) {
  if (flag !== "--apply" && flag !== "--clean-stale-uploads") {
    console.error(`Unknown flag: ${flag}`);
    console.error(
      "Usage: node scripts/cleanup-r2-media.mjs [--apply] [--clean-stale-uploads]",
    );
    process.exit(1);
  }
}

const supabase = getSupabaseConfig();
const r2 = getR2Config();
const [assets, uploadSessions, r2Objects] = await Promise.all([
  supabaseRequest(
    supabase,
    "media_assets?select=id,title,status,file_size_bytes,r2_object_key,source_object_key,processed_object_key,thumbnail_object_key,waveform_peaks_key&limit=5000",
  ),
  supabaseRequest(
    supabase,
    "media_upload_sessions?select=id,object_key,multipart_upload_id,status,expires_at,resumable_until,original_filename,upload_mode,created_at&limit=5000",
  ),
  listAllR2Objects(r2),
]);

const r2SizeByKey = new Map(r2Objects.map((obj) => [obj.key, obj.size]));
const totalBucketBytes = r2Objects.reduce((sum, obj) => sum + obj.size, 0);

console.log(
  `${apply ? "[APPLY] " : "[DRY RUN] "}R2 bucket "${r2.bucket}": ${r2Objects.length} objects (${formatBytes(totalBucketBytes)}), ${assets.length} media_assets rows.`,
);

const redundantCandidates = assets.filter(
  (asset) =>
    asset.status === "ready" &&
    asset.r2_object_key &&
    asset.source_object_key &&
    asset.source_object_key !== asset.r2_object_key,
);

const keyRefCount = new Map();

for (const asset of assets) {
  for (const key of [
    asset.r2_object_key,
    asset.source_object_key,
    asset.processed_object_key,
    asset.thumbnail_object_key,
    asset.waveform_peaks_key,
  ]) {
    if (typeof key === "string" && key.trim()) {
      keyRefCount.set(key.trim(), (keyRefCount.get(key.trim()) ?? 0) + 1);
    }
  }
}

const verifiedRedundant = [];
const blockedRedundant = [];

for (const asset of redundantCandidates) {
  const head = await headR2Object(r2, asset.r2_object_key);

  if (!head.exists || !head.contentLength || head.contentLength <= 0) {
    blockedRedundant.push({
      asset,
      reason: head.exists ? "playable object has 0 bytes" : "playable object missing in R2",
    });
    continue;
  }

  const sharedSource = (keyRefCount.get(asset.source_object_key) ?? 0) > 1;

  if (sharedSource) {
    blockedRedundant.push({
      asset,
      reason: "source_object_key is referenced by multiple assets",
    });
    continue;
  }

  verifiedRedundant.push({
    asset,
    playableBytes: head.contentLength,
    sourceBytes: r2SizeByKey.get(asset.source_object_key) ?? 0,
    sourceKey: asset.source_object_key,
  });
}

const nowMs = Date.now();
const activeUploadKeys = new Set();

for (const session of uploadSessions) {
  if (!["pending", "uploading", "completing"].includes(session.status)) {
    continue;
  }

  const expiry = session.resumable_until ?? session.expires_at;

  if (new Date(expiry).getTime() > nowMs) {
    activeUploadKeys.add(session.object_key);
  }
}

const orphans = r2Objects.filter(
  (obj) => !keyRefCount.has(obj.key) && !activeUploadKeys.has(obj.key),
);

const redundantBytes = verifiedRedundant.reduce((s, x) => s + x.sourceBytes, 0);
const orphanBytes = orphans.reduce((s, x) => s + x.size, 0);

console.log(
  `\nStep A — Redundant raw source uploads (playable verified via HEAD): ${verifiedRedundant.length} item(s), ${formatBytes(redundantBytes)}`,
);
for (const entry of verifiedRedundant) {
  console.log(
    `  - ${entry.asset.title} (${entry.asset.id}) | playable=${formatBytes(entry.playableBytes)} | delete raw=${entry.sourceKey} (${formatBytes(entry.sourceBytes)})`,
  );
}

if (blockedRedundant.length > 0) {
  console.log(`\nBlocked from source cleanup (${blockedRedundant.length}):`);
  for (const b of blockedRedundant) {
    console.log(`  ! ${b.asset.title} (${b.asset.id}): ${b.reason}`);
  }
}

console.log(
  `\nStep B — Orphaned R2 objects (unreferenced by DB or active uploads): ${orphans.length} object(s), ${formatBytes(orphanBytes)}`,
);
for (const orphan of orphans.sort((a, b) => b.size - a.size)) {
  console.log(`  - ${orphan.key} (${formatBytes(orphan.size)})`);
}

const staleCutoffMs = nowMs - 48 * 60 * 60 * 1000;
const staleUploadSessions = uploadSessions.filter((session) => {
  if (!["pending", "uploading", "completing"].includes(session.status)) {
    return false;
  }

  const expiryMs = new Date(session.resumable_until ?? session.expires_at).getTime();
  const createdMs = new Date(session.created_at).getTime();

  return expiryMs < nowMs && createdMs < staleCutoffMs;
});

if (cleanStaleUploads) {
  console.log(
    `\nStep C — Stale upload sessions (>48h old): ${staleUploadSessions.length} session(s)`,
  );
  for (const session of staleUploadSessions) {
    console.log(
      `  - ${session.original_filename} (${session.id}, status=${session.status}, mode=${session.upload_mode})`,
    );
  }
}

console.log(
  `\nTotal reclaimable storage: ${formatBytes(redundantBytes + orphanBytes)} (${verifiedRedundant.length + orphans.length} R2 objects).`,
);

if (!apply) {
  console.log("[DRY RUN] Pass --apply to execute cleanup.");
  process.exit(0);
}

for (const entry of verifiedRedundant) {
  await deleteR2Object(r2, entry.sourceKey);
  await supabaseRequest(
    supabase,
    `media_assets?id=eq.${encodeURIComponent(entry.asset.id)}`,
    {
      body: JSON.stringify({
        source_object_key: null,
        ...(!entry.asset.processed_object_key
          ? { processed_object_key: entry.asset.r2_object_key }
          : {}),
      }),
      headers: {
        "Content-Type": "application/json",
        Prefer: "return=minimal",
      },
      method: "PATCH",
    },
  );
  console.log(`Cleaned redundant source: ${entry.sourceKey}`);
}

for (const orphan of orphans) {
  await deleteR2Object(r2, orphan.key);
  console.log(`Deleted orphan: ${orphan.key}`);
}

if (cleanStaleUploads) {
  for (const session of staleUploadSessions) {
    if (session.upload_mode === "multipart" && session.multipart_upload_id) {
      await abortMultipartUpload({
        config: r2,
        objectKey: session.object_key,
        uploadId: session.multipart_upload_id,
      }).catch(() => undefined);
    }

    await supabaseRequest(
      supabase,
      `media_upload_sessions?id=eq.${encodeURIComponent(session.id)}`,
      {
        body: JSON.stringify({
          error_message: "Cleaned up stale upload session.",
          status: "expired",
        }),
        headers: {
          "Content-Type": "application/json",
          Prefer: "return=minimal",
        },
        method: "PATCH",
      },
    );
    console.log(`Expired stale upload session: ${session.id}`);
  }
}

console.log("R2 cleanup complete.");
