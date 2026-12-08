"use strict";

const { EQ_BANDS, YTM_URL } = require("./constants");
const { clampDb } = require("./settings-schema");

const VIDEO_ID_RE = /^[a-zA-Z0-9_-]{11}$/;

function shouldAttachAudioGraph(eqConfig, alreadyAttached) {
  return Boolean(eqConfig && eqConfig.enabled === true && !alreadyAttached);
}

function computeBandGains(eqConfig) {
  const zero = { preampDb: 0, gains: new Array(EQ_BANDS.length).fill(0) };
  if (!eqConfig || !eqConfig.enabled) return zero;
  const rawBands = Array.isArray(eqConfig.bands) ? eqConfig.bands : [];
  return {
    preampDb: clampDb(eqConfig.preamp ?? 0),
    gains: EQ_BANDS.map((_, i) => clampDb(rawBands[i] ?? 0)),
  };
}

function buildRecoveryReloadUrl(videoId, currentTime) {
  if (!VIDEO_ID_RE.test(String(videoId || ""))) {
    return YTM_URL;
  }
  const sec = Number.isFinite(currentTime) && currentTime >= 1 ? Math.floor(currentTime) : 0;
  return sec > 0 ? `${YTM_URL}/watch?v=${videoId}&t=${sec}` : `${YTM_URL}/watch?v=${videoId}`;
}

function computeEmeActive({ attached, hasMediaKeys, sawEncrypted }) {
  return Boolean(attached && (hasMediaKeys || sawEncrypted));
}

module.exports = {
  shouldAttachAudioGraph,
  computeBandGains,
  buildRecoveryReloadUrl,
  computeEmeActive,
};
