import assert from "node:assert/strict";
import test from "node:test";
import { chooseSyncCorrection } from "../../lib/player/sync.ts";
import { player } from "./direct-media-harness.mjs";

test("native Watch and Listen correct subsecond drift gently and restore normal speed", () => {
  for (const mode of ["watch", "listen"]) {
    const state = {
      mode,
      status: "playing",
      source: { kind: "direct" },
      positionSeconds: 10,
      serverUpdatedAtMs: 1000,
      playbackRate: 1,
    };
    const correction = chooseSyncCorrection({
      state,
      clientNowMs: 1000,
      local: { positionSeconds: 9.2, playbackRate: 1, paused: false },
    });
    assert.equal(correction.kind, "set-playback-rate");
    assert.equal(correction.playbackRate, 1.04);
    const settled = chooseSyncCorrection({
      state,
      clientNowMs: 1000,
      local: { positionSeconds: 10, playbackRate: 1.005, paused: false },
    });
    assert.equal(settled.kind, "set-playback-rate");
    assert.equal(settled.playbackRate, 1);
  }
});

test("native sync does not restart a delayed seek on subsequent ticks", async () => {
  const h = player();
  h.media.paused = false;
  h.media.currentTime = 10;
  let seeks = 0;
  Object.defineProperty(h.media, "currentTime", {
    get: () => 10,
    set: () => {
      seeks++;
      h.media.seeking = true;
    },
  });
  await h.tick();
  assert.equal(seeks, 1);
  for (let i = 0; i < 5; i++) {
    h.elapse(750);
    await h.tick();
  }
  assert.equal(seeks, 1);
  assert.equal(h.media.playCalls, 0);
});

test("a pause revision applies before the next sync interval", () => {
  const h = player();
  h.media.paused = false;
  h.update({ positionSeconds: 40, status: "paused", serverRevisionMs: 2 });
  assert.equal(h.media.paused, true);
  assert.equal(h.media.currentTime, 40);
});

test("canplay starts immediately and aborted seek-play retries without another seek", async () => {
  const h = player();
  h.media.currentTime = 0;
  h.media.playResult = () => {
    h.media.paused = true;
    return Promise.reject({ name: "AbortError" });
  };
  h.ready();
  assert.equal(h.media.playCalls, 1);
  h.media.playResult = () => Promise.resolve();
  await h.tick();
  assert.equal(h.media.playCalls, 2);
  assert.equal(h.blocked, false);
});
