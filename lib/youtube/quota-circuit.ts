const DEFAULT_QUOTA_COOLDOWN_MS = 15 * 60 * 1_000;
const QUOTA_ERROR_REASONS = new Set([
  "dailyLimitExceeded",
  "quotaExceeded",
  "rateLimitExceeded",
]);

let quotaCircuitOpenUntilMs = 0;

export function isYouTubeQuotaCircuitOpen(nowMs = Date.now()) {
  return quotaCircuitOpenUntilMs > nowMs;
}

export function tripYouTubeQuotaCircuit(
  cooldownMs = DEFAULT_QUOTA_COOLDOWN_MS,
  nowMs = Date.now(),
) {
  quotaCircuitOpenUntilMs = Math.max(
    quotaCircuitOpenUntilMs,
    nowMs + Math.max(1_000, cooldownMs),
  );
}

export function resetYouTubeQuotaCircuitForTests() {
  quotaCircuitOpenUntilMs = 0;
}

export async function inspectYouTubeQuotaError(response: Response) {
  if (response.status !== 403 && response.status !== 429) {
    return false;
  }

  if (response.status === 429) {
    tripYouTubeQuotaCircuit();
    return true;
  }

  try {
    const payload = (await response.clone().json()) as {
      error?: {
        errors?: Array<{ reason?: unknown }>;
      };
    };
    const reasons = payload.error?.errors?.map((entry) => entry.reason) ?? [];
    const isQuotaError = reasons.some(
      (reason) => typeof reason === "string" && QUOTA_ERROR_REASONS.has(reason),
    );

    if (isQuotaError) {
      tripYouTubeQuotaCircuit();
      console.warn("[youtube:quota] circuit breaker opened", {
        reasons,
        status: response.status,
      });
      return true;
    }
  } catch {
    // Non-JSON 403 response; do not trip quota circuit on unrelated errors.
  }

  return false;
}
