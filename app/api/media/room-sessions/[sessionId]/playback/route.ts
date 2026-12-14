import { NextResponse } from "next/server";
import { createMediaGatewayBootstrapResponse } from "../../bootstrap";
import {
  extendActiveRoomMediaSessionIfExpiring,
  getRoomMediaPlaybackAccess,
  RoomMediaSessionError,
} from "@/lib/media/room-media-sessions";

type PlaybackRouteContext = {
  params: Promise<{
    sessionId: string;
  }>;
};

export async function GET(request: Request, context: PlaybackRouteContext) {
  try {
    const { sessionId } = await context.params;
    const roomId = new URL(request.url).searchParams.get("roomId")?.trim();

    if (!roomId) {
      return NextResponse.json(
        { error: "Room id is required." },
        { status: 400 },
      );
    }

    const access = await getRoomMediaPlaybackAccess({
      roomId,
      sessionId,
    });

    if (
      !access.decision.allowed ||
      !access.session ||
      !access.asset ||
      !access.participant
    ) {
      return NextResponse.json(
        { error: "No permission to play uploaded media in this room." },
        { status: 403 },
      );
    }

    const objectKey =
      access.asset.processed_object_key ?? access.asset.r2_object_key;

    if (!objectKey) {
      return NextResponse.json(
        { error: "Uploaded media object is not available." },
        { status: 404 },
      );
    }

    const effectiveExpiresAtIso = await extendActiveRoomMediaSessionIfExpiring(
      access.session,
    );
    return createMediaGatewayBootstrapResponse(request, {
      assetId: access.session.media_asset_id,
      expiresAt: effectiveExpiresAtIso,
      id: access.session.id,
      roomId: access.session.room_id,
      status: access.session.status,
    }, access.participant.memberId);
  } catch (error) {
    if (error instanceof RoomMediaSessionError) {
      return NextResponse.json(
        { error: error.message },
        { status: error.status },
      );
    }

    console.error("[media-room-sessions:playback]", error);

    return NextResponse.json(
      { error: "Uploaded media playback URL could not be created." },
      { status: 500 },
    );
  }
}
