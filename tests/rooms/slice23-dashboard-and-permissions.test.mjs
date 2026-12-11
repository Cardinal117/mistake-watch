import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";

const rootDir = process.cwd();

test("getDashboardRoomSubscriptions subscribes only to room_session and room_participant", async () => {
  const source = await readFile(
    path.join(rootDir, "lib/spacetime/adapter.ts"),
    "utf8",
  );
  const block = source.slice(
    source.indexOf("export function getDashboardRoomSubscriptions"),
  );

  assert.match(block, /SELECT \* FROM room_session WHERE room_id =/);
  assert.match(block, /SELECT \* FROM room_participant WHERE room_id =/);
  assert.doesNotMatch(block, /live_queue_item|room_chat_message|room_error|room_rhythm_profile/);
});

test("DashboardLiveSections uses 2-table subscriptions and preserves saved room names when unseeded", async () => {
  const source = await readFile(
    path.join(rootDir, "components/dashboard/dashboard-live-sections.tsx"),
    "utf8",
  );

  assert.match(source, /getDashboardRoomSubscriptions/);
  assert.doesNotMatch(source, /getRoomSubscriptions/);
  assert.doesNotMatch(source, /name:\s*session\?\.roomName,/);
  assert.match(source, /\.\.\.\(liveName \? \{ name: liveName \} : \{\}\)/);
});

test("default guest canManageQueue does not inherit canAddQueue", async () => {
  const hookSource = await readFile(
    path.join(rootDir, "lib/spacetime/use-live-room.ts"),
    "utf8",
  );
  const snapshotSource = await readFile(
    path.join(rootDir, "lib/spacetime/live-room/snapshot.ts"),
    "utf8",
  );
  const canManageBlock = hookSource.slice(
    hookSource.indexOf("const canManageQueue ="),
    hookSource.indexOf("const latestPlayRequest ="),
  );

  assert.doesNotMatch(canManageBlock, /canAddQueue/);
  assert.match(canManageBlock, /canManageQueue/);
  assert.match(snapshotSource, /hasManageQueueAuthority/);
  assert.match(snapshotSource, /manageQueue:\s*hasManageQueueAuthority/);
});
