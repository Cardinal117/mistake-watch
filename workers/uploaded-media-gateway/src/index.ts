type R2Range = {
  length?: number;
  offset?: number;
  suffix?: number;
};

type R2ObjectBodyLike = {
  body: BodyInit;
  httpEtag?: string;
  range?: {
    length: number;
    offset: number;
  };
  size: number;
  writeHttpMetadata(headers: Headers): void;
};

type R2HeadLike = {
  httpEtag?: string;
  size: number;
  writeHttpMetadata?(headers: Headers): void;
};

type R2BucketLike = {
  get(
    key: string,
    options?: { range?: R2Range },
  ): Promise<R2ObjectBodyLike | null>;
  head(key: string): Promise<R2HeadLike | null>;
};

export type UploadedMediaGatewayEnv = {
  AUTHORIZATION_CACHE_TTL_SECONDS?: string;
  AUTHORIZATION_ORIGIN: string;
  MEDIA_BUCKET: R2BucketLike;
  MEDIA_GATEWAY_ORIGIN_SECRET: string;
};

type GatewayDependencies = {
  fetch: typeof fetch;
  now?: () => number;
  reportRequest?: (metric: GatewayRequestMetric) => void;
  reportAuthorizationFailure?: (
    diagnostic: AuthorizationFailureDiagnostic,
  ) => void;
};

type GatewayRequestMetric = {
  authorizationMs: number | null;
  authorizationOutcome:
    | "not_attempted"
    | "allowed"
    | "allowed_cached"
    | "denied"
    | "timeout"
    | "fetch_exception"
    | "upstream_status"
    | "malformed_success";
  requestKind: "full" | "head" | "range" | "invalid";
  r2GetAttempts: number;
  r2HeadAttempts: number;
  status: number;
};

type AuthorizationFailureDiagnostic =
  | {
      kind: AuthorizationFetchExceptionKind;
      originHealth: AuthorizationOriginHealthDiagnostic;
      reason: "fetch_exception";
    }
  | { reason: "upstream_status"; status: number }
  | { reason: "malformed_success"; status: number };

type AuthorizationOriginHealthDiagnostic =
  | {
      outcome: "response";
      status: number;
    }
  | {
      kind: AuthorizationFetchExceptionKind;
      outcome: "fetch_exception";
    };

type AuthorizationFetchExceptionKind =
  | "invalid_fetch_receiver"
  | "network_connection_lost"
  | "worker_loop"
  | "same_zone_worker_fetch"
  | "host_access_denied"
  | "cloudflare_ip_blocked"
  | "runtime_unavailable"
  | "unsupported_cache_mode"
  | "unknown";

const authorizationTimeoutMs = 5_000;
const healthProbeTimeoutMs = 2_000;
const defaultAuthorizationCacheTtlSeconds = 45;
const maxAuthorizationCacheTtlSeconds = 60;
const maxAuthorizationCacheEntries = 1_000;

const mediaCookieName = "__Secure-mw_media_access";

type CachedAuthorization = {
  contentType: string | null;
  expiresAtMs: number;
  objectKey: string;
};

const authorizationCache = new Map<string, CachedAuthorization>();

export function clearAuthorizationCacheForTests() {
  authorizationCache.clear();
  authorizing.clear();
}

const uploadedMediaGateway = {
  fetch(request: Request, env: UploadedMediaGatewayEnv) {
    return handleRangeGatewayRequest(request, env);
  },
};

export default uploadedMediaGateway;

export async function handleRangeGatewayRequest(
  request: Request,
  env: UploadedMediaGatewayEnv,
  dependencies: GatewayDependencies = {
    // Native Worker fetch requires the global receiver, not this object.
    fetch: (...args) => globalThis.fetch(...args),
    reportAuthorizationFailure,
    reportRequest: (metric) => console.info("[media-gateway] request", metric),
  },
) {
  const range = parseRangeHeader(request.headers.get("Range"));
  const metric: GatewayRequestMetric = {
    authorizationMs: null,
    authorizationOutcome: "not_attempted",
    requestKind:
      request.method === "HEAD"
        ? "head"
        : range === "invalid"
          ? "invalid"
          : range
            ? "range"
            : "full",
    r2GetAttempts: 0,
    r2HeadAttempts: 0,
    status: 500,
  };
  try {
    const response = await serveRangeGatewayRequest(
      request,
      env,
      dependencies,
      metric,
    );
    metric.status = response.status;
    return response;
  } finally {
    // Record response creation, never wait for or consume the media stream.
    try {
      dependencies.reportRequest?.({ ...metric });
    } catch {
      // Observability must not alter delivery or expose a reporter exception.
    }
  }
}

async function serveRangeGatewayRequest(
  request: Request,
  env: UploadedMediaGatewayEnv,
  dependencies: GatewayDependencies,
  metric: GatewayRequestMetric,
) {
  if (request.method !== "GET" && request.method !== "HEAD") {
    return privateResponse("Method not allowed.", 405, {
      Allow: "GET, HEAD",
    });
  }

  const requestUrl = new URL(request.url);
  const pathMatch = /^\/room-sessions\/([^/]+)\/content$/.exec(
    requestUrl.pathname,
  );

  if (!pathMatch) {
    return privateResponse("Not found.", 404);
  }

  const requestedRange = parseRangeHeader(request.headers.get("Range"));

  if (requestedRange === "invalid") {
    return privateResponse("Requested range is not supported.", 416);
  }

  let sessionId: string;

  try {
    sessionId = decodeURIComponent(pathMatch[1]);
  } catch {
    return privateResponse("Invalid media session path.", 400);
  }

  if (!sessionId || sessionId.length > 200) {
    return privateResponse("Invalid media session path.", 400);
  }

  const credential = readCookie(request.headers.get("Cookie"), mediaCookieName);

  if (!credential || credential.length > 4_096) {
    return privateResponse("Media authorization is required.", 401);
  }

  const authorization = await authorizeRequest({
    credential,
    dependencies,
    env,
    metric,
    sessionId,
  });

  if (!authorization.allowed) {
    return privateResponse(
      authorization.status === 403
        ? "Media access is not allowed."
        : "Media authorization is unavailable.",
      authorization.status,
    );
  }

  if (request.method === "HEAD") {
    let headObject: R2HeadLike | null;

    try {
      metric.r2HeadAttempts += 1;
      headObject = await env.MEDIA_BUCKET.head(authorization.objectKey);
    } catch {
      return privateResponse("Media storage is unavailable.", 502);
    }

    if (!headObject) {
      return privateResponse("Media object was not found.", 404);
    }

    const headers = buildMediaObjectHeaders(headObject, authorization);
    headers.set("Content-Length", String(headObject.size));
    return new Response(null, { headers, status: 200 });
  }

  const ifRange = request.headers.get("If-Range")?.trim() || null;
  let effectiveRange = requestedRange;
  let object: R2ObjectBodyLike | null;

  try {
    metric.r2GetAttempts += 1;
    object = await env.MEDIA_BUCKET.get(authorization.objectKey, {
      range: effectiveRange ?? undefined,
    });

    if (
      object &&
      effectiveRange &&
      ifRange &&
      !matchesIfRangeEtag(ifRange, object.httpEtag)
    ) {
      effectiveRange = null;
      metric.r2GetAttempts += 1;
      object = await env.MEDIA_BUCKET.get(authorization.objectKey);
    }
  } catch (error) {
    if (effectiveRange && isInvalidRangeError(error)) {
      metric.r2HeadAttempts += 1;
      const metadata = await env.MEDIA_BUCKET.head(
        authorization.objectKey,
      ).catch(() => null);

      return privateResponse("Media range could not be satisfied.", 416, {
        ...(metadata ? { "Content-Range": `bytes */${metadata.size}` } : {}),
      });
    }

    return privateResponse("Media storage is unavailable.", 502);
  }

  if (!object) {
    return privateResponse("Media object was not found.", 404);
  }

  const headers = buildMediaObjectHeaders(object, authorization);
  headers.set("Content-Length", String(object.range?.length ?? object.size));

  if (effectiveRange) {
    if (!object.range) {
      return privateResponse("Media range could not be satisfied.", 416, {
        "Content-Range": `bytes */${object.size}`,
      });
    }

    const end = object.range.offset + object.range.length - 1;
    headers.set(
      "Content-Range",
      `bytes ${object.range.offset}-${end}/${object.size}`,
    );
  }

  return new Response(object.body, {
    headers,
    status: effectiveRange ? 206 : 200,
  });
}

function buildMediaObjectHeaders(
  object: Pick<R2HeadLike, "httpEtag" | "writeHttpMetadata">,
  authorization: { contentType: string | null },
) {
  const headers = privateHeaders();

  object.writeHttpMetadata?.(headers);
  // Stored object metadata must never make private media cacheable.
  for (const [name, value] of privateHeaders()) {
    headers.set(name, value);
  }
  headers.set("Accept-Ranges", "bytes");
  headers.set("X-Content-Type-Options", "nosniff");

  const storedContentType = headers
    .get("Content-Type")
    ?.split(";")[0]
    ?.trim()
    .toLowerCase();

  if (
    authorization.contentType &&
    (!storedContentType || storedContentType === "application/octet-stream")
  ) {
    headers.set("Content-Type", authorization.contentType);
  }

  if (object.httpEtag) {
    headers.set("ETag", object.httpEtag);
  }

  return headers;
}

function matchesIfRangeEtag(ifRange: string, httpEtag?: string) {
  if (!httpEtag || ifRange.startsWith("W/") || httpEtag.startsWith("W/")) {
    return false;
  }

  return ifRange === httpEtag;
}

type AuthorizationInput = {
  credential: string;
  dependencies: GatewayDependencies;
  env: UploadedMediaGatewayEnv;
  metric: GatewayRequestMetric;
  sessionId: string;
};
type Authorization =
  | {
      allowed: true;
      contentType: string | null;
      objectKey: string;
    }
  | {
      allowed: false;
      status: 403 | 503;
    };
const authorizing = new Map<string, Promise<Authorization>>();

async function authorizeRequest(
  input: AuthorizationInput,
): Promise<Authorization> {
  const cacheTtlMs = readAuthorizationCacheTtlMs(
    input.env.AUTHORIZATION_CACHE_TTL_SECONDS,
  );
  const cacheKey =
    cacheTtlMs > 0
      ? await buildAuthorizationCacheKey(
          input.env.AUTHORIZATION_ORIGIN,
          input.sessionId,
          input.credential,
        )
      : null;

  if (cacheKey) {
    const cached = authorizationCache.get(cacheKey);
    if (cached) {
      if (cached.expiresAtMs > Date.now()) {
        input.metric.authorizationMs = 0;
        input.metric.authorizationOutcome = "allowed_cached";
        return {
          allowed: true,
          contentType: cached.contentType,
          objectKey: cached.objectKey,
        };
      }
      authorizationCache.delete(cacheKey);
    }
  }

  if (!cacheKey) return authorizeAtOrigin(input, cacheKey, cacheTtlMs);
  const pending = authorizing.get(cacheKey);
  if (pending) {
    const start = Date.now();
    const decision = await pending;
    input.metric.authorizationMs = Date.now() - start;
    input.metric.authorizationOutcome = decision.allowed
      ? "allowed_cached"
      : decision.status === 403
        ? "denied"
        : "upstream_status";
    return decision;
  }
  const request = authorizeAtOrigin(input, cacheKey, cacheTtlMs);
  authorizing.set(cacheKey, request);
  try {
    return await request;
  } finally {
    authorizing.delete(cacheKey);
  }
}

async function authorizeAtOrigin(
  input: AuthorizationInput,
  cacheKey: string | null,
  cacheTtlMs: number,
): Promise<Authorization> {
  let response: Response;
  const now = input.dependencies.now ?? (() => performance.now());
  const startedAt = now();
  const signal = AbortSignal.timeout(authorizationTimeoutMs);
  const record = (outcome: GatewayRequestMetric["authorizationOutcome"]) => {
    input.metric.authorizationMs = Math.max(0, Math.round(now() - startedAt));
    input.metric.authorizationOutcome = outcome;
  };

  try {
    response = await input.dependencies.fetch(
      new URL(
        "/api/internal/media/range-authorize",
        input.env.AUTHORIZATION_ORIGIN,
      ),
      {
        body: JSON.stringify({
          credential: input.credential,
          sessionId: input.sessionId,
        }),
        headers: {
          Authorization: `Bearer ${input.env.MEDIA_GATEWAY_ORIGIN_SECRET}`,
          "Content-Type": "application/json",
        },
        method: "POST",
        signal,
      },
    );
  } catch (error) {
    record(
      signal.aborted || isTimeoutError(error) ? "timeout" : "fetch_exception",
    );
    input.dependencies.reportAuthorizationFailure?.({
      kind: classifyAuthorizationFetchException(error),
      originHealth: await probeAuthorizationOriginHealth({
        dependencies: input.dependencies,
        origin: input.env.AUTHORIZATION_ORIGIN,
      }),
      reason: "fetch_exception",
    });

    return { allowed: false, status: 503 };
  }

  if (!response.ok) {
    record(
      response.status === 401 || response.status === 403
        ? "denied"
        : "upstream_status",
    );
    if (response.status !== 401 && response.status !== 403) {
      input.dependencies.reportAuthorizationFailure?.({
        reason: "upstream_status",
        status: response.status,
      });
    }

    return {
      allowed: false,
      status: response.status === 401 || response.status === 403 ? 403 : 503,
    };
  }

  let bodyTimedOut = false;
  const payload = (await response.json().catch((error: unknown) => {
    bodyTimedOut = signal.aborted || isTimeoutError(error);
    return null;
  })) as {
    contentType?: unknown;
    objectKey?: unknown;
  } | null;

  if (!payload || typeof payload.objectKey !== "string" || !payload.objectKey) {
    record(bodyTimedOut ? "timeout" : "malformed_success");
    input.dependencies.reportAuthorizationFailure?.({
      reason: "malformed_success",
      status: response.status,
    });

    return { allowed: false, status: 503 };
  }

  const contentType =
    typeof payload.contentType === "string" && payload.contentType
      ? payload.contentType
      : null;

  if (cacheKey && cacheTtlMs > 0) {
    const credentialRemainingMs = readCredentialRemainingMs(input.credential);
    const effectiveTtlMs =
      credentialRemainingMs === null
        ? cacheTtlMs
        : Math.min(cacheTtlMs, credentialRemainingMs);

    if (effectiveTtlMs > 0) {
      if (authorizationCache.size >= maxAuthorizationCacheEntries) {
        const oldestKey = authorizationCache.keys().next().value;
        if (oldestKey) {
          authorizationCache.delete(oldestKey);
        }
      }
      authorizationCache.set(cacheKey, {
        contentType,
        expiresAtMs: Date.now() + effectiveTtlMs,
        objectKey: payload.objectKey,
      });
    }
  }

  record("allowed");
  return {
    allowed: true,
    contentType,
    objectKey: payload.objectKey,
  };
}

function readAuthorizationCacheTtlMs(value?: string) {
  if (value === undefined || value.trim() === "") {
    return defaultAuthorizationCacheTtlSeconds * 1_000;
  }

  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed <= 0) {
    return 0;
  }

  return Math.min(parsed, maxAuthorizationCacheTtlSeconds) * 1_000;
}

async function buildAuthorizationCacheKey(
  origin: string,
  sessionId: string,
  credential: string,
) {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(`${origin}\0${sessionId}\0${credential}`),
  );

  return [...new Uint8Array(digest)]
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}

function readCredentialRemainingMs(credential: string) {
  const dot = credential.indexOf(".");
  if (dot <= 0) {
    return null;
  }

  try {
    const base64 = credential
      .slice(0, dot)
      .replaceAll("-", "+")
      .replaceAll("_", "/");
    const padded = base64 + "=".repeat((4 - (base64.length % 4)) % 4);
    const parsed = JSON.parse(atob(padded)) as { expiresAt?: unknown };
    if (
      typeof parsed.expiresAt === "number" &&
      Number.isFinite(parsed.expiresAt)
    ) {
      return Math.max(0, parsed.expiresAt - Date.now());
    }
  } catch {
    // Non-JSON test credentials use the configured cache TTL.
  }

  return null;
}

function isTimeoutError(error: unknown) {
  return error instanceof Error && error.name === "TimeoutError";
}

async function probeAuthorizationOriginHealth(input: {
  dependencies: GatewayDependencies;
  origin: string;
}): Promise<AuthorizationOriginHealthDiagnostic> {
  try {
    const response = await input.dependencies.fetch(
      new URL("/api/health", input.origin),
      { method: "GET", signal: AbortSignal.timeout(healthProbeTimeoutMs) },
    );

    return { outcome: "response", status: response.status };
  } catch (error) {
    return {
      kind: classifyAuthorizationFetchException(error),
      outcome: "fetch_exception",
    };
  }
}

function parseRangeHeader(value: string | null): R2Range | "invalid" | null {
  if (!value) {
    return null;
  }

  if (value.includes(",")) {
    return "invalid";
  }

  const match = /^bytes=(\d*)-(\d*)$/.exec(value.trim());

  if (!match || (!match[1] && !match[2])) {
    return "invalid";
  }

  if (!match[1]) {
    const suffix = Number(match[2]);

    return Number.isSafeInteger(suffix) && suffix > 0 ? { suffix } : "invalid";
  }

  const offset = Number(match[1]);

  if (!Number.isSafeInteger(offset) || offset < 0) {
    return "invalid";
  }

  if (!match[2]) {
    return { offset };
  }

  const end = Number(match[2]);

  if (!Number.isSafeInteger(end) || end < offset) {
    return "invalid";
  }

  return { length: end - offset + 1, offset };
}

function readCookie(header: string | null, name: string) {
  if (!header) {
    return null;
  }

  for (const entry of header.split(";")) {
    const separator = entry.indexOf("=");

    if (separator < 0) {
      continue;
    }

    const candidateName = entry.slice(0, separator).trim();

    if (candidateName === name) {
      return entry.slice(separator + 1).trim() || null;
    }
  }

  return null;
}

function privateResponse(
  body: string,
  status: number,
  additionalHeaders?: HeadersInit,
) {
  const headers = privateHeaders();

  for (const [name, value] of new Headers(additionalHeaders)) {
    headers.set(name, value);
  }

  return new Response(body, { headers, status });
}

function privateHeaders() {
  return new Headers({
    "Cache-Control": "private, no-store",
    "Referrer-Policy": "no-referrer",
    Vary: "Cookie, Range",
  });
}

function reportAuthorizationFailure(
  diagnostic: AuthorizationFailureDiagnostic,
) {
  console.warn("[media-gateway] authorization unavailable", diagnostic);
}

function classifyAuthorizationFetchException(
  error: unknown,
): AuthorizationFetchExceptionKind {
  const message =
    error instanceof Error
      ? error.message
      : typeof error === "string"
        ? error
        : "";

  if (/illegal invocation/i.test(message)) {
    return "invalid_fetch_receiver";
  }

  if (/network connection lost/i.test(message)) {
    return "network_connection_lost";
  }

  if (/\b1019\b|loop limit/i.test(message)) {
    return "worker_loop";
  }

  if (/\b1042\b|same[- ]zone.+worker/i.test(message)) {
    return "same_zone_worker_fetch";
  }

  if (/\b1021\b|host (?:it )?cannot access/i.test(message)) {
    return "host_access_denied";
  }

  if (/\b1024\b|cloudflare-owned ip/i.test(message)) {
    return "cloudflare_ip_blocked";
  }

  if (/daemondown/i.test(message)) {
    return "runtime_unavailable";
  }

  if (/unsupported cache mode/i.test(message)) {
    return "unsupported_cache_mode";
  }

  return "unknown";
}

function isInvalidRangeError(error: unknown) {
  if (!error || typeof error !== "object") {
    return false;
  }

  const candidate = error as { code?: unknown; message?: unknown };

  return (
    candidate.code === 10039 ||
    (typeof candidate.message === "string" &&
      /InvalidRange|10039|range.+416/i.test(candidate.message))
  );
}
