"use strict";

const { contextBridge, ipcRenderer } = require("electron");
const {
  IPC,
  EQ_BANDS,
  EQ_PRESETS,
  THEME_PRESETS,
  SPONSORBLOCK_CATEGORIES,
} = require("../shared/constants");
const { DEFAULT_HOTKEYS, OPTIONAL_HOTKEY_FIELDS } = require("../shared/hotkeys-core");
const { getBuiltInCssTemplates } = require("../shared/css-templates-core");
const { AUDIO_FX_PRESETS, DEFAULT_AUDIO_FX } = require("../shared/audio-fx-core");
const { parseTimestampInput, parseSmartNumber, formatTimestampMs } = require("../shared/ab-loop-core");
const { formatListenDuration } = require("../shared/stats-core");
const pkg = require("../../package.json");

contextBridge.exposeInMainWorld("popoverApi", {
  appVersion: pkg.version || "1.0.0",
  constants: {
    EQ_BANDS,
    EQ_PRESETS,
    AUDIO_FX_PRESETS,
    DEFAULT_AUDIO_FX,
    THEME_PRESETS: Object.fromEntries(
      Object.entries(THEME_PRESETS).map(([id, t]) => [
        id,
        { label: t.label, desc: t.desc, accent: t.accent },
      ])
    ),
    BUILT_IN_CSS_TEMPLATES: getBuiltInCssTemplates(),
    SPONSORBLOCK_CATEGORIES,
    DEFAULT_HOTKEYS,
    OPTIONAL_HOTKEY_FIELDS,
  },
  parseTimestampInput,
  parseSmartNumber,
  formatTimestampMs,
  formatListenDuration,
  getSettings: () => ipcRenderer.invoke(IPC.SETTINGS_GET),
  updateSettings: (patch) => ipcRenderer.invoke(IPC.SETTINGS_UPDATE, patch),
  getBridgeStatus: () => ipcRenderer.invoke(IPC.BRIDGE_STATUS_GET),
  resetBridge: () => ipcRenderer.invoke(IPC.BRIDGE_RESET),
  retryTunnel: () => ipcRenderer.invoke(IPC.TUNNEL_RETRY),
  getEmeStatus: () => ipcRenderer.invoke(IPC.EQ_EME_GET),
  disableEqAndReload: () => ipcRenderer.invoke(IPC.EQ_DISABLE_RELOAD),
  resetLogin: () => ipcRenderer.invoke(IPC.RESET_LOGIN),
  copyText: (str) => ipcRenderer.invoke(IPC.COPY_TEXT, str),
  openExternal: (key) => ipcRenderer.invoke(IPC.OPEN_EXTERNAL, key),
  getUpdateStatus: () => ipcRenderer.invoke(IPC.UPDATE_GET),
  checkForUpdates: () => ipcRenderer.invoke(IPC.UPDATE_CHECK),
  installUpdate: () => ipcRenderer.invoke(IPC.UPDATE_INSTALL),
  getSleepTimer: () => ipcRenderer.invoke(IPC.SLEEP_TIMER_GET),
  setSleepTimer: (req) => ipcRenderer.invoke(IPC.SLEEP_TIMER_SET, req),
  lastfmBeginAuth: (creds) => ipcRenderer.invoke(IPC.LASTFM_AUTH_BEGIN, creds),
  lastfmCompleteAuth: () => ipcRenderer.invoke(IPC.LASTFM_AUTH_COMPLETE),
  lastfmDisconnect: () => ipcRenderer.invoke(IPC.LASTFM_DISCONNECT),
  listenbrainzConnect: (token) => ipcRenderer.invoke(IPC.LISTENBRAINZ_CONNECT, token),
  listenbrainzDisconnect: () => ipcRenderer.invoke(IPC.LISTENBRAINZ_DISCONNECT),
  getCompanionApiStatus: () => ipcRenderer.invoke(IPC.COMPANION_API_GET),
  getAudioDevices: () => ipcRenderer.invoke(IPC.AUDIO_DEVICES_GET),
  pickPlaylistFile: () => ipcRenderer.invoke(IPC.PLAYLIST_IMPORT_PICK),
  parsePlaylistText: (text) => ipcRenderer.invoke(IPC.PLAYLIST_IMPORT_PARSE, text),
  resolvePlaylist: (tracks) => ipcRenderer.invoke(IPC.PLAYLIST_IMPORT_RESOLVE, tracks),
  cancelPlaylistResolve: () => ipcRenderer.send(IPC.PLAYLIST_IMPORT_CANCEL),
  openPlaylistUrl: (url) => ipcRenderer.invoke(IPC.PLAYLIST_IMPORT_OPEN, url),
  exportCssTemplates: () => ipcRenderer.invoke(IPC.CSS_TEMPLATES_EXPORT),
  importCssTemplates: () => ipcRenderer.invoke(IPC.CSS_TEMPLATES_IMPORT),
  captureDynamicCss: () => ipcRenderer.invoke(IPC.CSS_CAPTURE_DYNAMIC),
  getAbLoop: () => ipcRenderer.invoke(IPC.AB_LOOP_GET),
  sendAbLoopCmd: (cmd) => ipcRenderer.send(IPC.AB_LOOP_CMD, cmd),
  openYoutubeQuery: (input) => ipcRenderer.invoke(IPC.OPEN_YT_QUERY, input),
  exportSettings: () => ipcRenderer.invoke(IPC.SETTINGS_EXPORT),
  importSettings: () => ipcRenderer.invoke(IPC.SETTINGS_IMPORT),
  importPearConfig: () => ipcRenderer.invoke(IPC.PEAR_IMPORT),
  getAdblockStatus: () => ipcRenderer.invoke(IPC.ADBLOCK_STATUS_GET),
  refreshAdblock: () => ipcRenderer.invoke(IPC.ADBLOCK_REFRESH),
  getStreamInfo: () => ipcRenderer.invoke(IPC.STREAM_INFO_GET),
  setHotCue: (payload) => ipcRenderer.invoke(IPC.HOT_CUES_SET, payload),
  clearHotCues: (videoId) => ipcRenderer.invoke(IPC.HOT_CUES_CLEAR, videoId),
  getStats: () => ipcRenderer.invoke(IPC.STATS_GET),
  resetStats: () => ipcRenderer.invoke(IPC.STATS_RESET),
  exportStats: () => ipcRenderer.invoke(IPC.STATS_EXPORT),
  sendPlayerCommand: (cmd) => ipcRenderer.send(IPC.PLAYER_COMMAND, cmd),
  toggleFullscreen: () => ipcRenderer.send(IPC.TOGGLE_FULLSCREEN),
  closePopover: () => ipcRenderer.send(IPC.POPOVER_CLOSE),
  onStreamInfo: (cb) => {
    const handler = (_ev, info) => cb(info);
    ipcRenderer.on(IPC.STREAM_INFO, handler);
    return () => ipcRenderer.removeListener(IPC.STREAM_INFO, handler);
  },
  onAudioDevices: (cb) => {
    const handler = (_ev, list) => cb(list);
    ipcRenderer.on(IPC.AUDIO_DEVICES_LIST, handler);
    return () => ipcRenderer.removeListener(IPC.AUDIO_DEVICES_LIST, handler);
  },
  onCompanionApiStatus: (cb) => {
    const handler = (_ev, st) => cb(st);
    ipcRenderer.on(IPC.COMPANION_API_STATUS, handler);
    return () => ipcRenderer.removeListener(IPC.COMPANION_API_STATUS, handler);
  },
  onPlaylistImportProgress: (cb) => {
    const handler = (_ev, prog) => cb(prog);
    ipcRenderer.on(IPC.PLAYLIST_IMPORT_PROGRESS, handler);
    return () => ipcRenderer.removeListener(IPC.PLAYLIST_IMPORT_PROGRESS, handler);
  },
  onAbLoop: (cb) => {
    const handler = (_ev, st) => cb(st);
    ipcRenderer.on(IPC.AB_LOOP_STATE, handler);
    return () => ipcRenderer.removeListener(IPC.AB_LOOP_STATE, handler);
  },
  onSleepTimer: (cb) => {
    const handler = (_ev, status) => cb(status);
    ipcRenderer.on(IPC.SLEEP_TIMER_STATUS, handler);
    return () => ipcRenderer.removeListener(IPC.SLEEP_TIMER_STATUS, handler);
  },
  onUpdateStatus: (cb) => {
    const handler = (_ev, status) => cb(status);
    ipcRenderer.on(IPC.UPDATE_STATUS, handler);
    return () => ipcRenderer.removeListener(IPC.UPDATE_STATUS, handler);
  },
  onBridgeStatus: (cb) => {
    const handler = (_ev, status) => cb(status);
    ipcRenderer.on(IPC.BRIDGE_STATUS, handler);
    return () => ipcRenderer.removeListener(IPC.BRIDGE_STATUS, handler);
  },
  onCloudflaredProgress: (cb) => {
    const handler = (_ev, progress) => cb(progress);
    ipcRenderer.on(IPC.CLOUDFLARED_PROGRESS, handler);
    return () => ipcRenderer.removeListener(IPC.CLOUDFLARED_PROGRESS, handler);
  },
  onEmeStatus: (cb) => {
    const handler = (_ev, status) => cb(status);
    ipcRenderer.on(IPC.EQ_EME_STATE, handler);
    return () => ipcRenderer.removeListener(IPC.EQ_EME_STATE, handler);
  },
  onSettingsChanged: (cb) => {
    const handler = (_ev, s) => cb(s);
    ipcRenderer.on(IPC.SETTINGS_CHANGED, handler);
    return () => ipcRenderer.removeListener(IPC.SETTINGS_CHANGED, handler);
  },
});
