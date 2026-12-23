"use strict";

// Chromium HTMLMediaElement supports [0.0625, 16.0] playbackRate cleanly
const MIN_PLAYBACK_RATE = 0.0625;
const MAX_PLAYBACK_RATE = 16;

function clampPlaybackRate(rate) {
  const n = Number(rate);
  if (!Number.isFinite(n) || n <= 0) return 1;
  const clamped = Math.max(MIN_PLAYBACK_RATE, Math.min(MAX_PLAYBACK_RATE, n));
  return Math.round(clamped * 1000) / 1000;
}

module.exports = {
  MIN_PLAYBACK_RATE,
  MAX_PLAYBACK_RATE,
  clampPlaybackRate,
};
