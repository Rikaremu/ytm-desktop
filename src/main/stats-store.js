"use strict";

const fs = require("node:fs");
const path = require("node:path");
const {
  createEmptyStats,
  makeTrackStatKey,
  normalizeStats,
  recordTrackPlay,
  summarizeStats,
  buildPlayLookupMap,
} = require("../shared/stats-core");

function createStatsStore(filePath, { now = Date.now } = {}) {
  let data = load();
  let dirty = false;
  let saveTimer = null;

  // Active track play session tracking
  let activeKey = "";
  let activeTrack = null;
  let activeAccumSec = 0;
  let activeLastTickMs = 0;
  let activeLastPosSec = 0;
  let activePlayCounted = false;
  let activeUnflushedSec = 0;

  function load() {
    try {
      if (filePath && fs.existsSync(filePath)) {
        const parsed = JSON.parse(fs.readFileSync(filePath, "utf8"));
        return normalizeStats(parsed);
      }
    } catch (_) {}
    return createEmptyStats();
  }

  function writeNow() {
    if (!dirty || !filePath) return;
    dirty = false;
    try {
      fs.mkdirSync(path.dirname(filePath), { recursive: true });
      const tmp = `${filePath}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(data, null, 2), "utf8");
      fs.renameSync(tmp, filePath);
    } catch (_) {}
  }

  function scheduleSave() {
    dirty = true;
    if (saveTimer) return;
    saveTimer = setTimeout(() => {
      saveTimer = null;
      writeNow();
    }, 2500);
    if (typeof saveTimer.unref === "function") saveTimer.unref();
  }

  function flushActiveListenSec(tNow) {
    if (!activeTrack || activeUnflushedSec < 1) return;
    const sec = Math.floor(activeUnflushedSec);
    activeUnflushedSec -= sec;
    if (sec > 0) {
      recordTrackPlay(
        data,
        { ...activeTrack, listenedSec: sec, incrementPlay: false },
        tNow
      );
      scheduleSave();
    }
  }

  function onPlaybackState(state) {
    const tNow = now();
    if (!state || state.type !== "STATE" || !state.title || state.isLive) {
      flushActiveListenSec(tNow);
      activeLastTickMs = 0;
      return;
    }

    const key = makeTrackStatKey(state.videoId, state.title, state.artist);
    if (!key) return;

    if (key !== activeKey) {
      flushActiveListenSec(tNow);
      activeKey = key;
      activeTrack = {
        videoId: state.videoId || "",
        title: state.title || "",
        artist: state.artist || "",
        artworkUrl: state.artworkUrl || "",
        duration: Number(state.duration) || 0,
      };
      activeAccumSec = 0;
      activeUnflushedSec = 0;
      activePlayCounted = false;
      activeLastPosSec = Number(state.currentTime) || 0;
      activeLastTickMs = state.paused ? 0 : tNow;
      return;
    }

    // Detect Repeat-One / track restart so looping a favorite song counts each play
    const curPos = Number(state.currentTime) || 0;
    if (activePlayCounted && activeLastPosSec > 20 && curPos < 5) {
      flushActiveListenSec(tNow);
      activeAccumSec = 0;
      activePlayCounted = false;
    }
    activeLastPosSec = curPos;

    // Update metadata if artwork/duration arrived late
    if (state.artworkUrl) activeTrack.artworkUrl = state.artworkUrl;
    if (state.duration > 0) activeTrack.duration = state.duration;

    if (state.paused) {
      if (activeLastTickMs > 0) {
        const dt = Math.max(0, Math.min(25, (tNow - activeLastTickMs) / 1000));
        activeAccumSec += dt;
        activeUnflushedSec += dt;
      }
      activeLastTickMs = 0;
      flushActiveListenSec(tNow);
      return;
    }

    if (activeLastTickMs > 0) {
      const dt = Math.max(0, Math.min(25, (tNow - activeLastTickMs) / 1000));
      activeAccumSec += dt;
      activeUnflushedSec += dt;
    }
    activeLastTickMs = tNow;

    const dur = activeTrack.duration || 0;
    const thresholdSec = dur > 0 && dur < 50 ? Math.max(10, dur * 0.5) : 25;
    if (!activePlayCounted && activeAccumSec >= thresholdSec) {
      activePlayCounted = true;
      const flushSec = Math.floor(activeUnflushedSec);
      activeUnflushedSec -= flushSec;
      recordTrackPlay(
        data,
        { ...activeTrack, listenedSec: flushSec, incrementPlay: true },
        tNow
      );
      scheduleSave();
    } else if (activePlayCounted && activeUnflushedSec >= 15) {
      flushActiveListenSec(tNow);
    }
  }

  function reset() {
    data = createEmptyStats();
    activeKey = "";
    activeTrack = null;
    activeAccumSec = 0;
    activeUnflushedSec = 0;
    activePlayCounted = false;
    activeLastTickMs = 0;
    dirty = true;
    writeNow();
    return summarizeStats(data);
  }

  function flush() {
    flushActiveListenSec(now());
    if (saveTimer) {
      clearTimeout(saveTimer);
      saveTimer = null;
    }
    writeNow();
  }

  return {
    onPlaybackState,
    getSummary: (topN = 8) => summarizeStats(data, topN),
    getPlayMap: () => buildPlayLookupMap(data),
    exportJson: () => JSON.stringify(data, null, 2),
    reset,
    flush,
  };
}

module.exports = { createStatsStore };
