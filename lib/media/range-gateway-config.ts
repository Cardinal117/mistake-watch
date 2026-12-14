import "server-only";

const minimumSecretLength = 32;

export type MediaGatewayConfig = {
  cookieDomain?: string;
  directOrigin?: string;
  originSecret: string;
  signingSecret: string;
  upstreamOrigin: string;
};

export function getMediaGatewayConfig(): MediaGatewayConfig {
  const upstreamOrigin = readRequiredEnv("MEDIA_GATEWAY_UPSTREAM_ORIGIN");
  const signingSecret = readRequiredSecret("MEDIA_GATEWAY_SIGNING_SECRET");
  const originSecret = readRequiredSecret("MEDIA_GATEWAY_ORIGIN_SECRET");
  const origin = parseGatewayOrigin(
    upstreamOrigin,
    "MEDIA_GATEWAY_UPSTREAM_ORIGIN",
  );
  const rawDirectOrigin = process.env.MEDIA_GATEWAY_DIRECT_ORIGIN?.trim();
  const directOriginUrl = rawDirectOrigin
    ? parseGatewayOrigin(rawDirectOrigin, "MEDIA_GATEWAY_DIRECT_ORIGIN")
    : null;
  const rawCookieDomain = process.env.MEDIA_GATEWAY_COOKIE_DOMAIN?.trim();
  const cookieDomain = directOriginUrl
    ? validateCookieDomain(rawCookieDomain, directOriginUrl.hostname)
    : undefined;

  return {
    ...(cookieDomain ? { cookieDomain } : {}),
    ...(directOriginUrl ? { directOrigin: directOriginUrl.origin } : {}),
    originSecret,
    signingSecret,
    upstreamOrigin: origin.origin,
  };
}

function parseGatewayOrigin(value: string, name: string) {
  const origin = new URL(value);

  if (
    origin.pathname !== "/" ||
    origin.search ||
    origin.hash ||
    origin.username ||
    origin.password
  ) {
    throw new Error(`${name} must contain only an origin.`);
  }

  if (process.env.NODE_ENV === "production" && origin.protocol !== "https:") {
    throw new Error(`${name} must use HTTPS in production.`);
  }

  return origin;
}

function validateCookieDomain(
  value: string | undefined,
  directHostname: string,
) {
  if (!value) {
    throw new Error(
      "MEDIA_GATEWAY_COOKIE_DOMAIN is required when MEDIA_GATEWAY_DIRECT_ORIGIN is set.",
    );
  }

  const normalized = value.toLowerCase();
  const bare = normalized.startsWith(".") ? normalized.slice(1) : normalized;
  const host = directHostname.toLowerCase();

  if (!bare || (host !== bare && !host.endsWith(`.${bare}`))) {
    throw new Error(
      "MEDIA_GATEWAY_COOKIE_DOMAIN must match MEDIA_GATEWAY_DIRECT_ORIGIN.",
    );
  }

  return normalized;
}

function readRequiredEnv(name: string) {
  const value = process.env[name]?.trim();

  if (!value) {
    throw new Error(`${name} is not configured.`);
  }

  return value;
}

function readRequiredSecret(name: string) {
  const value = readRequiredEnv(name);

  if (value.length < minimumSecretLength) {
    throw new Error(
      `${name} must be at least ${minimumSecretLength} characters.`,
    );
  }

  return value;
}
