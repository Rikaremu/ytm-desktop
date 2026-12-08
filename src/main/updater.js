"use strict";

const {
  RELEASES_API_URL,
  isNewerVersion,
  parseReleasePayload,
} = require("../shared/updater-core");

function createUpdateChecker({
  currentVersion,
  fetchFn = globalThis.fetch,
  onStatus,
  initialDelayMs = 12_000,
  intervalMs = 6 * 60 * 60 * 1000,
}) {
  let startTimer = null;
  let pollTimer = null;
  let inFlight = null;

  const state = {
    currentVersion: String(currentVersion || "1.0.0"),
    available: false,
    latestVersion: null,
    releaseUrl: null,
    downloadUrl: null,
    checking: false,
    checked: false,
    error: null,
  };

  function emit() {
    if (typeof onStatus === "function") {
      onStatus({ ...state });
    }
  }

  async function checkNow() {
    if (inFlight) return inFlight;
    state.checking = true;
    state.error = null;
    emit();

    inFlight = (async () => {
      try {
        const res = await fetchFn(RELEASES_API_URL, {
          headers: {
            Accept: "application/vnd.github+json",
            "User-Agent": `ytm-desktop/${state.currentVersion}`,
          },
          signal: AbortSignal.timeout(8000),
        });
        if (!res || !res.ok) {
          // 404 (no public releases yet) or transient API error: stay quiet
          state.available = false;
          state.checked = true;
          return { ...state };
        }
        const data = await res.json();
        const release = parseReleasePayload(data);
        if (release && isNewerVersion(state.currentVersion, release.version)) {
          state.available = true;
          state.latestVersion = release.version;
          state.releaseUrl = release.releaseUrl;
          state.downloadUrl = release.downloadUrl;
        } else {
          state.available = false;
          state.latestVersion = release ? release.version : null;
          state.releaseUrl = release ? release.releaseUrl : null;
          state.downloadUrl = release ? release.downloadUrl : null;
        }
        state.checked = true;
        return { ...state };
      } catch (_) {
        state.available = false;
        state.checked = true;
        return { ...state };
      } finally {
        state.checking = false;
        inFlight = null;
        emit();
      }
    })();

    return inFlight;
  }

  function start() {
    stop();
    startTimer = setTimeout(() => {
      startTimer = null;
      checkNow();
      pollTimer = setInterval(() => checkNow(), intervalMs);
    }, initialDelayMs);
  }

  function stop() {
    if (startTimer) {
      clearTimeout(startTimer);
      startTimer = null;
    }
    if (pollTimer) {
      clearInterval(pollTimer);
      pollTimer = null;
    }
  }

  return {
    start,
    stop,
    checkNow,
    getStatus: () => ({ ...state }),
  };
}

module.exports = { createUpdateChecker };
