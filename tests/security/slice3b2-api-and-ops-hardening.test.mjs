import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";

import { isTimingSafeBearerAuthorized } from "../../lib/security/cron-auth.ts";
import {
  inspectYouTubeQuotaError,
  isYouTubeQuotaCircuitOpen,
  resetYouTubeQuotaCircuitForTests,
} from "../../lib/youtube/quota-circuit.ts";

const repoRoot = path.resolve(import.meta.dirname, "..", "..");

async function read(relativePath) {
  return readFile(path.join(repoRoot, relativePath), "utf8");
}

test("timing-safe cron bearer authorization validates exact secrets without leaks", () => {
  assert.equal(
    isTimingSafeBearerAuthorized("Bearer super-secret-token", "super-secret-token"),
    true,
  );
  assert.equal(
    isTimingSafeBearerAuthorized("bearer super-secret-token", "super-secret-token"),
    true,
  );
  assert.equal(
    isTimingSafeBearerAuthorized("Bearer wrong-secret", "super-secret-token"),
    false,
  );
  assert.equal(
    isTimingSafeBearerAuthorized("Bearer short", "super-secret-token"),
    false,
  );
  assert.equal(isTimingSafeBearerAuthorized(null, "super-secret-token"), false);
  assert.equal(
    isTimingSafeBearerAuthorized("Bearer super-secret-token", undefined),
    false,
  );
  assert.equal(
    isTimingSafeBearerAuthorized("Basic super-secret-token", "super-secret-token"),
    false,
  );
});

test("all cron routes use timing-safe CRON_SECRET verification", async () => {
  for (const route of [
    "app/api/rooms/cleanup/route.ts",
    "app/api/recommendations/drain/route.ts",
    "app/api/media/uploads/cleanup/route.ts",
  ]) {
    const source = await read(route);
    assert.match(source, /isTimingSafeBearerAuthorized/);
    assert.doesNotMatch(source, /===\s*`Bearer \$\{secret\}`/);
  }
});

test("YouTube quota circuit breaker opens on 403 quotaExceeded and 429 but ignores unrelated 403", async () => {
  resetYouTubeQuotaCircuitForTests();
  assert.equal(isYouTubeQuotaCircuitOpen(), false);

  const unrelated = new Response(
    JSON.stringify({ error: { errors: [{ reason: "forbidden" }] } }),
    { status: 403 },
  );
  assert.equal(await inspectYouTubeQuotaError(unrelated), false);
  assert.equal(isYouTubeQuotaCircuitOpen(), false);

  const quota = new Response(
    JSON.stringify({ error: { errors: [{ reason: "quotaExceeded" }] } }),
    { status: 403 },
  );
  assert.equal(await inspectYouTubeQuotaError(quota), true);
  assert.equal(isYouTubeQuotaCircuitOpen(), true);

  resetYouTubeQuotaCircuitForTests();
  const rateLimited = new Response("", { status: 429 });
  assert.equal(await inspectYouTubeQuotaError(rateLimited), true);
  assert.equal(isYouTubeQuotaCircuitOpen(), true);
  resetYouTubeQuotaCircuitForTests();
});

test("YouTube routes enforce metadata rate-limiting, private no-store search headers, and no error caching", async () => {
  const [searchRoute, metadataRoute, searchLib, metadataLib] = await Promise.all([
    read("app/api/youtube/search/route.ts"),
    read("app/api/youtube/metadata/route.ts"),
    read("lib/youtube/search.ts"),
    read("lib/youtube/metadata.ts"),
  ]);

  assert.match(searchRoute, /"Cache-Control":\s*"private, no-store"/);
  assert.doesNotMatch(searchRoute, /private, max-age=0, s-maxage=600/);
  assert.match(metadataRoute, /consumeMetadataRateLimit/);
  assert.match(metadataRoute, /status:\s*429/);
  assert.match(searchLib, /isYouTubeQuotaCircuitOpen\(\)/);
  assert.match(metadataLib, /isYouTubeQuotaCircuitOpen\(\)/);
  assert.doesNotMatch(
    searchLib,
    /catch[\s\S]*cacheSearch\(cacheKey/,
  );
});

test("CloudConvert webhook returns 500 on sync failure and 400 on malformed JSON", async () => {
  const source = await read("app/api/media/cloudconvert/webhook/route.ts");

  assert.match(source, /status:\s*400/);
  assert.match(
    source,
    /catch \(syncError\)[\s\S]*status:\s*500/,
  );
});

test("dead AcousticBrainz outbound calls are removed and MIGRATION_HISTORY.md is updated", async () => {
  const [enrichmentSource, migrationHistory] = await Promise.all([
    read("lib/recommendations/enrichment-providers.ts"),
    read("supabase/MIGRATION_HISTORY.md"),
  ]);

  assert.doesNotMatch(enrichmentSource, /acousticbrainz\.org/);
  assert.match(
    migrationHistory,
    /20260916000001_room_media_sessions_cascade_delete\.sql/,
  );
});
