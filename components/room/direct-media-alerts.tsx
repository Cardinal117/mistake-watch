"use client";

export function DirectMediaAutoplayButton({
  onStartPlayback,
}: {
  onStartPlayback: () => void;
}) {
  return (
    <button
      className="absolute inset-x-4 bottom-28 z-20 mx-auto max-w-sm rounded-md border border-primary-fixed-dim/35 bg-surface/90 px-4 py-3 text-body-md font-semibold text-primary-fixed-dim backdrop-blur-xl"
      onClick={onStartPlayback}
      type="button"
    >
      Click to start synced playback
    </button>
  );
}

export function DirectMediaErrorAlert({
  localError,
  onRetry,
}: {
  localError: string;
  onRetry: () => void;
}) {
  return (
    <div
      className="absolute inset-x-4 bottom-28 z-20 mx-auto flex max-w-md items-center justify-between gap-3 rounded-md border border-error/35 bg-surface/90 px-4 py-3 text-body-md text-error backdrop-blur-xl"
      role="alert"
    >
      <span>{localError}</span>
      <button
        className="shrink-0 rounded-md border border-error/40 bg-error/10 px-3 py-1.5 text-label-md font-semibold text-on-surface transition hover:bg-error/20"
        onClick={onRetry}
        type="button"
      >
        Retry
      </button>
    </div>
  );
}
