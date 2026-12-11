"use client";

import {
  useCallback,
  useEffect,
  useRef,
  type Dispatch,
  type SetStateAction,
} from "react";

import type { SignalDisplayState } from "@/lib/status/display-state";
import type { MediaLibraryAsset } from "../contracts";
import { captureAndUploadPoster } from "../media-hub/media-hub-helpers";
import { isAbortError, pollMediaProcessing } from "./processing-poller";

export type ProcessingTrackerCallbacks = {
  onError?: (message: string) => void;
  onReady?: (asset: MediaLibraryAsset) => void;
  onStatus?: (status: SignalDisplayState) => void;
};

export function useProcessingPoller(
  setAssets: Dispatch<SetStateAction<MediaLibraryAsset[]>>,
) {
  const controllersRef = useRef<Map<string, AbortController>>(new Map());
  const callbacksRef = useRef<Map<string, ProcessingTrackerCallbacks[]>>(
    new Map(),
  );

  useEffect(() => {
    const controllers = controllersRef.current;
    const callbacks = callbacksRef.current;
    return () => {
      for (const controller of controllers.values()) {
        controller.abort();
      }
      controllers.clear();
      callbacks.clear();
    };
  }, []);

  const trackProcessingAsset = useCallback(
    (assetId: string, callbacks: ProcessingTrackerCallbacks = {}) => {
      const existingList = callbacksRef.current.get(assetId) ?? [];
      existingList.push(callbacks);
      callbacksRef.current.set(assetId, existingList);

      if (controllersRef.current.has(assetId)) {
        return;
      }

      const controller = new AbortController();
      controllersRef.current.set(assetId, controller);

      void pollMediaProcessing(
        assetId,
        (status) => {
          for (const listener of callbacksRef.current.get(assetId) ?? []) {
            listener.onStatus?.(status);
          }
        },
        { signal: controller.signal },
      )
        .then((readyAsset) => {
          setAssets((current) =>
            current.map((item) =>
              item.id === readyAsset.id ? readyAsset : item,
            ),
          );
          for (const listener of callbacksRef.current.get(assetId) ?? []) {
            listener.onReady?.(readyAsset);
          }
          if (readyAsset.posterStatus !== "ready") {
            void captureAndUploadPoster(readyAsset, (asset) => {
              setAssets((current) =>
                current.map((item) => (item.id === asset.id ? asset : item)),
              );
            });
          }
        })
        .catch((error) => {
          if (isAbortError(error)) {
            return;
          }
          const message =
            error instanceof Error
              ? error.message
              : "Video processing could not complete.";
          for (const listener of callbacksRef.current.get(assetId) ?? []) {
            listener.onError?.(message);
          }
        })
        .finally(() => {
          if (controllersRef.current.get(assetId) === controller) {
            controllersRef.current.delete(assetId);
            callbacksRef.current.delete(assetId);
          }
        });
    },
    [setAssets],
  );

  return { trackProcessingAsset };
}
