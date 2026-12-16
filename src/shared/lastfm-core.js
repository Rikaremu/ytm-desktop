"use strict";

const crypto = require("node:crypto");

const LASTFM_API_URL = "https://ws.audioscrobbler.com/2.0/";
const LASTFM_AUTH_URL = "https://www.last.fm/api/auth/";

function buildApiSig(params, apiSecret) {
  const keys = Object.keys(params)
    .filter((k) => k !== "format" && k !== "callback" && params[k] !== undefined && params[k] !== null)
    .sort();
  let raw = "";
  for (const k of keys) {
    raw += `${k}${params[k]}`;
  }
  raw += String(apiSecret || "");
  return crypto.createHash("md5").update(raw, "utf8").digest("hex");
}

function scrobbleThresholdSec(duration) {
  if (!Number.isFinite(duration) || duration < 30) return Infinity;
  return Math.min(240, Math.floor(duration / 2));
}

function shouldScrobble({ duration, playedSec, isLive = false }) {
  if (isLive) return false;
  if (!Number.isFinite(duration) || duration < 30) return false;
  if (!Number.isFinite(playedSec) || playedSec <= 0) return false;
  return playedSec >= scrobbleThresholdSec(duration);
}

module.exports = {
  LASTFM_API_URL,
  LASTFM_AUTH_URL,
  buildApiSig,
  scrobbleThresholdSec,
  shouldScrobble,
};
