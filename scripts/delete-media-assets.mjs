import path from "node:path";

import {
  deleteR2Object,
  formatBytes,
  getR2Config,
  getSupabaseConfig,
  headR2Object,
  loadDotEnv,
  supabaseRequest,
} from "./lib/r2-cli-helpers.mjs";

loadDotEnv(path.join(process.cwd(), ".env.local"));

const parsed = parseArgs(process.argv.slice(2));

if (!parsed.folderId && parsed.assetIds.length === 0) {
  console.error(
    "Usage: node scripts/delete-media-assets.mjs [--dry-run] [--folder-id <uuid>] [--exclude <asset-id>...] [--delete-folder] [<asset-id...>]",
  );
  process.exit(1);
}

const supabase = getSupabaseConfig();
const r2 = getR2Config();
const excludeSet = new Set(parsed.excludeIds);
const assets = await resolveTargetAssets({
  assetIds: parsed.assetIds,
  excludeSet,
  folderId: parsed.folderId,
  supabase,
});

if (assets.length === 0) {
  console.log("No matching media assets to delete.");
  process.exit(0);
}

const sessionCounts = await fetchSessionCounts(
  supabase,
  assets.map((asset) => asset.id),
);

console.log(
  `${parsed.dryRun ? "[DRY RUN] " : ""}Target media assets (${assets.length}):`,
);

let totalR2Bytes = 0;
let totalKeys = 0;
let totalSessions = 0;

for (const asset of assets) {
  const keys = collectR2Keys(asset);
  const sessions = sessionCounts.get(asset.id) ?? 0;
  totalSessions += sessions;
  totalKeys += keys.length;

  console.log(
    `\n- ${asset.title} (${asset.id}) | dbSize=${formatBytes(asset.file_size_bytes || 0)} | room_media_sessions=${sessions}`,
  );

  for (const key of keys) {
    const head = await headR2Object(r2, key).catch(() => ({
      contentLength: null,
      exists: false,
    }));

    if (head.exists && head.contentLength !== null) {
      totalR2Bytes += head.contentLength;
    }

    console.log(
      `    R2 key: ${key} (${head.exists ? formatBytes(head.contentLength ?? 0) : "missing in R2"})`,
    );
  }
}

let folderInfo = null;

if (parsed.deleteFolder && parsed.folderId) {
  const rows = await supabaseRequest(
    supabase,
    `media_folders?id=eq.${encodeURIComponent(parsed.folderId)}&select=id,name`,
  );
  folderInfo = rows[0] ?? null;
}

console.log(
  `\nSummary: ${assets.length} asset(s), ${totalSessions} room_media_sessions row(s), ${totalKeys} R2 key(s) (~${formatBytes(totalR2Bytes)} live in R2)${folderInfo ? `, plus delete folder "${folderInfo.name}" (${folderInfo.id}) if empty` : ""}.`,
);

if (parsed.dryRun) {
  console.log("[DRY RUN] No database rows or R2 objects were modified.");
  process.exit(0);
}

for (const asset of assets) {
  console.log(`\nDeleting asset: ${asset.title} (${asset.id})`);
  await supabaseRequest(
    supabase,
    `room_media_sessions?media_asset_id=eq.${encodeURIComponent(asset.id)}`,
    {
      headers: { Prefer: "return=minimal" },
      method: "DELETE",
    },
  );
  console.log(`  Cleared room_media_sessions for ${asset.id}`);

  await supabaseRequest(
    supabase,
    `media_assets?id=eq.${encodeURIComponent(asset.id)}`,
    {
      headers: { Prefer: "return=minimal" },
      method: "DELETE",
    },
  );
  console.log(`  Deleted media_assets row: ${asset.id}`);

  for (const key of collectR2Keys(asset)) {
    await deleteR2Object(r2, key);
    console.log(`  Deleted R2 object: ${key}`);
  }
}

if (parsed.deleteFolder && parsed.folderId) {
  const remaining = await supabaseRequest(
    supabase,
    `media_assets?folder_id=eq.${encodeURIComponent(parsed.folderId)}&select=id`,
  );

  if (remaining.length > 0) {
    console.log(
      `Folder ${parsed.folderId} still has ${remaining.length} remaining asset(s); skipping folder deletion.`,
    );
  } else {
    await supabaseRequest(
      supabase,
      `media_folders?id=eq.${encodeURIComponent(parsed.folderId)}`,
      {
        headers: { Prefer: "return=minimal" },
        method: "DELETE",
      },
    );
    console.log(`Deleted empty media_folders row: ${parsed.folderId}`);
  }
}

function collectR2Keys(asset) {
  return Array.from(
    new Set(
      [
        asset.r2_object_key,
        asset.source_object_key,
        asset.processed_object_key,
        asset.thumbnail_object_key,
        asset.waveform_peaks_key,
      ]
        .filter((k) => typeof k === "string")
        .map((k) => k.trim())
        .filter(Boolean),
    ),
  );
}

async function resolveTargetAssets({ assetIds, excludeSet, folderId, supabase }) {
  const selectFields =
    "id,title,folder_id,file_size_bytes,r2_object_key,source_object_key,processed_object_key,thumbnail_object_key,waveform_peaks_key";
  const byId = new Map();

  if (folderId) {
    const folderRows = await supabaseRequest(
      supabase,
      `media_assets?folder_id=eq.${encodeURIComponent(folderId)}&select=${selectFields}&order=title.asc`,
    );

    for (const row of folderRows) {
      if (!excludeSet.has(row.id)) {
        byId.set(row.id, row);
      }
    }
  }

  const filteredIds = assetIds.filter((id) => !excludeSet.has(id));

  if (filteredIds.length > 0) {
    const query = new URLSearchParams({
      id: `in.(${filteredIds.join(",")})`,
      select: selectFields,
    });
    const rows = await supabaseRequest(supabase, `media_assets?${query}`);
    const foundIds = new Set(rows.map((r) => r.id));
    const missing = filteredIds.filter((id) => !foundIds.has(id));

    if (missing.length > 0) {
      throw new Error(`Asset IDs not found: ${missing.join(", ")}`);
    }

    for (const row of rows) {
      byId.set(row.id, row);
    }
  }

  return Array.from(byId.values());
}

async function fetchSessionCounts(supabase, assetIds) {
  const counts = new Map();

  if (assetIds.length === 0) {
    return counts;
  }

  const query = new URLSearchParams({
    media_asset_id: `in.(${assetIds.join(",")})`,
    select: "id,media_asset_id",
  });
  const rows = await supabaseRequest(supabase, `room_media_sessions?${query}`);

  for (const row of rows) {
    counts.set(row.media_asset_id, (counts.get(row.media_asset_id) ?? 0) + 1);
  }

  return counts;
}

function parseArgs(argv) {
  const assetIds = [];
  const excludeIds = [];
  let deleteFolder = false;
  let dryRun = false;
  let folderId = null;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];

    if (arg === "--dry-run") {
      dryRun = true;
    } else if (arg === "--delete-folder") {
      deleteFolder = true;
    } else if (arg === "--folder-id") {
      folderId = argv[++i] ?? null;
    } else if (arg === "--exclude") {
      const id = argv[++i];
      if (id) excludeIds.push(id);
    } else if (arg.startsWith("-")) {
      throw new Error(`Unknown flag: ${arg}`);
    } else {
      assetIds.push(arg);
    }
  }

  return { assetIds, deleteFolder, dryRun, excludeIds, folderId };
}
