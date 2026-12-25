"use strict";

const { contextBridge, ipcRenderer } = require("electron");
const { IPC } = require("../shared/constants");
const { findActiveLineIndex } = require("../shared/lyrics-core");
const { createProgressSmoother } = require("../shared/progress-smoother");

const smoother = createProgressSmoother();

contextBridge.exposeInMainWorld("shellApi", {
  syncProgress: (state, nowMono, nowWall) => smoother.sync(state, nowMono, nowWall),
  getLiveTime: (nowMono) => smoother.getTime(nowMono),
  getLiveProgress: (nowMono) => smoother.getProgress(nowMono),
  resetProgress: () => smoother.reset(),
  windowAction: (action) => ipcRenderer.send(IPC.WINDOW_ACTION, action),
  nav: (dir) => ipcRenderer.send(IPC.NAV_ACTION, dir),
  toggleMini: () => ipcRenderer.send(IPC.MINI_TOGGLE),
  togglePopover: () => ipcRenderer.send(IPC.POPOVER_TOGGLE),
  toggleLyrics: () => ipcRenderer.send(IPC.LYRICS_TOGGLE),
  togglePip: () => ipcRenderer.send(IPC.PIP_TOGGLE),
  playerCommand: (cmd) => ipcRenderer.send(IPC.PLAYER_COMMAND, cmd),
  getBridgeStatus: () => ipcRenderer.invoke(IPC.BRIDGE_STATUS_GET),
  getSettings: () => ipcRenderer.invoke(IPC.SETTINGS_GET),
  getEmeStatus: () => ipcRenderer.invoke(IPC.EQ_EME_GET),
  disableEqAndReload: () => ipcRenderer.invoke(IPC.EQ_DISABLE_RELOAD),
  getUpdateStatus: () => ipcRenderer.invoke(IPC.UPDATE_GET),
  installUpdate: () => ipcRenderer.invoke(IPC.UPDATE_INSTALL),
  getSleepTimer: () => ipcRenderer.invoke(IPC.SLEEP_TIMER_GET),
  getYtmUrlState: () => ipcRenderer.invoke(IPC.YTM_URL_GET),
  openYoutubeQuery: (input) => ipcRenderer.invoke(IPC.OPEN_YT_QUERY, input),
  copyText: (str) => ipcRenderer.invoke(IPC.COPY_TEXT, str),
  getLyrics: (query) => ipcRenderer.invoke(IPC.LYRICS_GET, query),
  findActiveLineIndex,
  onVolumeState: (cb) => {
    const handler = (_ev, st) => cb(st);
    ipcRenderer.on(IPC.VOLUME_STATE, handler);
    return () => ipcRenderer.removeListener(IPC.VOLUME_STATE, handler);
  },
  onPipState: (cb) => {
    const handler = (_ev, st) => cb(st);
    ipcRenderer.on(IPC.PIP_STATE, handler);
    return () => ipcRenderer.removeListener(IPC.PIP_STATE, handler);
  },
  onThemeAccentChanged: (cb) => {
    const handler = (_ev, st) => cb(st);
    ipcRenderer.on(IPC.THEME_ACCENT_CHANGED, handler);
    return () => ipcRenderer.removeListener(IPC.THEME_ACCENT_CHANGED, handler);
  },
  onYtmUrlState: (cb) => {
    const handler = (_ev, st) => cb(st);
    ipcRenderer.on(IPC.YTM_URL_STATE, handler);
    return () => ipcRenderer.removeListener(IPC.YTM_URL_STATE, handler);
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
  onEmeStatus: (cb) => {
    const handler = (_ev, status) => cb(status);
    ipcRenderer.on(IPC.EQ_EME_STATE, handler);
    return () => ipcRenderer.removeListener(IPC.EQ_EME_STATE, handler);
  },
  onState: (cb) => {
    const handler = (_ev, state) => cb(state);
    ipcRenderer.on(IPC.STATE_UPDATE, handler);
    return () => ipcRenderer.removeListener(IPC.STATE_UPDATE, handler);
  },
  onModeChange: (cb) => {
    const handler = (_ev, mode) => cb(mode);
    ipcRenderer.on(IPC.MODE_CHANGED, handler);
    return () => ipcRenderer.removeListener(IPC.MODE_CHANGED, handler);
  },
  onBridgeStatus: (cb) => {
    const handler = (_ev, status) => cb(status);
    ipcRenderer.on(IPC.BRIDGE_STATUS, handler);
    return () => ipcRenderer.removeListener(IPC.BRIDGE_STATUS, handler);
  },
  onSettingsChanged: (cb) => {
    const handler = (_ev, s) => cb(s);
    ipcRenderer.on(IPC.SETTINGS_CHANGED, handler);
    return () => ipcRenderer.removeListener(IPC.SETTINGS_CHANGED, handler);
  },
});
