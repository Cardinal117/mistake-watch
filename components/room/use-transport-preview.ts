"use client";

import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ChangeEvent,
} from "react";

type Preview = { revision: string; position?: number; playing?: boolean };

export function useTransportPreview({
  source,
  revision,
  position,
  playing,
  canControl,
  onSeek,
  onPlayback,
}: {
  source: string;
  revision: string;
  position: number;
  playing: boolean;
  canControl: boolean;
  onSeek(value: number): void;
  onPlayback(status: "paused" | "playing"): void;
}) {
  const [preview, setPreview] = useState<Preview | null>(null);
  const [scrubValue, setScrubValue] = useState<number | null>(null);
  const drag = useRef<{ source: string; value: number | null } | null>(null);
  const pending = canControl && preview?.revision === revision ? preview : null;
  const activePlaying = pending?.playing ?? playing;
  useEffect(() => {
    if (!preview) return;
    const timer = window.setTimeout(() => setPreview(null), 1800);
    return () => window.clearTimeout(timer);
  }, [preview]);
  // A release after replacement or loss of control cannot seek the new source.
  const scope = canControl ? source : "";
  useLayoutEffect(() => {
    drag.current = null;
  }, [scope]);
  const [previous, setPrevious] = useState(scope);
  if (previous !== scope) {
    setPrevious(scope);
    setScrubValue(null);
    setPreview(null);
  }
  function cancel() {
    drag.current = null;
    setScrubValue(null);
  }
  function commit() {
    const draft = drag.current;
    cancel();
    if (!canControl || !draft || draft.source !== scope || draft.value === null)
      return;
    setPreview({ revision, position: draft.value });
    onSeek(draft.value);
  }
  function begin() {
    if (canControl) drag.current = { source: scope, value: null };
  }
  return {
    position: scrubValue ?? pending?.position ?? position,
    playing: activePlaying,
    toggle() {
      if (!canControl) return;
      setPreview({ revision, playing: !activePlaying });
      onPlayback(activePlaying ? "paused" : "playing");
    },
    slider: {
      onPointerDown(event: React.PointerEvent<HTMLInputElement>) {
        event.currentTarget.setPointerCapture(event.pointerId);
        begin();
      },
      onPointerUp: commit,
      onPointerCancel: cancel,
      onKeyDown: (event: React.KeyboardEvent<HTMLInputElement>) => {
        if (!event.repeat && /^(Arrow|Page|Home|End)/.test(event.key)) begin();
      },
      onKeyUp: commit,
      onBlur: commit,
      onChange: (event: ChangeEvent<HTMLInputElement>) => {
        if (!canControl) return;
        const immediate = !drag.current;
        if (immediate) begin();
        const value = Number(event.currentTarget.value);
        if (!drag.current || drag.current.source !== scope) return;
        drag.current.value = value;
        setScrubValue(value);
        if (immediate) commit();
      },
    },
  };
}
