import "server-only";

import { createHash, randomBytes } from "node:crypto";

export { normalizeDisplayName } from "./display-name";

const INVITE_CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

export type GuestTokenBundle = {
  cookieName: string;
  token: string;
  tokenHash: string;
};

export function createOpaqueToken(byteLength = 32) {
  return randomBytes(byteLength).toString("base64url");
}

export function createInviteCode() {
  const bytes = randomBytes(8);
  const code = Array.from(
    bytes,
    (byte) => INVITE_CODE_ALPHABET[byte % INVITE_CODE_ALPHABET.length],
  )
    .join("")
    .match(/.{1,4}/g)
    ?.join("-");

  return code ?? createOpaqueToken(6).toUpperCase();
}

export function hashInviteToken(token: string) {
  return sha256(`mistake-watch:invite:${token}`);
}

export function hashRoomScopedToken(roomId: string, token: string) {
  return sha256(`mistake-watch:room:${roomId}:${token}`);
}

export function getGuestIdentityCookieName(roomId: string) {
  return `mw_guest_${roomId}`;
}

export function createGuestTokenBundle(roomId: string): GuestTokenBundle {
  const token = createOpaqueToken();

  return {
    cookieName: getGuestIdentityCookieName(roomId),
    token,
    tokenHash: hashRoomScopedToken(roomId, token),
  };
}

function sha256(value: string) {
  return createHash("sha256").update(value).digest("hex");
}
