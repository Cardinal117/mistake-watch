import { randomBytes } from "node:crypto";

import { NextResponse } from "next/server";

import {
  createMediaGatewayBootstrap,
  isHostEligibleForDirectMediaGateway,
} from "@/lib/media/range-gateway";
import { getMediaGatewayConfig } from "@/lib/media/range-gateway-config";
import type { CreatedRoomMediaSession } from "@/lib/media/room-media-sessions";

export function createMediaGatewayBootstrapResponse(
  request: Request,
  session: CreatedRoomMediaSession,
  memberId: string,
) {
  const config = getMediaGatewayConfig();
  const requestHost =
    request.headers.get("x-forwarded-host") ??
    request.headers.get("host") ??
    new URL(request.url).host;
  const useDirectOrigin = Boolean(
    config.directOrigin &&
    isHostEligibleForDirectMediaGateway(requestHost, config.cookieDomain),
  );
  const expiresAt = new Date(session.expiresAt);
  const bootstrap = createMediaGatewayBootstrap({
    cookieDomain: useDirectOrigin ? config.cookieDomain : undefined,
    directOrigin: useDirectOrigin ? config.directOrigin : undefined,
    expiresAt,
    memberId,
    roomId: session.roomId,
    sessionId: session.id,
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
      session,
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
}
