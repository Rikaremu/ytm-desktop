"use strict";

function normalizeTimerAction(raw) {
  return raw === "quit" ? "quit" : "pause";
}

function createSleepTimer({
  now = Date.now,
  setIntervalFn = setInterval,
  clearIntervalFn = clearInterval,
  onExpire,
  onStatus,
} = {}) {
  let interval = null;
  let active = false;
  let mode = "off"; // "off" | "countdown" | "track_end" | "tracks"
  let endAtMs = 0;
  let armedTrackKey = null;
  let remainingTracks = 0;
  let fadeOut = false;
  let action = "pause";

  function remainingSec() {
    if (!active || mode !== "countdown") return 0;
    return Math.max(0, Math.ceil((endAtMs - now()) / 1000));
  }

  function getStatus() {
    return {
      active,
      mode,
      remainingSec: remainingSec(),
      remainingTracks: active && (mode === "tracks" || mode === "track_end") ? remainingTracks : 0,
      fadeOut,
      action,
    };
  }

  function emit() {
    if (typeof onStatus === "function") onStatus(getStatus());
  }

  function stopInterval() {
    if (interval !== null) {
      clearIntervalFn(interval);
      interval = null;
    }
  }

  function expire() {
    const info = { action, fadeOut };
    stopInterval();
    active = false;
    mode = "off";
    endAtMs = 0;
    armedTrackKey = null;
    remainingTracks = 0;
    fadeOut = false;
    action = "pause";
    emit();
    if (typeof onExpire === "function") onExpire(info);
  }

  function cancel() {
    stopInterval();
    active = false;
    mode = "off";
    endAtMs = 0;
    armedTrackKey = null;
    remainingTracks = 0;
    fadeOut = false;
    action = "pause";
    emit();
  }

  function setMinutes(minutes, opts = {}) {
    const rawMins = Number(minutes);
    if (!Number.isFinite(rawMins) || rawMins <= 0) {
      cancel();
      return getStatus();
    }
    const mins = Math.min(480, Math.max(1 / 60, rawMins));
    stopInterval();
    active = true;
    mode = "countdown";
    endAtMs = now() + Math.round(mins * 60_000);
    armedTrackKey = null;
    remainingTracks = 0;
    fadeOut = Boolean(opts && opts.fadeOut);
    action = normalizeTimerAction(opts && opts.action);
    interval = setIntervalFn(() => {
      if (!active || mode !== "countdown") return;
      if (now() >= endAtMs) {
        expire();
      } else {
        emit();
      }
    }, 1000);
    if (interval && typeof interval.unref === "function") interval.unref();
    emit();
    return getStatus();
  }

  function setEndOfTrack(currentTrackKey, opts = {}) {
    stopInterval();
    active = true;
    mode = "track_end";
    endAtMs = 0;
    armedTrackKey = currentTrackKey || null;
    remainingTracks = 1;
    fadeOut = Boolean(opts && opts.fadeOut);
    action = normalizeTimerAction(opts && opts.action);
    emit();
    return getStatus();
  }

  function setTrackCount(count, currentTrackKey, opts = {}) {
    const n = Math.floor(Number(count));
    if (!Number.isFinite(n) || n <= 0) {
      cancel();
      return getStatus();
    }
    stopInterval();
    active = true;
    mode = "tracks";
    endAtMs = 0;
    armedTrackKey = currentTrackKey || null;
    remainingTracks = Math.min(20, Math.max(1, n));
    fadeOut = Boolean(opts && opts.fadeOut);
    action = normalizeTimerAction(opts && opts.action);
    emit();
    return getStatus();
  }

  function onTrackUpdate(state) {
    if (!active || (mode !== "track_end" && mode !== "tracks") || !state) return;
    const key = state.videoId || `${state.title || ""}::${state.artist || ""}`;
    if (!key || key === "::") return;
    if (!armedTrackKey) {
      armedTrackKey = key;
      return;
    }
    if (key !== armedTrackKey) {
      armedTrackKey = key;
      if (mode === "track_end") {
        expire();
      } else {
        remainingTracks = Math.max(0, remainingTracks - 1);
        if (remainingTracks <= 0) {
          expire();
        } else {
          emit();
        }
      }
    }
  }

  return {
    setMinutes,
    setEndOfTrack,
    setTrackCount,
    cancel,
    onTrackUpdate,
    getStatus,
    destroy: stopInterval,
  };
}

module.exports = { createSleepTimer };
