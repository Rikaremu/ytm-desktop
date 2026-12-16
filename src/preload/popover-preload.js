"use strict";

const { contextBridge, ipcRenderer } = require("electron");
const {
  IPC,
  EQ_BANDS,
  EQ_PRESETS,
  THEME_PRESETS,
  SPONSORBLOCK_CATEGORIES,
} = require("../shared/constants");
const pkg = require("../../package.json");

contextBridge.exposeInMainWorld("popoverApi", {
  appVersion: pkg.version || "1.0.0",
  constants: {
    EQ_BANDS,
    EQ_PRESETS,
    THEME_PRESETS: Object.fromEntries(
      Object.entries(THEME_PRESETS).map(([id, t]) => [
        id,
        { label: t.label, desc: t.desc, accent: t.accent },
      ])
    ),
    SPONSORBLOCK_CATEGORIES,
  },
  getSettings: () => ipcRenderer.invoke(IPC.SETTINGS_GET),
  updateSettings: (patch) => ipcRenderer.invoke(IPC.SETTINGS_UPDATE, patch),
  getBridgeStatus: () => ipcRenderer.invoke(IPC.BRIDGE_STATUS_GET),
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
  getAbLoop: () => ipcRenderer.invoke(IPC.AB_LOOP_GET),
  sendAbLoopCmd: (cmd) => ipcRenderer.send(IPC.AB_LOOP_CMD, cmd),
  openYoutubeQuery: (input) => ipcRenderer.invoke(IPC.OPEN_YT_QUERY, input),
  closePopover: () => ipcRenderer.send(IPC.POPOVER_CLOSE),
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
