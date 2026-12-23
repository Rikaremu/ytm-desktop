"use strict";

const { contextBridge, ipcRenderer } = require("electron");
const { IPC } = require("../shared/constants");
const { findActiveLineIndex } = require("../shared/lyrics-core");
const { createProgressSmoother } = require("../shared/progress-smoother");
const { hasRomanizableScript, romanizeLine } = require("../shared/romanize-core");

const smoother = createProgressSmoother();

contextBridge.exposeInMainWorld("lyricsApi", {
  findActiveLineIndex,
  hasRomanizableScript,
  romanizeLine,
  syncProgress: (state, nowMono, nowWall) => smoother.sync(state, nowMono, nowWall),
  getLiveTime: (nowMono) => smoother.getTime(nowMono),
  resetProgress: () => smoother.reset(),
  getSettings: () => ipcRenderer.invoke(IPC.SETTINGS_GET),
  updateSettings: (patch) => ipcRenderer.invoke(IPC.SETTINGS_UPDATE, patch),
  getLyrics: (query) => ipcRenderer.invoke(IPC.LYRICS_GET, query),
  copyText: (str) => ipcRenderer.invoke(IPC.COPY_TEXT, str),
  seekTo: (timeSec) => ipcRenderer.send(IPC.PLAYER_COMMAND, { type: "SEEK", time: timeSec }),
  close: () => ipcRenderer.send(IPC.LYRICS_TOGGLE),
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
  onSettingsChanged: (cb) => {
    const handler = (_ev, s) => cb(s);
    ipcRenderer.on(IPC.SETTINGS_CHANGED, handler);
    return () => ipcRenderer.removeListener(IPC.SETTINGS_CHANGED, handler);
  },
  onThemeAccentChanged: (cb) => {
    const handler = (_ev, pal) => cb(pal);
    ipcRenderer.on(IPC.THEME_ACCENT_CHANGED, handler);
    return () => ipcRenderer.removeListener(IPC.THEME_ACCENT_CHANGED, handler);
  },
});
