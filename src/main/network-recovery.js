"use strict";

// Detects "the page failed or loaded while we had no connection" and reloads it once the network
// is back. Without this, launching with Windows before Wi-Fi is up leaves a dead YouTube Music page
// until the app is restarted.

const MIN_RELOAD_GAP_MS = 5_000;
const MAX_RELOAD_GAP_MS = 60_000;

function isNetworkErrorCode(code) {
  if (typeof code !== "number") return false;
  return code === -7 || code === -21 || (code <= -100 && code >= -199);
}

function createNetworkRecovery({
  isOnline,
  reload,
  intervalMs = 3_000,
  now = Date.now,
  setIntervalFn = setInterval,
  clearIntervalFn = clearInterval,
}) {
  let timer = null;
  let needsReload = false;
  let failedThisLoad = false;
  let failures = 0;
  let lastReloadAt = -Infinity;
  let failedUrl = null;
  let wasOnline = Boolean(isOnline());
  const reconnectCallbacks = [];

  function currentGap() {
    return Math.min(MIN_RELOAD_GAP_MS * 2 ** Math.max(0, failures - 1), MAX_RELOAD_GAP_MS);
  }

  function tick() {
    const online = Boolean(isOnline());
    if (online && !wasOnline) {
      for (const cb of reconnectCallbacks) {
        try {
          cb();
        } catch (_) {}
      }
    }
    wasOnline = online;

    if (needsReload && online && now() - lastReloadAt >= currentGap()) {
      lastReloadAt = now();
      needsReload = false;
      reload(failedUrl);
    }
  }

  return {
    start() {
      if (timer) return;
      timer = setIntervalFn(tick, intervalMs);
      if (timer && typeof timer.unref === "function") timer.unref();
    },
    stop() {
      if (timer) clearIntervalFn(timer);
      timer = null;
    },
    markLoadStart() {
      failedThisLoad = false;
    },
    markFailed(url) {
      failedThisLoad = true;
      needsReload = true;
      failures += 1;
      lastReloadAt = now();
      if (typeof url === "string" && url.startsWith("https://")) failedUrl = url;
    },
    markLoaded() {
      if (failedThisLoad) return;
      if (isOnline()) {
        needsReload = false;
        failures = 0;
        failedUrl = null;
      } else {
        needsReload = true; // rendered from cache with no connection; API calls will be dead
      }
    },
    onReconnect(cb) {
      reconnectCallbacks.push(cb);
    },
    tick,
  };
}

module.exports = { createNetworkRecovery, isNetworkErrorCode };
