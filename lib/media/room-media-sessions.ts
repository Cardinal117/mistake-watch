import "server-only";

import { getAccountSummary } from "@/lib/account/server";
import type { AccountSummary } from "@/lib/account/types";
import { createSupabaseAdminClient, type Tables } from "@/lib/supabase";

import {
  getCurrentRoomParticipant,
  getSignedInRoomAuthority,
} from "./room-media-access";
import {
  canStartUploadedMedia,
  canWatchRoomMedia,
  type UploadedRoomPlaybackDecision,
} from "./room-media-session-policy";

const ROOM_MEDIA_SESSION_TTL_HOURS = 12;
const ROOM_MEDIA_SESSION_RENEW_WINDOW_MS = 60 * 60 * 1000;

export async function extendActiveRoomMediaSessionIfExpiring(session: {
  ended_at: string | null;
  expires_at: string;
  id: string;
  status: string;
}) {
  if (session.status !== "active" || session.ended_at) {
    return session.expires_at;
  }

  const now = new Date();
  const remainingMs = new Date(session.expires_at).getTime() - now.getTime();

  if (remainingMs > ROOM_MEDIA_SESSION_RENEW_WINDOW_MS) {
    return session.expires_at;
  }

  const nextExpiresAt = addHoursIso(now, ROOM_MEDIA_SESSION_TTL_HOURS);
  const admin = createSupabaseAdminClient();
  const { error } = await admin
    .from("room_media_sessions")
    .update({ expires_at: nextExpiresAt })
    .eq("id", session.id)
    .eq("status", "active");

  if (error) {
    console.warn("[room-media-sessions] sliding renewal skipped", {
      code: error.code,
      sessionId: session.id,
    });
    return session.expires_at;
  }

  return nextExpiresAt;
}

export class RoomMediaSessionError extends Error {
  constructor(
    message: string,
    public readonly status: number,
  ) {
    super(message);
    this.name = "RoomMediaSessionError";
  }
}

export type CreatedRoomMediaSession = {
  assetId: string;
  expiresAt: string;
  id: string;
  roomId: string;
  status: string;
};

export type RoomMediaPlaybackAccessResult = {
  asset: Pick<
    Tables<"media_assets">,
    "id" | "mime_type" | "processed_object_key" | "r2_object_key" | "status"
  > | null;
  decision: UploadedRoomPlaybackDecision;
  participant: {
    memberId: string;
    roomId: string;
  } | null;
  session: Pick<
    Tables<"room_media_sessions">,
    "ended_at" | "expires_at" | "id" | "media_asset_id" | "room_id" | "status"
  > | null;
};

export async function createUploadedRoomMediaSession(input: {
  assetId: string;
  roomId: string;
}): Promise<CreatedRoomMediaSession & { memberId: string }> {
  const account = await getAccountSummary();

  if (account.status !== "signed-in") {
    throw new RoomMediaSessionError(
      "Sign in with an authorized account to start uploaded media.",
      401,
    );
  }

  const admin = createSupabaseAdminClient();
  const [authorization, asset, authority] = await Promise.all([
    getCatalogueAuthorization(account),
    getReadyAsset(input.assetId),
    getSignedInRoomAuthority({
      account,
      roomId: input.roomId,
    }),
  ]);

  if (!asset) {
    throw new RoomMediaSessionError("Uploaded media asset was not found.", 404);
  }

  const allowedToStart = canStartUploadedMedia({
    account,
    assetStatus: asset.status,
    authorization,
    roomAuthority: authority.allowed ? "allowed" : "denied",
  });

  if (!allowedToStart || !authority.memberId) {
    throw new RoomMediaSessionError(
      "No permission to start uploaded media in this room.",
      403,
    );
  }

  const now = new Date();
  const nowIso = now.toISOString();
  const expiresAt = addHoursIso(now, ROOM_MEDIA_SESSION_TTL_HOURS);

  const { error: endExistingError } = await admin
    .from("room_media_sessions")
    .update({
      ended_at: nowIso,
      status: "ended",
    })
    .eq("room_id", input.roomId)
    .eq("status", "active");

  if (endExistingError) {
    throw endExistingError;
  }

  const { data: session, error: sessionError } = await admin
    .from("room_media_sessions")
    .insert({
      expires_at: expiresAt,
      media_asset_id: asset.id,
      room_id: input.roomId,
      started_at: nowIso,
      started_by_member_id: authority.memberId,
      started_by_user_id: account.id,
      status: "active",
    })
    .select("id, room_id, media_asset_id, status, expires_at")
    .single();

  if (sessionError) {
    throw sessionError;
  }

  return {
    memberId: authority.memberId,
    assetId: session.media_asset_id,
    expiresAt: session.expires_at,
    id: session.id,
    roomId: session.room_id,
    status: session.status,
  };
}

export async function getRoomMediaPlaybackAccess(input: {
  roomId: string;
  sessionId: string;
}): Promise<RoomMediaPlaybackAccessResult> {
  const [participant, session] = await Promise.all([
    getCurrentRoomParticipant(input.roomId),
    getRoomMediaSession(input.sessionId),
  ]);

  const asset = session ? await getReadyAsset(session.media_asset_id) : null;
  const decision = canWatchRoomMedia({
    assetStatus: asset?.status ?? "missing",
    participant: participant
      ? {
          roomId: participant.roomId,
          status: "active",
        }
      : null,
    roomId: input.roomId,
    session: session
      ? {
          endedAt: session.ended_at,
          expiresAt: session.expires_at,
          roomId: session.room_id,
          status: session.status,
        }
      : null,
  });

  return {
    asset,
    decision,
    participant,
    session,
  };
}

export async function getRoomMediaGatewayAccess(input: {
  memberId: string;
  roomId: string;
  sessionId: string;
}): Promise<RoomMediaPlaybackAccessResult> {
  const admin = createSupabaseAdminClient();
  const [
    { data: member, error: memberError },
    { data: room, error: roomError },
    session,
  ] = await Promise.all([
    admin
      .from("room_members")
      .select("id,room_id,user_id")
      .eq("id", input.memberId)
      .eq("room_id", input.roomId)
      .maybeSingle(),
    admin
      .from("rooms")
      .select("id,status,room_kind,owner_user_id")
      .eq("id", input.roomId)
      .maybeSingle(),
    getRoomMediaSession(input.sessionId),
  ]);

  if (memberError) {
    throw memberError;
  }

  if (roomError) {
    throw roomError;
  }

  const asset = session ? await getReadyAsset(session.media_asset_id) : null;
  let personalAllowed = true;
  if (room?.room_kind === "temporary") {
    const { data, error } = await admin.rpc("is_temporary_room_open", {
      target_room: room.id,
    });
    if (error) throw error;
    personalAllowed = data === true;
  }
  if (room?.room_kind === "personal" || room?.room_kind === "shared") {
    personalAllowed = false;
    if (
      member?.user_id &&
      (room.room_kind === "shared" || member.user_id === room.owner_user_id)
    ) {
      const [
        { data: userData, error: userError },
        { data: profile, error: profileError },
      ] = await Promise.all([
        admin.auth.admin.getUserById(member.user_id),
        admin
          .from("profiles")
          .select("account_status")
          .eq("id", member.user_id)
          .maybeSingle(),
      ]);
      if (userError || profileError) throw userError ?? profileError;
      personalAllowed =
        userData.user?.is_anonymous === false &&
        profile?.account_status === "active";
    }
  }
  const participant =
    member && room?.status === "open" && personalAllowed
      ? {
          memberId: member.id,
          roomId: member.room_id,
        }
      : null;
  const decision = canWatchRoomMedia({
    assetStatus: asset?.status ?? "missing",
    participant: participant
      ? {
          roomId: participant.roomId,
          status: "active",
        }
      : null,
    roomId: input.roomId,
    session: session
      ? {
          endedAt: session.ended_at,
          expiresAt: session.expires_at,
          roomId: session.room_id,
          status: session.status,
        }
      : null,
  });

  return {
    asset,
    decision,
    participant,
    session,
  };
}

async function getCatalogueAuthorization(account: AccountSummary) {
  if (
    account.status !== "signed-in" ||
    account.role === "owner" ||
    account.accountStatus !== "active"
  ) {
    return null;
  }

  const admin = createSupabaseAdminClient();
  const { data, error } = await admin
    .from("uploaded_catalogue_authorizations")
    .select("status,user_id")
    .eq("user_id", account.id)
    .maybeSingle();

  if (error) {
    throw error;
  }

  return data;
}

async function getReadyAsset(assetId: string) {
  const admin = createSupabaseAdminClient();
  const { data, error } = await admin
    .from("media_assets")
    .select("id,mime_type,processed_object_key,r2_object_key,status")
    .eq("id", assetId)
    .maybeSingle();

  if (error) {
    throw error;
  }

  return data;
}

async function getRoomMediaSession(sessionId: string) {
  const admin = createSupabaseAdminClient();
  const { data, error } = await admin
    .from("room_media_sessions")
    .select("ended_at,expires_at,id,media_asset_id,room_id,status")
    .eq("id", sessionId)
    .maybeSingle();

  if (error) {
    throw error;
  }

  return data;
}

function addHoursIso(date: Date, hours: number) {
  return new Date(date.getTime() + hours * 60 * 60 * 1000).toISOString();
}
