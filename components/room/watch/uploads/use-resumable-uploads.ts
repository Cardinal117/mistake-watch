"use client";

import {
  useCallback,
  useEffect,
  useState,
  type Dispatch,
  type SetStateAction,
} from "react";

import {
  resolveMediaAssetDisplayState,
  resolveRecoverableUploadDisplayState,
  resolveUploadProgressDisplayState,
} from "@/lib/media/processing-display-state";
import type { SignalDisplayState } from "@/lib/status/display-state";
import type { MediaLibraryAsset, ResumableMediaUpload } from "../contracts";
import { captureAndUploadPoster } from "../media-hub/media-hub-helpers";
import { deriveUploadTitle } from "../presentation";
import { inspectUploadFile, readUploadDuration } from "./media-inspection";
import {
  markUploadSessionFailed,
  requestUploadFileSelection,
  uploadMultipartFileToR2,
  validateResumeFile,
} from "./upload-transport";
import type { ProcessingTrackerCallbacks } from "./use-processing-poller";

export function useResumableUploads({
  isOwner,
  setAssets,
  setUploadStatus,
  trackProcessingAsset,
  uploadFolderId,
}: {
  isOwner: boolean;
  setAssets: Dispatch<SetStateAction<MediaLibraryAsset[]>>;
  setUploadStatus: Dispatch<SetStateAction<SignalDisplayState | null>>;
  trackProcessingAsset: (
    assetId: string,
    callbacks?: ProcessingTrackerCallbacks,
  ) => void;
  uploadFolderId: string;
}) {
  const [resumableUploads, setResumableUploads] = useState<
    ResumableMediaUpload[]
  >([]);
  const [recoverableProgress, setRecoverableProgress] = useState<
    Record<string, SignalDisplayState>
  >({});

  const refreshResumableUploads = useCallback(async () => {
    if (!isOwner) {
      setResumableUploads([]);
      return;
    }

    const response = await fetch("/api/media/uploads/resumable", {
      cache: "no-store",
    });
    const payload = (await response.json()) as {
      error?: string;
      sessions?: ResumableMediaUpload[];
    };

    if (!response.ok) {
      throw new Error(payload.error ?? "Recoverable uploads could not load.");
    }

    setResumableUploads(payload.sessions ?? []);
  }, [isOwner]);

  useEffect(() => {
    if (!isOwner) {
      return;
    }

    let cancelled = false;

    async function loadResumableUploads() {
      try {
        const response = await fetch("/api/media/uploads/resumable", {
          cache: "no-store",
        });
        const payload = (await response.json()) as {
          sessions?: ResumableMediaUpload[];
        };

        if (!cancelled && response.ok) {
          setResumableUploads(payload.sessions ?? []);
        }
      } catch {
        // Recovery rows are helpful, but should not block the media hub.
      }
    }

    void loadResumableUploads();

    return () => {
      cancelled = true;
    };
  }, [isOwner]);

  function clearRecoverableProgressLater(sessionId: string) {
    window.setTimeout(() => {
      setRecoverableProgress((current) => {
        const next = { ...current };
        delete next[sessionId];
        return next;
      });
    }, 1600);
  }

  async function resumeUpload(session: ResumableMediaUpload) {
    if (!session.resumable) {
      setRecoverableProgress((current) => ({
        ...current,
        [session.id]: resolveRecoverableUploadDisplayState({
          ...session,
          resumable: false,
        }),
      }));
      return;
    }

    try {
      setRecoverableProgress((current) => ({
        ...current,
        [session.id]: resolveUploadProgressDisplayState({
          detail: "Choose the same local file to resume.",
          label: "Select file",
          phase: "blocked",
          progressPercent: session.progress,
        }),
      }));
      const file = await requestUploadFileSelection(session);

      validateResumeFile(session, file);

      const [clientInspection, durationSeconds] = await Promise.all([
        inspectUploadFile(file),
        readUploadDuration(file),
      ]);
      const retryResponse = await fetch(
        `/api/media/uploads/${session.id}/retry`,
        {
          method: "POST",
        },
      );
      const retryPayload = (await retryResponse.json()) as {
        error?: string;
        session?: ResumableMediaUpload;
      };

      if (!retryResponse.ok || !retryPayload.session) {
        throw new Error(retryPayload.error ?? "Upload could not be resumed.");
      }

      const resumedSession = retryPayload.session;
      setRecoverableProgress((current) => ({
        ...current,
        [resumedSession.id]: resolveUploadProgressDisplayState({
          detail: `Resuming ${resumedSession.fileName}`,
          label: "Resuming upload",
          phase: "uploading",
          progressPercent: resumedSession.progress,
        }),
      }));
      const completedParts = await uploadMultipartFileToR2({
        existingParts: resumedSession.completedParts,
        file,
        onProgress: (progress, detail) => {
          setRecoverableProgress((current) => ({
            ...current,
            [resumedSession.id]: resolveUploadProgressDisplayState({
              detail,
              label: "Uploading",
              phase: "uploading",
              progressPercent: progress,
            }),
          }));
        },
        partCount: resumedSession.partCount,
        partSizeBytes: resumedSession.partSizeBytes,
        uploadId: resumedSession.id,
      }).catch(async (error) => {
        await markUploadSessionFailed(
          resumedSession.id,
          error instanceof Error ? error.message : "Multipart upload failed.",
        ).catch(() => undefined);
        await refreshResumableUploads().catch(() => undefined);
        throw error;
      });

      setRecoverableProgress((current) => ({
        ...current,
        [resumedSession.id]: resolveUploadProgressDisplayState({
          detail: "Finalizing resumed multipart upload",
          label: "Finalizing upload",
          phase: "processing",
        }),
      }));

      const completeResponse = await fetch(
        `/api/media/uploads/${resumedSession.id}/complete`,
        {
          body: JSON.stringify({
            clientInspection,
            durationSeconds,
            folderId: uploadFolderId || null,
            multipartParts: completedParts,
            title: deriveUploadTitle(file.name),
          }),
          headers: { "Content-Type": "application/json" },
          method: "POST",
        },
      );
      const completePayload = (await completeResponse.json()) as {
        asset?: MediaLibraryAsset;
        error?: string;
      };

      if (!completeResponse.ok || !completePayload.asset) {
        throw new Error(
          completePayload.error ?? "Upload could not be completed.",
        );
      }

      const completedAsset = completePayload.asset;
      setAssets((current) => [completedAsset, ...current]);
      await refreshResumableUploads().catch(() => undefined);

      setRecoverableProgress((current) => ({
        ...current,
        [resumedSession.id]: resolveMediaAssetDisplayState(completedAsset),
      }));

      if (
        completedAsset.status === "ready" ||
        completedAsset.processingStatus === "not_required"
      ) {
        clearRecoverableProgressLater(resumedSession.id);
        if (completedAsset.posterStatus !== "ready") {
          void captureAndUploadPoster(completedAsset, (asset) => {
            setAssets((current) =>
              current.map((item) => (item.id === asset.id ? asset : item)),
            );
          });
        }
        return;
      }

      if (
        completedAsset.processingStatus === "approval_required" ||
        completedAsset.processingRequiresApproval
      ) {
        clearRecoverableProgressLater(resumedSession.id);
        return;
      }

      trackProcessingAsset(completedAsset.id, {
        onError: (message) => {
          setRecoverableProgress((current) => ({
            ...current,
            [resumedSession.id]: resolveUploadProgressDisplayState({
              detail: message,
              phase: "failed",
            }),
          }));
        },
        onReady: (readyAsset) => {
          setRecoverableProgress((current) => ({
            ...current,
            [resumedSession.id]: resolveMediaAssetDisplayState(readyAsset),
          }));
          clearRecoverableProgressLater(resumedSession.id);
        },
        onStatus: (status) => {
          setRecoverableProgress((current) => ({
            ...current,
            [resumedSession.id]: status,
          }));
        },
      });
    } catch (error) {
      setRecoverableProgress((current) => ({
        ...current,
        [session.id]: resolveUploadProgressDisplayState({
          detail:
            error instanceof Error
              ? error.message
              : "Upload could not be resumed.",
          phase: "failed",
          progressPercent:
            current[session.id]?.progressPercent ?? session.progress,
        }),
      }));
    }
  }

  async function cancelUpload(session: ResumableMediaUpload) {
    const confirmed = window.confirm(
      `Cancel "${session.fileName}" and clean up the incomplete R2 upload?`,
    );

    if (!confirmed) {
      return;
    }

    const response = await fetch(`/api/media/uploads/${session.id}/abort`, {
      method: "POST",
    });
    const payload = (await response.json().catch(() => ({}))) as {
      error?: string;
    };

    if (!response.ok) {
      setUploadStatus(
        resolveUploadProgressDisplayState({
          detail: payload.error ?? "Upload could not be cancelled.",
          label: "Cancel failed",
          phase: "failed",
          progressPercent: session.progress,
        }),
      );
      return;
    }

    setResumableUploads((current) =>
      current.filter((item) => item.id !== session.id),
    );
    setRecoverableProgress((current) => {
      const next = { ...current };
      delete next[session.id];
      return next;
    });
    setUploadStatus(
      resolveUploadProgressDisplayState({
        detail: `${session.fileName} was cancelled and cleanup was requested.`,
        label: "Upload cancelled",
        phase: "ready",
      }),
    );
  }

  return {
    cancelUpload,
    recoverableProgress,
    refreshResumableUploads,
    resumableUploads,
    resumeUpload,
  };
}
