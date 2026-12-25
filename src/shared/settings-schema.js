"use strict";

const { EQ_BANDS, EQ_PRESETS, SPONSORBLOCK_CATEGORIES, THEME_PRESETS } = require("./constants");
const { clampFadeSec } = require("./fade-core");
const { clampVolumeStep } = require("./volume-core");
const { clampPlaybackRate } = require("./speed-core");
const { DEFAULT_COMPANION_PORT, clampCompanionPort } = require("./companion-api-core");
const { DEFAULT_HOTKEYS, normalizeHotkeys } = require("./hotkeys-core");
const { clampZoomFactor, normalizeWindowBounds } = require("./window-bounds-core");
const { normalizeCssTemplates, sanitizeCustomCss } = require("./css-templates-core");
const { DEFAULT_AUDIO_FX, normalizeAudioFx } = require("./audio-fx-core");
const { normalizeHotCuesMap } = require("./hot-cues-core");
const { normalizeBlocklist } = require("./blocklist-core");

const VALID_THEMES = new Set(Object.keys(THEME_PRESETS));
const VALID_SB_CATS = new Set(SPONSORBLOCK_CATEGORIES);
const VALID_EQ_PRESETS = new Set([...Object.keys(EQ_PRESETS), "custom"]);
const VALID_RYD_FORMATS = new Set(["compact", "exact", "ratio"]);
const VALID_STATUS_DISPLAY = new Set(["details", "state", "name"]);
const VALID_YTM_APP = new Set(["ytmusic", "youtube"]);
const VALID_LISTEN_MODES = new Set(["youtube", "webrtc"]);
const VALID_RTC_BITRATES = new Set([96, 128, 192]);

function clampMaxListeners(raw, mode) {
  const n = Math.floor(Number(raw));
  if (!Number.isFinite(n) || n < 1) return 100;
  return mode === "webrtc" ? Math.min(10000, n) : Math.min(200, n);
}
const VALID_CAPTIONS_MODES = new Set(["default", "off", "en", "ja", "ko", "es", "pt", "fr", "de"]);
const VALID_VIDEO_QUALITIES = new Set(["auto", "tiny", "small", "medium", "large", "hd720", "hd1080", "highres"]);

const DEFAULT_ADDON_PREFS = Object.freeze({
  sbShowToast: true,
  sbAutoSkip: true,
  rydFormat: "compact", // compact | exact | ratio
  rydShowRatio: false,
  captionsMode: "default", // default | off | en | ja | ko | es | pt
  videoQuality: "auto", // auto | tiny | small | medium | large | hd720 | hd1080 | highres
});

const DEFAULT_UI_TWEAKS = Object.freeze({
  hideVideo: false,
  ambientMode: false,
  blurNavBar: false,
  compactSidebar: false,
  hidePodcasts: false,
  performanceMode: false,
  unobtrusivePlayer: false,
});

const DEFAULT_SETTINGS = Object.freeze({
  rpcEnabled: true,
  showSessionTimer: true,
  showPaused: false,
  showLyricsButton: false,
  showPlaybackRate: true,
  statusDisplayType: "details",
  cleanTitles: false,
  ytmApp: "ytmusic",
  listenAlong: false,
  listenAlongMode: "youtube",
  rtcBitrate: 128,
  maxListeners: 100,
  showHostReactions: true,
  hostName: "",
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
  resumeLastTrack: false,
  lastTrack: null,
  pauseOnLockScreen: false,
  lyricsRomanize: false,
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
  audioFx: DEFAULT_AUDIO_FX,
  hotCuesEnabled: false,
  hotCues: Object.freeze({}),
  blocklist: Object.freeze({ artists: Object.freeze([]), tracks: Object.freeze([]) }),
  addonPrefs: DEFAULT_ADDON_PREFS,
  uiTweaks: DEFAULT_UI_TWEAKS,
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

function normalizeAddonPrefs(raw) {
  const src = raw && typeof raw === "object" ? raw : {};
  return {
    sbShowToast: src.sbShowToast === undefined ? DEFAULT_ADDON_PREFS.sbShowToast : Boolean(src.sbShowToast),
    sbAutoSkip: src.sbAutoSkip === undefined ? DEFAULT_ADDON_PREFS.sbAutoSkip : Boolean(src.sbAutoSkip),
    rydFormat: VALID_RYD_FORMATS.has(src.rydFormat) ? src.rydFormat : DEFAULT_ADDON_PREFS.rydFormat,
    rydShowRatio: Boolean(src.rydShowRatio),
    captionsMode: VALID_CAPTIONS_MODES.has(src.captionsMode) ? src.captionsMode : DEFAULT_ADDON_PREFS.captionsMode,
    videoQuality: VALID_VIDEO_QUALITIES.has(src.videoQuality) ? src.videoQuality : DEFAULT_ADDON_PREFS.videoQuality,
  };
}

function normalizeUiTweaks(raw) {
  const src = raw && typeof raw === "object" ? raw : {};
  return {
    hideVideo: Boolean(src.hideVideo),
    ambientMode: Boolean(src.ambientMode),
    blurNavBar: Boolean(src.blurNavBar),
    compactSidebar: Boolean(src.compactSidebar),
    hidePodcasts: Boolean(src.hidePodcasts),
    performanceMode: Boolean(src.performanceMode),
    unobtrusivePlayer: Boolean(src.unobtrusivePlayer),
  };
}

function normalizeLastTrack(raw) {
  if (!raw || typeof raw !== "object") return null;
  const videoId = typeof raw.videoId === "string" && /^[a-zA-Z0-9_-]{11}$/.test(raw.videoId) ? raw.videoId : "";
  if (!videoId) return null;
  const t = Number(raw.timeSec);
  const timeSec = Number.isFinite(t) && t >= 0 && t < 86400 ? Math.floor(t) : 0;
  return {
    videoId,
    timeSec,
    title: typeof raw.title === "string" ? raw.title.trim().slice(0, 140) : "",
    artist: typeof raw.artist === "string" ? raw.artist.trim().slice(0, 80) : "",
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
  const listenAlongMode = VALID_LISTEN_MODES.has(src.listenAlongMode)
    ? src.listenAlongMode
    : DEFAULT_SETTINGS.listenAlongMode;
  const rawBitrate = Number(src.rtcBitrate);
  const rtcBitrate = VALID_RTC_BITRATES.has(rawBitrate) ? rawBitrate : DEFAULT_SETTINGS.rtcBitrate;

  return {
    rpcEnabled: src.rpcEnabled === undefined ? DEFAULT_SETTINGS.rpcEnabled : Boolean(src.rpcEnabled),
    showSessionTimer:
      src.showSessionTimer === undefined
        ? DEFAULT_SETTINGS.showSessionTimer
        : Boolean(src.showSessionTimer),
    showPaused: Boolean(src.showPaused),
    showLyricsButton: Boolean(src.showLyricsButton),
    showPlaybackRate:
      src.showPlaybackRate === undefined
        ? DEFAULT_SETTINGS.showPlaybackRate
        : Boolean(src.showPlaybackRate),
    statusDisplayType: VALID_STATUS_DISPLAY.has(src.statusDisplayType)
      ? src.statusDisplayType
      : DEFAULT_SETTINGS.statusDisplayType,
    cleanTitles: Boolean(src.cleanTitles),
    ytmApp: VALID_YTM_APP.has(src.ytmApp) ? src.ytmApp : DEFAULT_SETTINGS.ytmApp,
    listenAlong: Boolean(src.listenAlong),
    listenAlongMode,
    rtcBitrate,
    maxListeners: clampMaxListeners(src.maxListeners, listenAlongMode),
    showHostReactions:
      src.showHostReactions === undefined
        ? DEFAULT_SETTINGS.showHostReactions
        : Boolean(src.showHostReactions),
    hostName: typeof src.hostName === "string" ? src.hostName.trim().slice(0, 32) : "",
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
    resumeLastTrack: Boolean(src.resumeLastTrack),
    lastTrack: normalizeLastTrack(src.lastTrack),
    pauseOnLockScreen: Boolean(src.pauseOnLockScreen),
    lyricsRomanize: Boolean(src.lyricsRomanize),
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
    customCss: typeof src.customCss === "string" ? sanitizeCustomCss(src.customCss) : "",
    cssTemplates: normalizeCssTemplates(src.cssTemplates),
    zoomFactor: clampZoomFactor(src.zoomFactor ?? DEFAULT_SETTINGS.zoomFactor),
    windowBounds: normalizeWindowBounds(src.windowBounds),
    eq: normalizeEq(src.eq),
    audioFx: normalizeAudioFx(src.audioFx),
    hotCuesEnabled: Boolean(src.hotCuesEnabled),
    hotCues: normalizeHotCuesMap(src.hotCues),
    blocklist: normalizeBlocklist(src.blocklist),
    addonPrefs: normalizeAddonPrefs(src.addonPrefs),
    uiTweaks: normalizeUiTweaks(src.uiTweaks),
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
    rtcBitrate: s.rtcBitrate,
    eq: { ...s.eq, bands: [...s.eq.bands] },
    audioFx: { ...s.audioFx },
    hotCuesEnabled: s.hotCuesEnabled,
    hotCues: { ...s.hotCues },
    blocklist: { artists: [...s.blocklist.artists], tracks: [...s.blocklist.tracks] },
    addonPrefs: { ...s.addonPrefs },
  };
}

function pickShellSettings(settings) {
  const s = normalizeSettings(settings);
  return {
    rpcEnabled: s.rpcEnabled,
    listenAlong: s.listenAlong,
    miniPlayerLyrics: s.miniPlayerLyrics,
  };
}

function pickLyricsSettings(settings) {
  const s = normalizeSettings(settings);
  return {
    lyricsRomanize: s.lyricsRomanize,
  };
}

function didBridgeSettingsChange(prev, next) {
  if (!prev || !next) return true;
  return (
    Boolean(prev.rpcEnabled) !== Boolean(next.rpcEnabled) ||
    Boolean(prev.showSessionTimer) !== Boolean(next.showSessionTimer) ||
    Boolean(prev.showPaused) !== Boolean(next.showPaused) ||
    Boolean(prev.showLyricsButton) !== Boolean(next.showLyricsButton) ||
    Boolean(prev.showPlaybackRate) !== Boolean(next.showPlaybackRate) ||
    String(prev.statusDisplayType || "details") !== String(next.statusDisplayType || "details") ||
    Boolean(prev.cleanTitles) !== Boolean(next.cleanTitles) ||
    String(prev.ytmApp || "ytmusic") !== String(next.ytmApp || "ytmusic") ||
    Boolean(prev.listenAlong) !== Boolean(next.listenAlong) ||
    String(prev.listenAlongMode || "youtube") !== String(next.listenAlongMode || "youtube") ||
    Number(prev.rtcBitrate || 128) !== Number(next.rtcBitrate || 128) ||
    Number(prev.maxListeners || 100) !== Number(next.maxListeners || 100) ||
    String(prev.hostName || "") !== String(next.hostName || "") ||
    Boolean(prev.roomPasswordEnabled) !== Boolean(next.roomPasswordEnabled) ||
    String(prev.roomPassword || "") !== String(next.roomPassword || "") ||
    Boolean(prev.customTunnelEnabled) !== Boolean(next.customTunnelEnabled) ||
    String(prev.customTunnelUrl || "") !== String(next.customTunnelUrl || "") ||
    String(prev.customTunnelToken || "") !== String(next.customTunnelToken || "")
  );
}

module.exports = {
  DEFAULT_ADDON_PREFS,
  DEFAULT_UI_TWEAKS,
  DEFAULT_SETTINGS,
  normalizeSettings,
  clampDb,
  pickYtmSettings,
  pickShellSettings,
  pickLyricsSettings,
  didBridgeSettingsChange,
};
