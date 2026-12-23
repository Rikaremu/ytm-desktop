"use strict";

// Monotonic playback-time interpolator for OBS overlay, Mini-Player, and synced lyrics.
// Keeps progress bars silky-smooth and prevents backward/forward jitter between state ticks,
// snapping immediately only on track changes, pause/resume, rate changes, or real seeks.
function createProgressSmoother(options) {
  var opts = options || {};
  var snapThresholdSec =
    typeof opts.snapThresholdSec === "number" && opts.snapThresholdSec > 0
      ? opts.snapThresholdSec
      : 1.25;

  var hasTrack = false;
  var trackKey = "";
  var anchorPos = 0;
  var anchorMonoMs = 0;
  var paused = true;
  var isLive = false;
  var rate = 1;
  var duration = 0;

  function getTime(nowMonoMs) {
    if (!hasTrack) return 0;
    if (paused || isLive) return anchorPos;
    var elapsed = Math.max(0, (nowMonoMs - anchorMonoMs) / 1000);
    var pos = anchorPos + elapsed * rate;
    return duration > 0 ? Math.min(duration, pos) : pos;
  }

  function getProgress(nowMonoMs) {
    if (!hasTrack) return 0;
    if (isLive) return 1;
    if (duration <= 0) return 0;
    return Math.max(0, Math.min(1, getTime(nowMonoMs) / duration));
  }

  function reset() {
    hasTrack = false;
    trackKey = "";
    anchorPos = 0;
    anchorMonoMs = 0;
    paused = true;
    isLive = false;
    rate = 1;
    duration = 0;
  }

  function sync(state, nowMonoMs, nowWallMs) {
    if (!state || (!state.title && !state.videoId)) {
      reset();
      return 0;
    }
    var wall = typeof nowWallMs === "number" ? nowWallMs : Date.now();
    var key = String(state.videoId || "") + "::" + String(state.title || "") + "::" + String(state.artist || "");
    var nextPaused = Boolean(state.paused);
    var nextLive = Boolean(state.isLive);
    var rawRate = Number(state.playbackRate);
    var nextRate = Number.isFinite(rawRate) && rawRate > 0 ? rawRate : 1;
    var rawDur = Number(state.duration);
    var nextDur = Number.isFinite(rawDur) && rawDur > 0 ? rawDur : 0;
    var rawBase = Number(state.currentTime);
    var basePos = Number.isFinite(rawBase) && rawBase >= 0 ? rawBase : 0;

    var ageSec = 0;
    if (Number.isFinite(state.serverTime) && Number.isFinite(state.updatedAt)) {
      ageSec = Math.max(0, Math.min(60, (state.serverTime - state.updatedAt) / 1000));
    } else if (Number.isFinite(state.timestamp)) {
      ageSec = Math.max(0, Math.min(60, (wall - state.timestamp) / 1000));
    } else if (Number.isFinite(state.updatedAt)) {
      ageSec = Math.max(0, Math.min(60, (wall - state.updatedAt) / 1000));
    }

    var incomingPos = nextPaused || nextLive ? basePos : basePos + ageSec * nextRate;
    if (nextDur > 0) incomingPos = Math.min(nextDur, incomingPos);

    var curPos = getTime(nowMonoMs);
    var shouldSnap =
      !hasTrack ||
      key !== trackKey ||
      nextPaused !== paused ||
      nextLive !== isLive ||
      nextPaused ||
      Math.abs(nextRate - rate) > 0.005 ||
      Math.abs(incomingPos - curPos) > snapThresholdSec;

    if (shouldSnap) {
      hasTrack = true;
      trackKey = key;
      anchorPos = incomingPos;
      anchorMonoMs = nowMonoMs;
      paused = nextPaused;
      isLive = nextLive;
      rate = nextRate;
      duration = nextDur;
      return anchorPos;
    }

    duration = nextDur;
    // Continuous playback within drift tolerance: never step backward.
    // If slightly behind real playback, catch up smoothly without jarring jumps.
    if (incomingPos > curPos + 0.15) {
      anchorPos = curPos + (incomingPos - curPos) * 0.25;
      anchorMonoMs = nowMonoMs;
    }
    return getTime(nowMonoMs);
  }

  return {
    sync: sync,
    getTime: getTime,
    getProgress: getProgress,
    reset: reset,
  };
}

module.exports = { createProgressSmoother };
