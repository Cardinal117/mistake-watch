import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";

const rootDir = process.cwd();

test("getCurrentRoomParticipant checks signed-in account before guest cookies and blocks guest fallback on account-only rooms", async () => {
  const source = await readFile(
    path.join(rootDir, "lib/media/room-media-access.ts"),
    "utf8",
  );
  const participantFn = source.slice(
    source.indexOf("export async function getCurrentRoomParticipant"),
    source.indexOf("async function getRoomAuthorityForSignedInMember"),
  );

  const signedInIndex = participantFn.indexOf('account.status === "signed-in"');
  const accountOnlyGuardIndex = participantFn.indexOf(
    "isAccountOnlyRoomKind(room.room_kind)",
  );
  const guestReclaimIndex = participantFn.indexOf("reclaimGuestMembership");

  assert.ok(signedInIndex > 0, "Expected signed-in account check");
  assert.ok(
    accountOnlyGuardIndex > signedInIndex,
    "Expected personal/shared guard after signed-in member lookup",
  );
  assert.ok(
    guestReclaimIndex > accountOnlyGuardIndex,
    "Expected guest cookie fallback only after signed-in lookup and personal/shared guard",
  );
  assert.match(source, /roomKind === "personal" \|\| roomKind === "shared"/);
});
