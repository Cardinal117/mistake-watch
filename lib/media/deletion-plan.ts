export type AssetR2KeyRecord = {
  processed_object_key?: string | null;
  r2_object_key?: string | null;
  source_object_key?: string | null;
  status?: string | null;
  thumbnail_object_key?: string | null;
  waveform_peaks_key?: string | null;
};

/**
 * Collects all unique, non-empty R2 object keys referenced by a media asset row.
 */
export function collectAssetR2ObjectKeys(asset: AssetR2KeyRecord): string[] {
  const keys = [
    asset.r2_object_key,
    asset.source_object_key,
    asset.processed_object_key,
    asset.thumbnail_object_key,
    asset.waveform_peaks_key,
  ];
  const seen = new Set<string>();
  const result: string[] = [];

  for (const key of keys) {
    if (typeof key !== "string") {
      continue;
    }

    const trimmed = key.trim();

    if (!trimmed || seen.has(trimmed)) {
      continue;
    }

    seen.add(trimmed);
    result.push(trimmed);
  }

  return result;
}

/**
 * Reports whether an already-ready asset still retains a separate raw source object in R2.
 */
export function isRedundantSourceObjectKey(asset: AssetR2KeyRecord): boolean {
  if (asset.status !== "ready") {
    return false;
  }

  const playableKey =
    typeof asset.r2_object_key === "string" ? asset.r2_object_key.trim() : "";
  const sourceKey =
    typeof asset.source_object_key === "string"
      ? asset.source_object_key.trim()
      : "";

  return Boolean(playableKey && sourceKey && playableKey !== sourceKey);
}
