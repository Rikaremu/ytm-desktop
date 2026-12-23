"use strict";

const SEEK_DRIFT_SEC = 3.5;
const HEARTBEAT_MS = 16_000;

function queueSig(list) {
  if (!Array.isArray(list) || list.length === 0) return "";
  return list
    .map((x) => `${(x && x.title) || ""}|${(x && x.artist) || ""}|${(x && x.duration) || ""}`)
    .join(";;");
}

function shouldSendStateUpdate(prev, next, nowMs = Date.now()) {
  if (!next || next.type !== "STATE") return false;
  if (!prev || prev.type !== "STATE") return true;

  if (
    prev.title !== next.title ||
    prev.artist !== next.artist ||
    (prev.album || "") !== (next.album || "") ||
    prev.artworkUrl !== next.artworkUrl ||
    prev.videoId !== next.videoId ||
    prev.duration !== next.duration ||
    prev.paused !== next.paused ||
    prev.isLive !== next.isLive ||
    prev.playbackRate !== next.playbackRate ||
    prev.explicitBehindLive !== next.explicitBehindLive ||
    Boolean(prev.shuffle) !== Boolean(next.shuffle) ||
    (prev.repeatMode || "OFF") !== (next.repeatMode || "OFF") ||
    queueSig(prev.upNext) !== queueSig(next.upNext)
  ) {
    return true;
  }

  if (next.paused) return false;

  const elapsedMs = Math.max(0, nowMs - (prev.timestamp || nowMs));
  if (elapsedMs >= HEARTBEAT_MS) return true;

  if (!next.isLive) {
    const rate = Number(prev.playbackRate) || 1;
    const projected = (prev.currentTime || 0) + (elapsedMs / 1000) * rate;
    if (Math.abs((next.currentTime || 0) - projected) > SEEK_DRIFT_SEC) {
      return true;
    }
  }

  return false;
}

function cleanArtistName(raw) {
  if (typeof raw !== "string") return "";
  return raw.replace(/\s*-\s*Topic$/i, "").trim();
}

module.exports = {
  SEEK_DRIFT_SEC,
  HEARTBEAT_MS,
  shouldSendStateUpdate,
  cleanArtistName,
};
