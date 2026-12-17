"use strict";

function clampPlaybackRate(rate) {
  const n = Number(rate);
  if (!Number.isFinite(n)) return 1;
  const clamped = Math.max(0.5, Math.min(2, n));
  return Math.round(clamped * 20) / 20;
}

module.exports = {
  clampPlaybackRate,
};
