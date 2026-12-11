"use client";

import { resolveMediaAssetDisplayState } from "@/lib/media/processing-display-state";
import type { SignalDisplayState } from "@/lib/status/display-state";
import type { MediaLibraryAsset } from "../contracts";

type ProcessingEvent = {
  message: string | null;
  status: string;
  taskName: string | null;
  taskOperation: string | null;
};

const MAX_TRANSIENT_ERRORS = 3;

function sleepAbortable(ms: number, signal?: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    if (signal?.aborted) {
      reject(createAbortError());
      return;
    }

    const onAbort = () => {
      window.clearTimeout(timer);
      reject(createAbortError());
    };
    const timer = window.setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);

    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

function createAbortError() {
  const error = new Error("Processing poll aborted.");
  error.name = "AbortError";
  return error;
}

export function isAbortError(error: unknown) {
  return (
    error !== null &&
    typeof error === "object" &&
    "name" in error &&
    (error as { name?: unknown }).name === "AbortError"
  );
}

export async function pollMediaProcessing(
  assetId: string,
  onStatus: (status: SignalDisplayState) => void,
  options?: { signal?: AbortSignal },
) {
  const startedAt = Date.now();
  const timeoutMs = 45 * 60 * 1000;
  let attempts = 0;
  let transientFailures = 0;

  while (Date.now() - startedAt < timeoutMs) {
    attempts += 1;
    await sleepAbortable(attempts < 3 ? 1500 : 4000, options?.signal);

    let response: Response;
    try {
      response = await fetch(`/api/media/assets/${assetId}/processing`, {
        cache: "no-store",
        signal: options?.signal,
      });
    } catch (error) {
      if (isAbortError(error)) {
        throw error;
      }
      transientFailures += 1;
      if (transientFailures >= MAX_TRANSIENT_ERRORS) {
        throw error;
      }
      continue;
    }

    if (response.status >= 500) {
      transientFailures += 1;
      if (transientFailures >= MAX_TRANSIENT_ERRORS) {
        throw new Error("Processing status could not be loaded.");
      }
      continue;
    }

    const payload = (await response.json()) as {
      asset?: MediaLibraryAsset;
      error?: string;
      events?: ProcessingEvent[];
    };

    if (!response.ok || !payload.asset) {
      throw new Error(
        payload.error ?? "Processing status could not be loaded.",
      );
    }

    transientFailures = 0;
    const latestEvent = payload.events?.[0];
    const status = payload.asset.processingStatus ?? payload.asset.status;

    if (payload.asset.status === "ready" || status === "ready") {
      onStatus(
        resolveMediaAssetDisplayState({
          ...payload.asset,
          latestEvent: "CloudConvert finished. Preparing library item.",
        }),
      );
      return payload.asset;
    }

    if (payload.asset.status === "failed" || status === "failed") {
      throw new Error(
        payload.asset.processingErrorMessage ??
          latestEvent?.message ??
          "CloudConvert could not process this video.",
      );
    }

    onStatus(
      resolveMediaAssetDisplayState({
        ...payload.asset,
        latestEvent: formatProcessingStatus(
          latestEvent,
          status ?? "processing",
        ),
      }),
    );
  }

  throw new Error(
    "Video processing is taking longer than expected. Check the uploaded item status later.",
  );
}

function formatProcessingStatus(
  event: ProcessingEvent | undefined,
  status: string,
) {
  if (event?.message) {
    return event.message;
  }

  if (event?.taskOperation === "convert") {
    return "CloudConvert is creating a browser-safe MP4.";
  }

  if (event?.taskOperation === "thumbnail") {
    return "CloudConvert is creating the thumbnail.";
  }

  if (event?.taskOperation === "export/s3") {
    return "CloudConvert is exporting processed media to R2.";
  }

  return status === "queued"
    ? "CloudConvert job is queued."
    : "CloudConvert is processing the video.";
}
