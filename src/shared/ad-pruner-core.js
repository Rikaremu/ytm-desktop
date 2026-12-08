"use strict";

const AD_KEYS = ["adPlacements", "playerAds", "adSlots", "adBreakHeartbeatParams"];

function prunePlayerAds(payload) {
  if (!payload || typeof payload !== "object") return payload;
  for (const key of AD_KEYS) {
    if (Object.prototype.hasOwnProperty.call(payload, key)) {
      delete payload[key];
    }
  }
  return payload;
}

function isPlayerEndpoint(url) {
  if (!url || typeof url !== "string") return false;
  return /\/youtubei\/v1\/(?:player|next)(?:\?|$)/i.test(url);
}

function findSkipSegment(segments, currentTime, skippedUuids) {
  if (!Array.isArray(segments) || !Number.isFinite(currentTime)) return null;
  for (const seg of segments) {
    if (!seg || !Array.isArray(seg.segment) || seg.segment.length < 2) continue;
    const [start, end] = seg.segment;
    if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) continue;
    if (skippedUuids && seg.UUID && skippedUuids.has(seg.UUID)) continue;
    if (currentTime >= start && currentTime < end - 0.35) {
      return seg;
    }
  }
  return null;
}

module.exports = {
  AD_KEYS,
  prunePlayerAds,
  isPlayerEndpoint,
  findSkipSegment,
};
