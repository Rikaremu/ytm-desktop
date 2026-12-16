"use strict";

const { EQ_BANDS, EQ_PRESETS, SPONSORBLOCK_CATEGORIES, THEME_PRESETS } = require("./constants");
const { clampFadeSec } = require("./fade-core");

const VALID_THEMES = new Set(Object.keys(THEME_PRESETS));
const VALID_SB_CATS = new Set(SPONSORBLOCK_CATEGORIES);
const VALID_EQ_PRESETS = new Set([...Object.keys(EQ_PRESETS), "custom"]);

const DEFAULT_SETTINGS = Object.freeze({
  rpcEnabled: true,
  listenAlong: false,
  roomPasswordEnabled: false,
  roomPassword: "",
  adblock: true,
  sponsorBlock: true,
  sponsorBlockCategories: [...SPONSORBLOCK_CATEGORIES],
  nonStop: true,
  returnDislike: true,
  fadeTransitions: false,
  fadeDurationSec: 3,
  trackNotifications: false,
  globalShortcuts: false,
  closeToTray: true,
  startWithWindows: false,
  theme: "default",
  customCss: "",
  eq: Object.freeze({
    enabled: false,
    preset: "flat",
    preamp: 0,
    bands: Object.freeze(new Array(EQ_BANDS.length).fill(0)),
  }),
  lastfm: Object.freeze({
    enabled: false,
    apiKey: "",
    apiSecret: "",
    sessionKey: "",
    username: "",
  }),
});

function clampDb(value) {
  const num = Number(value);
  if (!Number.isFinite(num)) return 0;
  return Math.max(-12, Math.min(12, Math.round(num * 10) / 10));
}

function normalizeEq(rawEq) {
  const src = rawEq && typeof rawEq === "object" ? rawEq : {};
  const preset = VALID_EQ_PRESETS.has(src.preset) ? src.preset : "flat";
  const rawBands = Array.isArray(src.bands) ? src.bands : DEFAULT_SETTINGS.eq.bands;
  const bands = EQ_BANDS.map((_, i) => clampDb(rawBands[i] ?? 0));
  return {
    enabled: Boolean(src.enabled),
    preset,
    preamp: clampDb(src.preamp ?? 0),
    bands,
  };
}

function normalizeLastFm(raw) {
  const src = raw && typeof raw === "object" ? raw : {};
  return {
    enabled: Boolean(src.enabled),
    apiKey: typeof src.apiKey === "string" ? src.apiKey.trim().slice(0, 128) : "",
    apiSecret: typeof src.apiSecret === "string" ? src.apiSecret.trim().slice(0, 128) : "",
    sessionKey: typeof src.sessionKey === "string" ? src.sessionKey.trim().slice(0, 128) : "",
    username: typeof src.username === "string" ? src.username.trim().slice(0, 64) : "",
  };
}

function normalizeSettings(raw) {
  const src = raw && typeof raw === "object" ? raw : {};

  let sbCats = DEFAULT_SETTINGS.sponsorBlockCategories;
  if (Array.isArray(src.sponsorBlockCategories)) {
    const filtered = src.sponsorBlockCategories.filter((c) => VALID_SB_CATS.has(c));
    sbCats = [...new Set(filtered)];
  }

  const rawTheme = src.theme === "spotify" ? "emerald" : src.theme;

  return {
    rpcEnabled: src.rpcEnabled === undefined ? DEFAULT_SETTINGS.rpcEnabled : Boolean(src.rpcEnabled),
    listenAlong: Boolean(src.listenAlong),
    roomPasswordEnabled: Boolean(src.roomPasswordEnabled),
    roomPassword: typeof src.roomPassword === "string" ? src.roomPassword.slice(0, 64) : "",
    adblock: src.adblock === undefined ? DEFAULT_SETTINGS.adblock : Boolean(src.adblock),
    sponsorBlock:
      src.sponsorBlock === undefined ? DEFAULT_SETTINGS.sponsorBlock : Boolean(src.sponsorBlock),
    sponsorBlockCategories: [...sbCats],
    nonStop: src.nonStop === undefined ? DEFAULT_SETTINGS.nonStop : Boolean(src.nonStop),
    returnDislike:
      src.returnDislike === undefined ? DEFAULT_SETTINGS.returnDislike : Boolean(src.returnDislike),
    fadeTransitions: Boolean(src.fadeTransitions),
    fadeDurationSec: clampFadeSec(src.fadeDurationSec ?? DEFAULT_SETTINGS.fadeDurationSec),
    trackNotifications: Boolean(src.trackNotifications),
    globalShortcuts: Boolean(src.globalShortcuts),
    closeToTray:
      src.closeToTray === undefined ? DEFAULT_SETTINGS.closeToTray : Boolean(src.closeToTray),
    startWithWindows: Boolean(src.startWithWindows),
    theme: VALID_THEMES.has(rawTheme) ? rawTheme : "default",
    customCss: typeof src.customCss === "string" ? src.customCss.slice(0, 65536) : "",
    eq: normalizeEq(src.eq),
    lastfm: normalizeLastFm(src.lastfm),
  };
}

function pickYtmSettings(settings) {
  const s = normalizeSettings(settings);
  return {
    adblock: s.adblock,
    sponsorBlock: s.sponsorBlock,
    sponsorBlockCategories: [...s.sponsorBlockCategories],
    nonStop: s.nonStop,
    returnDislike: s.returnDislike,
    fadeTransitions: s.fadeTransitions,
    fadeDurationSec: s.fadeDurationSec,
    eq: { ...s.eq, bands: [...s.eq.bands] },
  };
}

function didBridgeSettingsChange(prev, next) {
  if (!prev || !next) return true;
  return (
    Boolean(prev.rpcEnabled) !== Boolean(next.rpcEnabled) ||
    Boolean(prev.listenAlong) !== Boolean(next.listenAlong) ||
    Boolean(prev.roomPasswordEnabled) !== Boolean(next.roomPasswordEnabled) ||
    String(prev.roomPassword || "") !== String(next.roomPassword || "")
  );
}

module.exports = {
  DEFAULT_SETTINGS,
  normalizeSettings,
  clampDb,
  pickYtmSettings,
  didBridgeSettingsChange,
};
