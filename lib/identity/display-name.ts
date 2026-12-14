export const MAX_DISPLAY_NAME_LENGTH = 80;
export const MIN_DISPLAY_NAME_LENGTH = 1;

export function normalizeDisplayName(displayName: string) {
  const normalized = displayName.trim().replace(/\s+/g, " ");

  if (
    normalized.length < MIN_DISPLAY_NAME_LENGTH ||
    normalized.length > MAX_DISPLAY_NAME_LENGTH
  ) {
    throw new Error("Display name must be between 1 and 80 characters.");
  }

  return normalized;
}
