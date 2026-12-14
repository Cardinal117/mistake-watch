import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";

import {
  RECONNECT_BASE_DELAY_MS,
  RECONNECT_MAX_DELAY_MS,
  getRoomReconnectDelayMs,
} from "../../lib/spacetime/live-room/connection-readiness.ts";

const repoRoot = path.resolve(import.meta.dirname, "..", "..");

async function read(relativePath) {
  return readFile(path.join(repoRoot, relativePath), "utf8");
}

test("SpacetimeDB server module contains zero full-table .iter() scans", async () => {
  const srcDir = path.join(repoRoot, "spacetime", "src");
  const files = (await readdir(srcDir)).filter((name) => name.endsWith(".ts"));

  for (const file of files) {
    const content = await readFile(path.join(srcDir, file), "utf8");
    assert.doesNotMatch(
      content,
      /\.iter\(\)/,
      `Found full-table .iter() scan in spacetime/src/${file}`,
    );
  }
});

test("SpacetimeDB reducers enforce queue cap, chat rate limit, seed rename grant, and uploaded playback guard", async () => {
  const indexSource = await read("spacetime/src/index.ts");

  assert.match(indexSource, /const MAX_ROOM_QUEUE_ITEMS = 250/);
  assert.match(indexSource, /code: "queue_limit_reached"/);
  assert.match(indexSource, /const CHAT_RATE_MAX_MESSAGES = 8/);
  assert.match(indexSource, /code: "chat_rate_limited"/);
  assert.match(indexSource, /code: "uploaded_media_session_required"/);

  const seedSection = indexSource.slice(
    indexSource.indexOf("export const seed_room_session"),
    indexSource.indexOf("export const update_room_name"),
  );
  assert.match(
    seedSection,
    /existing\.room_name === "Untitled room"[\s\S]*getValidRoomSeedGrant/,
  );
});

test("retire_room cleans up all 4 listener tables alongside room and recommendation tables", async () => {
  const source = await read("spacetime/src/room-retirement.ts");

  for (const tableName of [
    "listener_grant",
    "listener_cursor",
    "listener_coverage",
    "listener_receipt_outbox",
  ]) {
    assert.match(source, new RegExp(`ctx\\.db\\.${tableName}`));
  }
});

test("use-live-room aligns playQueueItem and setQueueMode with SpacetimeDB authority", async () => {
  const source = await read("lib/spacetime/use-live-room.ts");

  const playSection = source.slice(
    source.indexOf("function playQueueItem("),
    source.indexOf("async function playQueueItemNow("),
  );
  assert.match(playSection, /!canControlPlayback/);

  const queueModeSection = source.slice(
    source.indexOf("function setQueueMode("),
    source.indexOf("function setQueueItemPriority("),
  );
  assert.match(queueModeSection, /!canManageAuthority/);
});

test("room reconnect uses capped exponential backoff and resumes on online/visibilitychange", async () => {
  assert.equal(getRoomReconnectDelayMs(1), RECONNECT_BASE_DELAY_MS);
  assert.equal(getRoomReconnectDelayMs(2), 2_000);
  assert.equal(getRoomReconnectDelayMs(3), 4_000);
  assert.equal(getRoomReconnectDelayMs(4), 8_000);
  assert.equal(getRoomReconnectDelayMs(5), 16_000);
  assert.equal(getRoomReconnectDelayMs(6), RECONNECT_MAX_DELAY_MS);
  assert.equal(getRoomReconnectDelayMs(12), RECONNECT_MAX_DELAY_MS);

  const connectionSource = await read(
    "lib/spacetime/live-room/use-room-connection.ts",
  );
  assert.match(connectionSource, /window\.addEventListener\("online",\s*resumeIfDisconnected\)/);
  assert.match(
    connectionSource,
    /document\.addEventListener\("visibilitychange",\s*resumeIfDisconnected\)/,
  );
  assert.match(connectionSource, /getRoomReconnectDelayMs\(attempt\)/);
});
