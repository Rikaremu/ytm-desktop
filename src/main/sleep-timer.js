"use strict";

function createSleepTimer({
  now = Date.now,
  setIntervalFn = setInterval,
  clearIntervalFn = clearInterval,
  onExpire,
  onStatus,
} = {}) {
  let interval = null;
  let active = false;
  let mode = "off"; // "off" | "countdown" | "track_end"
  let endAtMs = 0;
  let armedTrackKey = null;

  function remainingSec() {
    if (!active || mode !== "countdown") return 0;
    return Math.max(0, Math.ceil((endAtMs - now()) / 1000));
  }

  function getStatus() {
    return {
      active,
      mode,
      remainingSec: remainingSec(),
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
    stopInterval();
    active = false;
    mode = "off";
    endAtMs = 0;
    armedTrackKey = null;
    emit();
    if (typeof onExpire === "function") onExpire();
  }

  function cancel() {
    stopInterval();
    active = false;
    mode = "off";
    endAtMs = 0;
    armedTrackKey = null;
    emit();
  }

  function setMinutes(minutes) {
    const mins = Number(minutes);
    if (!Number.isFinite(mins) || mins <= 0) {
      cancel();
      return getStatus();
    }
    stopInterval();
    active = true;
    mode = "countdown";
    endAtMs = now() + Math.round(mins * 60_000);
    armedTrackKey = null;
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

  function setEndOfTrack(currentTrackKey) {
    stopInterval();
    active = true;
    mode = "track_end";
    endAtMs = 0;
    armedTrackKey = currentTrackKey || null;
    emit();
    return getStatus();
  }

  function onTrackUpdate(state) {
    if (!active || mode !== "track_end" || !state) return;
    const key = state.videoId || `${state.title || ""}::${state.artist || ""}`;
    if (!key || key === "::") return;
    if (!armedTrackKey) {
      armedTrackKey = key;
      return;
    }
    if (key !== armedTrackKey) {
      expire();
    }
  }

  return {
    setMinutes,
    setEndOfTrack,
    cancel,
    onTrackUpdate,
    getStatus,
    destroy: stopInterval,
  };
}

module.exports = { createSleepTimer };
