import crypto from "node:crypto";

export function isTimingSafeBearerAuthorized(
  authorizationHeader: string | null,
  expectedSecret: string | undefined,
) {
  if (!expectedSecret || !authorizationHeader) {
    return false;
  }

  const match = /^Bearer\s+(.+)$/i.exec(authorizationHeader.trim());
  const provided = match?.[1]?.trim();

  if (!provided) {
    return false;
  }

  const providedDigest = crypto.createHash("sha256").update(provided).digest();
  const expectedDigest = crypto
    .createHash("sha256")
    .update(expectedSecret)
    .digest();

  return crypto.timingSafeEqual(providedDigest, expectedDigest);
}
