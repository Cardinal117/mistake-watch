import { randomBytes } from "node:crypto";

import { NextResponse } from "next/server";

import {
  createMediaGatewayBootstrap,
  isHostEligibleForDirectMediaGateway,
} from "@/lib/media/range-gateway";
import { getMediaGatewayConfig } from "@/lib/media/range-gateway-config";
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

    const config = getMediaGatewayConfig();
    const requestHost =
      request.headers.get("x-forwarded-host") ??
      request.headers.get("host") ??
      new URL(request.url).host;
    const useDirectOrigin = Boolean(
      config.directOrigin &&
        isHostEligibleForDirectMediaGateway(requestHost, config.cookieDomain),
    );
    const effectiveExpiresAtIso = await extendActiveRoomMediaSessionIfExpiring(
      access.session,
    );
    const expiresAt = new Date(effectiveExpiresAtIso);
    const bootstrap = createMediaGatewayBootstrap({
      cookieDomain: useDirectOrigin ? config.cookieDomain : undefined,
      directOrigin: useDirectOrigin ? config.directOrigin : undefined,
      expiresAt,
      memberId: access.participant.memberId,
      roomId: access.session.room_id,
      sessionId: access.session.id,
      signingSecret: config.signingSecret,
      tokenId: randomBytes(18).toString("base64url"),
    });
    const expiresInSeconds = Math.max(
      0,
      Math.floor((expiresAt.getTime() - Date.now()) / 1000),
    );
    const response = NextResponse.json(
      {
        expiresInSeconds,
        playbackUrl: bootstrap.playbackUrl,
        session: {
          assetId: access.session.media_asset_id,
          expiresAt: effectiveExpiresAtIso,
          id: access.session.id,
          roomId: access.session.room_id,
          status: access.session.status,
        },
        transport: useDirectOrigin ? "range-gateway-direct" : "range-gateway",
      },
      {
        headers: {
          "Cache-Control": "private, no-store",
        },
      },
    );

    response.cookies.set(bootstrap.cookie);

    return response;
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
