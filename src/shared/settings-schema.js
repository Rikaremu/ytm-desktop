"use strict";

const { EQ_BANDS, EQ_PRESETS, SPONSORBLOCK_CATEGORIES, THEME_PRESETS } = require("./constants");
const { clampFadeSec } = require("./fade-core");
const { clampVolumeStep } = require("./volume-core");
const { clampPlaybackRate } = require("./speed-core");
const { DEFAULT_COMPANION_PORT, clampCompanionPort } = require("./companion-api-core");
const { DEFAULT_HOTKEYS, normalizeHotkeys } = require("./hotkeys-core");
const { clampZoomFactor, normalizeWindowBounds } = require("./window-bounds-core");
const { normalizeCssTemplates } = require("./css-templates-core");

const VALID_THEMES = new Set(Object.keys(THEME_PRESETS));
const VALID_SB_CATS = new Set(SPONSORBLOCK_CATEGORIES);
const VALID_EQ_PRESETS = new Set([...Object.keys(EQ_PRESETS), "custom"]);

const DEFAULT_SETTINGS = Object.freeze({
  rpcEnabled: true,
  showSessionTimer: true,
  showPaused: false,
  showLyricsButton: false,
  listenAlong: false,
  roomPasswordEnabled: false,
  roomPassword: "",
  customTunnelEnabled: false,
  customTunnelUrl: "",
  customTunnelToken: "",
  adblock: true,
  sponsorBlock: true,
  sponsorBlockCategories: [...SPONSORBLOCK_CATEGORIES],
  nonStop: true,
  returnDislike: true,
  fadeTransitions: false,
  fadeDurationSec: 3,
  exponentialVolume: false,
  volumeStep: 2,
  playbackRate: 1,
  preservesPitch: true,
  skipDisliked: false,
  disableAutoplayOnLaunch: false,
  addToTopOfPlaylist: false,
  audioOutputDeviceId: "",
  miniPlayerLyrics: true,
  trackNotifications: false,
  globalShortcuts: false,
  globalShortcutKeys: DEFAULT_HOTKEYS,
  closeToTray: true,
  startWithWindows: false,
  startMinimized: false,
  theme: "default",
  customCss: "",
  cssTemplates: Object.freeze([]),
  zoomFactor: 1,
  windowBounds: null,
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
  listenbrainz: Object.freeze({
    enabled: false,
    token: "",
    username: "",
  }),
  companionApi: Object.freeze({
    enabled: false,
    port: DEFAULT_COMPANION_PORT,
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

function normalizeListenBrainz(raw) {
  const src = raw && typeof raw === "object" ? raw : {};
  return {
    enabled: Boolean(src.enabled),
    token: typeof src.token === "string" ? src.token.trim().slice(0, 128) : "",
    username: typeof src.username === "string" ? src.username.trim().slice(0, 64) : "",
  };
}

function normalizeCompanionApi(raw) {
  const src = raw && typeof raw === "object" ? raw : {};
  return {
    enabled: Boolean(src.enabled),
    port: clampCompanionPort(src.port ?? DEFAULT_COMPANION_PORT),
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
    showSessionTimer:
      src.showSessionTimer === undefined
        ? DEFAULT_SETTINGS.showSessionTimer
        : Boolean(src.showSessionTimer),
    showPaused: Boolean(src.showPaused),
    showLyricsButton: Boolean(src.showLyricsButton),
    listenAlong: Boolean(src.listenAlong),
    roomPasswordEnabled: Boolean(src.roomPasswordEnabled),
    roomPassword: typeof src.roomPassword === "string" ? src.roomPassword.slice(0, 64) : "",
    customTunnelEnabled: Boolean(src.customTunnelEnabled),
    customTunnelUrl:
      typeof src.customTunnelUrl === "string" ? src.customTunnelUrl.trim().slice(0, 128) : "",
    customTunnelToken:
      typeof src.customTunnelToken === "string" ? src.customTunnelToken.trim().slice(0, 1024) : "",
    adblock: src.adblock === undefined ? DEFAULT_SETTINGS.adblock : Boolean(src.adblock),
    sponsorBlock:
      src.sponsorBlock === undefined ? DEFAULT_SETTINGS.sponsorBlock : Boolean(src.sponsorBlock),
    sponsorBlockCategories: [...sbCats],
    nonStop: src.nonStop === undefined ? DEFAULT_SETTINGS.nonStop : Boolean(src.nonStop),
    returnDislike:
      src.returnDislike === undefined ? DEFAULT_SETTINGS.returnDislike : Boolean(src.returnDislike),
    fadeTransitions: Boolean(src.fadeTransitions),
    fadeDurationSec: clampFadeSec(src.fadeDurationSec ?? DEFAULT_SETTINGS.fadeDurationSec),
    exponentialVolume: Boolean(src.exponentialVolume),
    volumeStep: clampVolumeStep(src.volumeStep ?? DEFAULT_SETTINGS.volumeStep),
    playbackRate: clampPlaybackRate(src.playbackRate ?? DEFAULT_SETTINGS.playbackRate),
    preservesPitch:
      src.preservesPitch === undefined ? DEFAULT_SETTINGS.preservesPitch : Boolean(src.preservesPitch),
    skipDisliked: Boolean(src.skipDisliked),
    disableAutoplayOnLaunch: Boolean(src.disableAutoplayOnLaunch),
    addToTopOfPlaylist: Boolean(src.addToTopOfPlaylist),
    audioOutputDeviceId:
      typeof src.audioOutputDeviceId === "string" ? src.audioOutputDeviceId.trim().slice(0, 256) : "",
    miniPlayerLyrics:
      src.miniPlayerLyrics === undefined
        ? DEFAULT_SETTINGS.miniPlayerLyrics
        : Boolean(src.miniPlayerLyrics),
    trackNotifications: Boolean(src.trackNotifications),
    globalShortcuts: Boolean(src.globalShortcuts),
    globalShortcutKeys: normalizeHotkeys(src.globalShortcutKeys),
    closeToTray:
      src.closeToTray === undefined ? DEFAULT_SETTINGS.closeToTray : Boolean(src.closeToTray),
    startWithWindows: Boolean(src.startWithWindows),
    startMinimized: Boolean(src.startMinimized),
    theme: VALID_THEMES.has(rawTheme) ? rawTheme : "default",
    customCss: typeof src.customCss === "string" ? src.customCss.slice(0, 65536) : "",
    cssTemplates: normalizeCssTemplates(src.cssTemplates),
    zoomFactor: clampZoomFactor(src.zoomFactor ?? DEFAULT_SETTINGS.zoomFactor),
    windowBounds: normalizeWindowBounds(src.windowBounds),
    eq: normalizeEq(src.eq),
    lastfm: normalizeLastFm(src.lastfm),
    listenbrainz: normalizeListenBrainz(src.listenbrainz),
    companionApi: normalizeCompanionApi(src.companionApi),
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
    exponentialVolume: s.exponentialVolume,
    volumeStep: s.volumeStep,
    playbackRate: s.playbackRate,
    preservesPitch: s.preservesPitch,
    skipDisliked: s.skipDisliked,
    disableAutoplayOnLaunch: s.disableAutoplayOnLaunch,
    addToTopOfPlaylist: s.addToTopOfPlaylist,
    audioOutputDeviceId: s.audioOutputDeviceId,
    eq: { ...s.eq, bands: [...s.eq.bands] },
  };
}

function didBridgeSettingsChange(prev, next) {
  if (!prev || !next) return true;
  return (
    Boolean(prev.rpcEnabled) !== Boolean(next.rpcEnabled) ||
    Boolean(prev.showSessionTimer) !== Boolean(next.showSessionTimer) ||
    Boolean(prev.showPaused) !== Boolean(next.showPaused) ||
    Boolean(prev.showLyricsButton) !== Boolean(next.showLyricsButton) ||
    Boolean(prev.listenAlong) !== Boolean(next.listenAlong) ||
    Boolean(prev.roomPasswordEnabled) !== Boolean(next.roomPasswordEnabled) ||
    String(prev.roomPassword || "") !== String(next.roomPassword || "") ||
    Boolean(prev.customTunnelEnabled) !== Boolean(next.customTunnelEnabled) ||
    String(prev.customTunnelUrl || "") !== String(next.customTunnelUrl || "") ||
    String(prev.customTunnelToken || "") !== String(next.customTunnelToken || "")
  );
}

module.exports = {
  DEFAULT_SETTINGS,
  normalizeSettings,
  clampDb,
  pickYtmSettings,
  didBridgeSettingsChange,
};
