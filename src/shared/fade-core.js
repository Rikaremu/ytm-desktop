"use strict";

const MIN_VOLUME_FLOOR = 0.05;

function clampFadeSec(raw) {
  const n = Number(raw);
  if (!Number.isFinite(n)) return 3;
  return Math.max(1, Math.min(6, Math.round(n * 2) / 2));
}

// Pure DRM-safe volume envelope: smoothly fades in on track start and fades out at track end.
// Applied to native HTMLMediaElement.volume (never Web Audio), so it never conflicts with Widevine DRM.
function computeFadeMultiplier({
  enabled,
  currentTime,
  duration,
  fadeSec = 3,
  isLive = false,
  paused = false,
}) {
  if (!enabled || isLive || paused) return 1;
  if (!Number.isFinite(currentTime) || !Number.isFinite(duration) || duration <= 0) return 1;

  const fade = clampFadeSec(fadeSec);
  if (duration < fade * 2.5) return 1;

  if (currentTime < fade) {
    const ratio = Math.max(0, currentTime / fade);
    return Math.max(MIN_VOLUME_FLOOR, Math.min(1, ratio));
  }

  const remaining = duration - currentTime;
  if (remaining < fade) {
    const ratio = Math.max(0, remaining / fade);
    return Math.max(MIN_VOLUME_FLOOR, Math.min(1, ratio));
  }

  return 1;
}

module.exports = {
  clampFadeSec,
  computeFadeMultiplier,
};
