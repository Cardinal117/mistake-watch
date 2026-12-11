const EXTENSION_MIME_TYPES: Record<string, string> = {
  avi: "video/x-msvideo",
  m4v: "video/mp4",
  mkv: "video/x-matroska",
  mov: "video/quicktime",
  mp4: "video/mp4",
  webm: "video/webm",
};

/**
 * Resolves a consistent MIME type for both R2 presigning and the direct browser PUT header.
 */
export function resolveUploadMimeType(file: { name: string; type?: string }) {
  const browserType = file.type?.trim();

  if (browserType) {
    return browserType;
  }

  const extension = file.name.toLowerCase().split(".").pop() ?? "";

  return EXTENSION_MIME_TYPES[extension] ?? "application/octet-stream";
}
