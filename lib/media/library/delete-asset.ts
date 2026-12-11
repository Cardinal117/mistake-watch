import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";

import type { Database } from "@/lib/supabase/database.types";

import { collectAssetR2ObjectKeys, type AssetR2KeyRecord } from "../deletion-plan";
import { deleteR2Object } from "../r2";

export type DeletableAssetRow = AssetR2KeyRecord & {
  id: string;
  owner_user_id: string;
};

export const deletableAssetSelectColumns =
  "id, owner_user_id, r2_object_key, source_object_key, processed_object_key, thumbnail_object_key, waveform_peaks_key";

/**
 * Deletes an asset from Supabase before removing its R2 objects so FK checks never orphan storage.
 */
export async function deleteAssetRecordThenR2Objects(input: {
  admin: SupabaseClient<Database>;
  asset: DeletableAssetRow;
  ownerUserId: string;
}) {
  const { error: sessionDeleteError } = await input.admin
    .from("room_media_sessions")
    .delete()
    .eq("media_asset_id", input.asset.id);

  if (sessionDeleteError) {
    throw sessionDeleteError;
  }

  const { error: assetDeleteError } = await input.admin
    .from("media_assets")
    .delete()
    .eq("id", input.asset.id)
    .eq("owner_user_id", input.ownerUserId);

  if (assetDeleteError) {
    throw assetDeleteError;
  }

  const objectKeys = collectAssetR2ObjectKeys(input.asset);
  const failedObjectKeys: Array<{ error: string; objectKey: string }> = [];

  for (const objectKey of objectKeys) {
    try {
      await deleteR2Object(objectKey);
    } catch (error) {
      failedObjectKeys.push({
        error: error instanceof Error ? error.message : String(error),
        objectKey,
      });
    }
  }

  if (failedObjectKeys.length > 0) {
    console.warn("[media-assets:delete-r2-partial]", {
      assetId: input.asset.id,
      failedObjectKeys,
    });
  }

  return {
    deletedKeysCount: objectKeys.length - failedObjectKeys.length,
    failedObjectKeys,
  };
}
