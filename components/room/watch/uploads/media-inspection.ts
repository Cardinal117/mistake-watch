import { inspectMp4Structure } from "@/lib/media/mp4-preflight";

import type { ClientMediaInspection } from "../contracts";

export function captureVideoPoster(sourceUrl: string) {
  return new Promise<Blob>((resolve, reject) => {
    const video = document.createElement("video");
    const cleanup = () => {
      video.removeAttribute("src");
      video.load();
    };
    const fail = () => {
      cleanup();
      reject(new Error("Poster capture failed."));
    };

    video.crossOrigin = "anonymous";
    video.muted = true;
    video.playsInline = true;
    video.preload = "metadata";
    video.src = sourceUrl;
    video.onerror = fail;
    video.onloadedmetadata = () => {
      const duration = Number.isFinite(video.duration) ? video.duration : 0;
      video.currentTime = Math.min(Math.max(duration * 0.1, 1), 8);
    };
    video.onseeked = () => {
      const targetWidth = 1280;
      const targetHeight =
        video.videoWidth > 0 && video.videoHeight > 0
          ? Math.max(
              2,
              Math.round((targetWidth * video.videoHeight) / video.videoWidth / 2) *
                2,
            )
          : 720;
      const canvas = document.createElement("canvas");
      canvas.width = targetWidth;
      canvas.height = targetHeight;
      const context = canvas.getContext("2d");

      if (!context) {
        fail();
        return;
      }

      context.drawImage(video, 0, 0, canvas.width, canvas.height);
      canvas.toBlob(
        (blob) => {
          cleanup();
          if (blob) {
            resolve(blob);
            return;
          }
          reject(new Error("Poster capture produced no image."));
        },
        "image/jpeg",
        0.82,
      );
    };
  });
}

export async function readUploadDuration(file: File) {
  return new Promise<number | null>((resolve) => {
    const video = document.createElement("video");
    const objectUrl = URL.createObjectURL(file);
    const cleanup = () => {
      URL.revokeObjectURL(objectUrl);
      video.removeAttribute("src");
      video.load();
    };
    const finish = (durationSeconds: number | null) => {
      cleanup();
      resolve(durationSeconds);
    };

    video.preload = "metadata";
    video.src = objectUrl;
    video.onloadedmetadata = () => {
      finish(
        Number.isFinite(video.duration) && video.duration > 0
          ? Math.floor(video.duration)
          : null,
      );
    };
    video.onerror = () => finish(null);
  });
}

export async function inspectUploadFile(
  file: File,
): Promise<ClientMediaInspection> {
  const extension = file.name.toLowerCase().split(".").pop() ?? "";
  const container =
    extension === "mp4" || extension === "m4v" || file.type === "video/mp4"
      ? "mp4"
      : extension || null;
  const baseInspection: ClientMediaInspection = {
    audioCodecs: [],
    container,
    isBrowserSafe: false,
    notes: [],
    videoCodecs: [],
  };

  if (container !== "mp4") {
    return {
      ...baseInspection,
      notes: ["Non-MP4 upload requires conversion."],
    };
  }

  const headSize = Math.min(file.size, 8 * 1024 * 1024);
  const tailSize =
    file.size > headSize ? Math.min(file.size - headSize, 4 * 1024 * 1024) : 0;
  const [headBuffer, tailBuffer] = await Promise.all([
    file.slice(0, headSize).arrayBuffer(),
    tailSize > 0
      ? file.slice(file.size - tailSize, file.size).arrayBuffer()
      : Promise.resolve(null),
  ]);
  const structure = inspectMp4Structure({
    fileSize: file.size,
    headBytes: new Uint8Array(headBuffer),
    tailBytes: tailBuffer ? new Uint8Array(tailBuffer) : undefined,
  });

  return {
    audioCodecs: structure.audioCodecs,
    container: structure.container,
    isBrowserSafe: structure.isBrowserSafe,
    notes: structure.notes,
    videoCodecs: structure.videoCodecs,
  };
}
