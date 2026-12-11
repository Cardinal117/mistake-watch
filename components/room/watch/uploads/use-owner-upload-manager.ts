"use client";

import {
  useRef,
  useState,
  type Dispatch,
  type SetStateAction,
} from "react";

import {
  resolveMediaAssetDisplayState,
  resolveUploadProgressDisplayState,
} from "@/lib/media/processing-display-state";
import type { SignalDisplayState } from "@/lib/status/display-state";
import type {
  BatchUploadItem,
  MediaLibraryAsset,
  WatchMediaHubTab,
} from "../contracts";
import { approveAssetProcessing } from "../media-hub/media-hub-helpers";
import { createClientId } from "../presentation";
import { executeOwnerUploadFile } from "./execute-owner-upload";
import { useProcessingPoller } from "./use-processing-poller";
import { useResumableUploads } from "./use-resumable-uploads";

type OwnerUploadManagerOptions = {
  isOwner: boolean;
  setActiveHubTab: Dispatch<SetStateAction<WatchMediaHubTab>>;
  setAssets: Dispatch<SetStateAction<MediaLibraryAsset[]>>;
  uploadFolderId: string;
};

export function useOwnerUploadManager({
  isOwner,
  setActiveHubTab,
  setAssets,
  uploadFolderId,
}: OwnerUploadManagerOptions) {
  const [batchUploads, setBatchUploads] = useState<BatchUploadItem[]>([]);
  const [batchPaused, setBatchPaused] = useState(false);
  const [uploadStatus, setUploadStatus] = useState<SignalDisplayState | null>(
    null,
  );
  const batchUploadsRef = useRef<BatchUploadItem[]>([]);
  const batchProcessingRef = useRef(false);
  const batchPausedRef = useRef(false);
  const { trackProcessingAsset } = useProcessingPoller(setAssets);
  const {
    cancelUpload,
    recoverableProgress,
    refreshResumableUploads,
    resumableUploads,
    resumeUpload,
  } = useResumableUploads({
    isOwner,
    setAssets,
    setUploadStatus,
    trackProcessingAsset,
    uploadFolderId,
  });

  function updateBatchUploads(
    updater: (current: BatchUploadItem[]) => BatchUploadItem[],
  ) {
    setBatchUploads((current) => {
      const next = updater(current);
      batchUploadsRef.current = next;
      return next;
    });
  }

  function updateBatchUploadItem(
    itemId: string,
    updater: (item: BatchUploadItem) => BatchUploadItem,
  ) {
    updateBatchUploads((current) =>
      current.map((item) => (item.id === itemId ? updater(item) : item)),
    );
  }

  function trackBatchItemProcessing(itemId: string, assetId: string) {
    trackProcessingAsset(assetId, {
      onError: (message) => {
        updateBatchUploadItem(itemId, (entry) => ({
          ...entry,
          displayState: resolveUploadProgressDisplayState({
            detail: message,
            phase: "failed",
          }),
          error: message,
          status: "failed",
        }));
      },
      onReady: (readyAsset) => {
        updateBatchUploadItem(itemId, (entry) => ({
          ...entry,
          displayState: resolveMediaAssetDisplayState(readyAsset),
          status: "ready",
        }));
      },
      onStatus: (status) => {
        updateBatchUploadItem(itemId, (entry) => ({
          ...entry,
          displayState: status,
        }));
      },
    });
  }

  function enqueueBatchFiles(files: File[]) {
    if (!isOwner) {
      setUploadStatus(
        resolveUploadProgressDisplayState({
          detail: "Only the owner account can upload first-party media.",
          label: "Upload blocked",
          phase: "blocked",
        }),
      );
      return;
    }

    if (!files.length) {
      return;
    }

    const folderId = uploadFolderId || null;
    const queuedItems = files.map((file) => ({
      displayState: resolveUploadProgressDisplayState({
        detail: `${file.name} is waiting for its turn.`,
        label: "Waiting",
        phase: "queued",
      }),
      file,
      fileName: file.name,
      fileSizeBytes: file.size,
      folderId,
      id: createClientId("upload"),
      status: "waiting" as const,
    }));
    const nextItems = [...batchUploadsRef.current, ...queuedItems];
    batchUploadsRef.current = nextItems;
    setBatchUploads(nextItems);
    setUploadStatus(null);
    setActiveHubTab("uploads");
    window.setTimeout(runBatchUploadQueue, 0);
  }

  async function runBatchUploadQueue() {
    if (batchPausedRef.current || batchProcessingRef.current) {
      return;
    }

    const nextItem = batchUploadsRef.current.find(
      (item) => item.status === "waiting",
    );

    if (!nextItem) {
      return;
    }

    batchProcessingRef.current = true;
    updateBatchUploadItem(nextItem.id, (item) => ({
      ...item,
      displayState: resolveUploadProgressDisplayState({
        detail: `Preparing ${item.fileName}`,
        label: "Preparing upload",
        phase: "loading",
      }),
      status: "active",
    }));

    try {
      const completedAsset = await executeOwnerUploadFile({
        refreshResumableUploads,
        setAssets,
        file: nextItem.file,
        folderId: nextItem.folderId,
        onAssetReady: (asset) => {
          updateBatchUploadItem(nextItem.id, (item) => ({
            ...item,
            assetId: asset.id,
          }));
        },
        onStatus: (state) => {
          updateBatchUploadItem(nextItem.id, (item) => ({
            ...item,
            displayState: state,
          }));
        },
      });
      const displayState = resolveMediaAssetDisplayState(completedAsset);
      const isReady =
        completedAsset.status === "ready" ||
        completedAsset.processingStatus === "not_required";
      const isBlocked =
        displayState.state === "blocked" ||
        completedAsset.processingStatus === "approval_required" ||
        completedAsset.processingRequiresApproval;

      updateBatchUploadItem(nextItem.id, (item) => ({
        ...item,
        assetId: completedAsset.id,
        displayState,
        status: isReady ? "ready" : isBlocked ? "blocked" : "processing",
      }));

      if (!isReady && !isBlocked) {
        trackBatchItemProcessing(nextItem.id, completedAsset.id);
      }
    } catch (error) {
      const message =
        error instanceof Error ? error.message : "Upload could not complete.";
      updateBatchUploadItem(nextItem.id, (item) => ({
        ...item,
        displayState: resolveUploadProgressDisplayState({
          detail: message,
          phase: "failed",
          progressPercent: item.displayState.progressPercent,
        }),
        error: message,
        status: "failed",
      }));
      await refreshResumableUploads().catch(() => undefined);
    } finally {
      batchProcessingRef.current = false;
      window.setTimeout(runBatchUploadQueue, 0);
    }
  }

  function retryBatchUpload(itemId: string) {
    updateBatchUploadItem(itemId, (item) => ({
      ...item,
      displayState: resolveUploadProgressDisplayState({
        detail: `${item.fileName} is waiting for retry.`,
        label: "Waiting",
        phase: "queued",
      }),
      error: undefined,
      status: "waiting",
    }));
    window.setTimeout(runBatchUploadQueue, 0);
  }

  function setBatchUploadPaused(paused: boolean) {
    batchPausedRef.current = paused;
    setBatchPaused(paused);

    if (!paused) {
      window.setTimeout(runBatchUploadQueue, 0);
    }
  }

  async function approveBatchUploadConversion(itemId: string) {
    const item = batchUploadsRef.current.find((entry) => entry.id === itemId);

    if (!item?.assetId) {
      updateBatchUploadItem(itemId, (entry) => ({
        ...entry,
        displayState: resolveUploadProgressDisplayState({
          detail: "This item has no media asset to approve yet.",
          phase: "failed",
        }),
        status: "failed",
      }));
      return;
    }

    updateBatchUploadItem(itemId, (entry) => ({
      ...entry,
      displayState: resolveUploadProgressDisplayState({
        detail: "Starting approved CloudConvert processing.",
        label: "Starting conversion",
        phase: "queued",
      }),
      status: "processing",
    }));

    try {
      const approvedAsset = await approveAssetProcessing(item.assetId);
      setAssets((current) =>
        current.map((asset) =>
          asset.id === approvedAsset.id ? approvedAsset : asset,
        ),
      );
      updateBatchUploadItem(itemId, (entry) => ({
        ...entry,
        displayState: resolveMediaAssetDisplayState(approvedAsset),
        status: approvedAsset.status === "ready" ? "ready" : "processing",
      }));
      if (approvedAsset.status !== "ready") {
        trackBatchItemProcessing(itemId, approvedAsset.id);
      }
    } catch (error) {
      const message =
        error instanceof Error
          ? error.message
          : "Approved conversion could not start.";
      updateBatchUploadItem(itemId, (entry) => ({
        ...entry,
        displayState: resolveUploadProgressDisplayState({
          detail: message,
          phase: "failed",
        }),
        error: message,
        status: "failed",
      }));
    }
  }

  async function approveAllBlockedBatchUploads() {
    const blockedIds = batchUploadsRef.current
      .filter((item) => item.status === "blocked")
      .map((item) => item.id);

    for (const id of blockedIds) {
      await approveBatchUploadConversion(id);
    }
  }

  async function approveAssetConversion(assetId: string) {
    try {
      setUploadStatus(
        resolveUploadProgressDisplayState({
          detail: "Starting approved CloudConvert processing.",
          label: "Starting conversion",
          phase: "queued",
        }),
      );
      const approvedAsset = await approveAssetProcessing(assetId);
      setAssets((current) =>
        current.map((item) =>
          item.id === approvedAsset.id ? approvedAsset : item,
        ),
      );
      setUploadStatus(resolveMediaAssetDisplayState(approvedAsset));

      if (approvedAsset.status !== "ready") {
        trackProcessingAsset(approvedAsset.id, {
          onError: (message) => {
            setUploadStatus(
              resolveUploadProgressDisplayState({
                detail: message,
                phase: "failed",
              }),
            );
          },
          onReady: (readyAsset) => {
            setUploadStatus(resolveMediaAssetDisplayState(readyAsset));
          },
          onStatus: (status) => {
            setUploadStatus(status);
          },
        });
      }
    } catch (error) {
      setUploadStatus(
        resolveUploadProgressDisplayState({
          detail:
            error instanceof Error
              ? error.message
              : "Approved conversion could not start.",
          phase: "failed",
        }),
      );
    }
  }

  function cancelBatchUpload(itemId: string) {
    updateBatchUploadItem(itemId, (item) => {
      if (item.status === "active") {
        return {
          ...item,
          displayState: resolveUploadProgressDisplayState({
            detail:
              "Active browser transfers cannot be safely cancelled here. It will finish or fail normally.",
            label: "Active upload",
            phase: "uploading",
            progressPercent: item.displayState.progressPercent,
          }),
        };
      }

      return {
        ...item,
        displayState: resolveUploadProgressDisplayState({
          detail: `${item.fileName} was removed from the batch queue.`,
          label: "Cancelled",
          phase: "ready",
        }),
        status: "cancelled",
      };
    });
  }

  function clearCompletedBatchUploads() {
    updateBatchUploads((current) =>
      current.filter(
        (item) => item.status !== "ready" && item.status !== "cancelled",
      ),
    );
  }

  function cancelWaitingBatchUploads() {
    updateBatchUploads((current) =>
      current.map((item) =>
        item.status === "waiting" || item.status === "failed"
          ? {
              ...item,
              displayState: resolveUploadProgressDisplayState({
                detail: `${item.fileName} was removed from the batch queue.`,
                label: "Cancelled",
                phase: "ready",
              }),
              status: "cancelled",
            }
          : item,
      ),
    );
  }

  function handleFiles(files: FileList | File[]) {
    const selectedFiles = Array.from(files).filter(
      (file) =>
        file.type.startsWith("video/") ||
        /\.(avi|m4v|mkv|mov|mp4|webm)$/i.test(file.name),
    );

    enqueueBatchFiles(selectedFiles);
  }

  return {
    approveAllBlockedBatchUploads,
    approveAssetConversion,
    approveBatchUploadConversion,
    batchPaused,
    batchUploads,
    cancelBatchUpload,
    cancelUpload,
    cancelWaitingBatchUploads,
    clearCompletedBatchUploads,
    handleFiles,
    recoverableProgress,
    resumableUploads,
    resumeUpload,
    retryBatchUpload,
    setBatchUploadPaused,
    setUploadStatus,
    uploadStatus,
  };
}
