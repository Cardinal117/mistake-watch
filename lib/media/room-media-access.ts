import "server-only";

import { cookies } from "next/headers";

import { getAccountSummary } from "@/lib/account/server";
import type { AccountSummary } from "@/lib/account/types";
import {
  getGuestIdentityCookieName,
  reclaimGuestMembership,
} from "@/lib/identity";
import { canAccessAccountRoom } from "@/lib/rooms/personal-access";
import { createSupabaseAdminClient, type Tables } from "@/lib/supabase";

function isAccountOnlyRoomKind(roomKind?: string | null) {
  return roomKind === "personal" || roomKind === "shared";
}

export async function getSignedInRoomAuthority({
  account,
  roomId,
}: {
  account: Extract<AccountSummary, { status: "signed-in" }>;
  roomId: string;
}) {
  const admin = createSupabaseAdminClient();
  const cookieStore = await cookies();
  const token = cookieStore.get(getGuestIdentityCookieName(roomId))?.value;
  const [
    { data: room, error: roomError },
    { data: member, error: memberError },
  ] = await Promise.all([
    admin
      .from("rooms")
      .select("id,status,room_kind,owner_user_id")
      .eq("id", roomId)
      .maybeSingle(),
    admin
      .from("room_members")
      .select("id,role,user_id")
      .eq("room_id", roomId)
      .eq("user_id", account.id)
      .maybeSingle(),
  ]);

  if (roomError) {
    throw roomError;
  }

  if (memberError) {
    throw memberError;
  }

  if (
    !room ||
    room.status !== "open" ||
    !(await canAccessAccountRoom(room, account))
  ) {
    return {
      allowed: false,
      memberId: null,
    };
  }

  if (member) {
    return getRoomAuthorityForSignedInMember({
      account,
      member,
      roomId,
    });
  }

  if (isAccountOnlyRoomKind(room.room_kind)) {
    return {
      allowed: false,
      memberId: null,
    };
  }

  const guestSession = token
    ? await reclaimGuestMembership({ roomId, token })
    : null;

  if (guestSession?.room.id === roomId && guestSession.room.status === "open") {
    return getRoomAuthorityForGuestMember({
      guestIdentityId: guestSession.guestIdentity.id,
      member: guestSession.member,
      roomId,
    });
  }

  return {
    allowed: false,
    memberId: null,
  };
}

export async function getCurrentRoomParticipant(roomId: string) {
  const admin = createSupabaseAdminClient();
  const [{ data: room, error: roomError }, account] = await Promise.all([
    admin
      .from("rooms")
      .select("id,status,room_kind,owner_user_id")
      .eq("id", roomId)
      .maybeSingle(),
    getAccountSummary(),
  ]);

  if (roomError) {
    throw roomError;
  }

  if (
    !room ||
    room.status !== "open" ||
    !(await canAccessAccountRoom(room, account))
  ) {
    return null;
  }

  if (account.status === "signed-in") {
    const { data: member, error } = await admin
      .from("room_members")
      .select("id")
      .eq("room_id", roomId)
      .eq("user_id", account.id)
      .maybeSingle();

    if (error) {
      throw error;
    }

    if (member) {
      return {
        memberId: member.id,
        roomId,
      };
    }
  }

  if (isAccountOnlyRoomKind(room.room_kind)) {
    return null;
  }

  const cookieStore = await cookies();
  const token = cookieStore.get(getGuestIdentityCookieName(roomId))?.value;

  if (token) {
    const guestSession = await reclaimGuestMembership({ roomId, token });

    if (guestSession) {
      return {
        memberId: guestSession.member.id,
        roomId: guestSession.room.id,
      };
    }
  }

  return null;
}

async function getRoomAuthorityForSignedInMember({
  account,
  member,
  roomId,
}: {
  account: Extract<AccountSummary, { status: "signed-in" }>;
  member: Pick<Tables<"room_members">, "id" | "role" | "user_id">;
  roomId: string;
}) {
  if (member.role === "host") {
    return {
      allowed: true,
      memberId: member.id,
    };
  }

  const admin = createSupabaseAdminClient();
  const { data: permission, error: permissionError } = await admin
    .from("member_permissions")
    .select("can_control_playback")
    .eq("room_id", roomId)
    .eq("user_id", account.id)
    .maybeSingle();

  if (permissionError) {
    throw permissionError;
  }

  return {
    allowed: permission?.can_control_playback === true,
    memberId: member.id,
  };
}

async function getRoomAuthorityForGuestMember({
  guestIdentityId,
  member,
  roomId,
}: {
  guestIdentityId: string;
  member: Pick<Tables<"room_members">, "id" | "role">;
  roomId: string;
}) {
  if (member.role === "host") {
    return {
      allowed: true,
      memberId: member.id,
    };
  }

  const admin = createSupabaseAdminClient();
  const { data: permission, error: permissionError } = await admin
    .from("member_permissions")
    .select("can_control_playback")
    .eq("room_id", roomId)
    .eq("guest_identity_id", guestIdentityId)
    .maybeSingle();

  if (permissionError) {
    throw permissionError;
  }

  return {
    allowed: permission?.can_control_playback === true,
    memberId: member.id,
  };
}
