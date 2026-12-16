"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const { computeFadeMultiplier, clampFadeSec } = require("../src/shared/fade-core");
const { createSleepTimer } = require("../src/main/sleep-timer");

test("computeFadeMultiplier smoothly ramps volume in and out and stays 1.0 when disabled, live, or paused", () => {
  assert.equal(clampFadeSec(0), 1);
  assert.equal(clampFadeSec(99), 6);
  assert.equal(clampFadeSec(3.5), 3.5);

  // Disabled / live / paused / too-short tracks stay at full volume
  assert.equal(
    computeFadeMultiplier({ enabled: false, currentTime: 0.1, duration: 180, fadeSec: 3 }),
    1
  );
  assert.equal(
    computeFadeMultiplier({ enabled: true, currentTime: 179, duration: 180, fadeSec: 3, isLive: true }),
    1
  );
  assert.equal(
    computeFadeMultiplier({ enabled: true, currentTime: 0.2, duration: 180, fadeSec: 3, paused: true }),
    1
  );
  assert.equal(
    computeFadeMultiplier({ enabled: true, currentTime: 1, duration: 8, fadeSec: 4 }),
    1
  );

  // Fade-in over first fadeSec seconds
  assert.equal(
    computeFadeMultiplier({ enabled: true, currentTime: 0, duration: 180, fadeSec: 4 }),
    0.05
  );
  assert.equal(
    computeFadeMultiplier({ enabled: true, currentTime: 2, duration: 180, fadeSec: 4 }),
    0.5
  );

  // Full volume in middle of track
  assert.equal(
    computeFadeMultiplier({ enabled: true, currentTime: 60, duration: 180, fadeSec: 4 }),
    1
  );

  // Fade-out over last fadeSec seconds
  assert.equal(
    computeFadeMultiplier({ enabled: true, currentTime: 178, duration: 180, fadeSec: 4 }),
    0.5
  );
  assert.equal(
    computeFadeMultiplier({ enabled: true, currentTime: 179.9, duration: 180, fadeSec: 4 }),
    0.05
  );
});

test("createSleepTimer counts down minutes and triggers pause cleanly, and supports end-of-track mode", () => {
  let nowMs = 1_000_000;
  let tickFn = null;
  let pausedCount = 0;
  const statuses = [];

  const timer = createSleepTimer({
    now: () => nowMs,
    setIntervalFn: (fn) => {
      tickFn = fn;
      return 1;
    },
    clearIntervalFn: () => {
      tickFn = null;
    },
    onExpire: () => {
      pausedCount += 1;
    },
    onStatus: (s) => statuses.push(s),
  });

  // Countdown mode (15 minutes)
  timer.setMinutes(15);
  assert.equal(timer.getStatus().active, true);
  assert.equal(timer.getStatus().mode, "countdown");
  assert.equal(timer.getStatus().remainingSec, 900);

  nowMs += 60_000;
  tickFn();
  assert.equal(timer.getStatus().remainingSec, 840);
  assert.equal(pausedCount, 0);

  nowMs += 840_000;
  tickFn();
  assert.equal(pausedCount, 1);
  assert.equal(timer.getStatus().active, false);

  // End-of-track mode: triggers on next track change
  timer.setEndOfTrack("trackA");
  assert.equal(timer.getStatus().active, true);
  assert.equal(timer.getStatus().mode, "track_end");

  timer.onTrackUpdate({ videoId: "trackA", title: "Song A", paused: false });
  assert.equal(pausedCount, 1);

  timer.onTrackUpdate({ videoId: "trackB", title: "Song B", paused: false });
  assert.equal(pausedCount, 2);
  assert.equal(timer.getStatus().active, false);
});
