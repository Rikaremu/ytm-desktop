"use strict";

const { contextBridge, ipcRenderer } = require("electron");
const { IPC } = require("../shared/constants");
const { findActiveLineIndex } = require("../shared/lyrics-core");

contextBridge.exposeInMainWorld("lyricsApi", {
  findActiveLineIndex,
  getLyrics: (query) => ipcRenderer.invoke(IPC.LYRICS_GET, query),
  seekTo: (timeSec) => ipcRenderer.send(IPC.PLAYER_COMMAND, { type: "SEEK", time: timeSec }),
  close: () => ipcRenderer.send(IPC.LYRICS_TOGGLE),
  onState: (cb) => {
    const handler = (_ev, state) => cb(state);
    ipcRenderer.on(IPC.STATE_UPDATE, handler);
    return () => ipcRenderer.removeListener(IPC.STATE_UPDATE, handler);
  },
});
