"use strict";

const { clampPlaybackRate } = require("./speed-core");

const MAX_CUE_TRACKS = 100;
const VIDEO_ID_RE = /^[a-zA-Z0-9_-]{11}$/;
const UNSAFE_CUE_KEYS = new Set(["__proto__", "constructor", "prototype"]);

function isSafeCueVideoId(vid) {
  return typeof vid === "string" && VIDEO_ID_RE.test(vid) && !UNSAFE_CUE_KEYS.has(vid);
}

function normalizeCueSlot(raw) {
  if (!raw || typeof raw !== "object") return null;
  const t = Number(raw.timeSec);
  if (!Number.isFinite(t) || t < 0 || t > 86400) return null;
  const timeSec = Math.round(t * 1000) / 1000;
  const speed =
    raw.speed !== undefined && raw.speed !== null && raw.speed !== ""
      ? clampPlaybackRate(raw.speed)
      : null;
  const preservesPitch =
    raw.preservesPitch === undefined || raw.preservesPitch === null
      ? null
      : Boolean(raw.preservesPitch);
  const label = typeof raw.label === "string" ? raw.label.trim().slice(0, 24) : "";
  return { timeSec, speed, preservesPitch, label };
}

function normalizeHotCuesMap(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const out = {};
  const keys = Object.keys(raw).filter(isSafeCueVideoId);
  const kept = keys.slice(-MAX_CUE_TRACKS);
  for (const vid of kept) {
    const slotsRaw = raw[vid];
    if (!slotsRaw || typeof slotsRaw !== "object") continue;
    const cleanSlots = {};
    let count = 0;
    for (let d = 0; d <= 9; d++) {
      const key = String(d);
      const norm = normalizeCueSlot(slotsRaw[key]);
      if (norm) {
        cleanSlots[key] = norm;
        count++;
      }
    }
    if (count > 0) out[vid] = cleanSlots;
  }
  return out;
}

function setTrackHotCue(map, videoId, digit, slotData) {
  const cleanMap = normalizeHotCuesMap(map);
  const key = String(digit);
  if (!isSafeCueVideoId(videoId) || !/^[0-9]$/.test(key)) return cleanMap;
  const norm = normalizeCueSlot(slotData);
  const existing = Object.prototype.hasOwnProperty.call(cleanMap, videoId) ? cleanMap[videoId] : {};
  const trackSlots = { ...existing };
  if (!norm) {
    delete trackSlots[key];
  } else {
    trackSlots[key] = norm;
  }
  const next = { ...cleanMap };
  if (Object.keys(trackSlots).length === 0) {
    delete next[videoId];
  } else {
    // Move to end for LRU cap
    delete next[videoId];
    next[videoId] = trackSlots;
  }
  return normalizeHotCuesMap(next);
}

function clearTrackHotCues(map, videoId) {
  const cleanMap = normalizeHotCuesMap(map);
  if (!isSafeCueVideoId(videoId) || !Object.prototype.hasOwnProperty.call(cleanMap, videoId)) {
    return cleanMap;
  }
  const next = { ...cleanMap };
  delete next[videoId];
  return next;
}

module.exports = {
  MAX_CUE_TRACKS,
  normalizeCueSlot,
  normalizeHotCuesMap,
  setTrackHotCue,
  clearTrackHotCues,
};
