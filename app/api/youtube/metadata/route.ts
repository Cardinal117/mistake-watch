import { NextResponse } from "next/server";

import { UNKNOWN_YOUTUBE_AVAILABILITY } from "@/lib/youtube/availability";
import { getYouTubeMetadata } from "@/lib/youtube/metadata";

const METADATA_RATE_LIMIT = 60;
const METADATA_RATE_WINDOW_MS = 60_000;
const MAX_RATE_LIMIT_KEYS = 2_000;
const metadataRateLimits = new Map<string, { count: number; resetAt: number }>();

function consumeMetadataRateLimit(request: Request) {
  const forwarded = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim();
  const key =
    forwarded || request.headers.get("x-real-ip")?.trim() || "anonymous";
  const now = Date.now();
  const current = metadataRateLimits.get(key);

  if (!current || current.resetAt <= now) {
    if (metadataRateLimits.size >= MAX_RATE_LIMIT_KEYS) {
      for (const [entryKey, entry] of metadataRateLimits) {
        if (entry.resetAt <= now) metadataRateLimits.delete(entryKey);
      }
      if (metadataRateLimits.size >= MAX_RATE_LIMIT_KEYS) {
        const oldest = metadataRateLimits.keys().next().value;
        if (oldest) metadataRateLimits.delete(oldest);
      }
    }
    metadataRateLimits.set(key, {
      count: 1,
      resetAt: now + METADATA_RATE_WINDOW_MS,
    });
    return true;
  }

  if (current.count >= METADATA_RATE_LIMIT) {
    return false;
  }

  current.count += 1;
  return true;
}

export async function GET(request: Request) {
  if (!consumeMetadataRateLimit(request)) {
    return NextResponse.json(
      {
        availability: UNKNOWN_YOUTUBE_AVAILABILITY,
        metadata: null,
        reason: "Too many metadata requests. Please try again shortly.",
        status: "unavailable",
      },
      {
        headers: { "Cache-Control": "private, no-store" },
        status: 429,
      },
    );
  }

  const { searchParams } = new URL(request.url);
  const input = searchParams.get("videoId") ?? searchParams.get("url");

  if (!input) {
    return NextResponse.json(
      {
        availability: UNKNOWN_YOUTUBE_AVAILABILITY,
        metadata: null,
        reason: "Missing YouTube video id or URL.",
        status: "unavailable",
      },
      {
        headers: { "Cache-Control": "private, no-store" },
        status: 400,
      },
    );
  }

  const response = await getYouTubeMetadata(input);
  const cacheControl =
    response.status === "available" || response.status === "not-found"
      ? "public, s-maxage=21600, stale-while-revalidate=86400"
      : "private, no-store";

  return NextResponse.json(response, {
    headers: {
      "Cache-Control": cacheControl,
    },
  });
}
