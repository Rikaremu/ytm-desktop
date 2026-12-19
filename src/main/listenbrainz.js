"use strict";

const { shouldSubmitListenBrainz, buildListenPayload } = require("../shared/listenbrainz-core");

const LB_BASE = "https://api.listenbrainz.org/1";

function createListenBrainzClient({
  getConfig,
  fetchFn = globalThis.fetch,
  now = Date.now,
  appVersion = "1.2.4",
}) {
  let currentTrackKey = null;
  let trackStartSec = 0;
  let accumulatedSec = 0;
  let lastTickMs = null;
  let scrobbled = false;
  let nowPlayingSent = false;

  async function request(endpoint, { method = "GET", token, body = null } = {}) {
    const headers = {
      Authorization: `Token ${token}`,
      "User-Agent": `YTM-Desktop-by-Rika/${appVersion} (+https://github.com/Rikaremu/ytm-desktop)`,
    };
    const opts = { method, headers, signal: AbortSignal.timeout(8000) };
    if (body !== null) {
      headers["Content-Type"] = "application/json";
      opts.body = JSON.stringify(body);
    }
    const res = await fetchFn(`${LB_BASE}${endpoint}`, opts);
    const data = await res.json().catch(() => null);
    if (!res.ok) {
      throw new Error((data && data.error) || `ListenBrainz HTTP ${res.status}`);
    }
    return data;
  }

  async function validateToken(token) {
    const clean = typeof token === "string" ? token.trim() : "";
    if (!clean) throw new Error("Enter your ListenBrainz User Token first.");
    const data = await request("/validate-token", { method: "GET", token: clean });
    if (!data || !data.valid || !data.user_name) {
      throw new Error((data && data.message) || "Invalid ListenBrainz token.");
    }
    return { username: String(data.user_name) };
  }

  function reset() {
    currentTrackKey = null;
    trackStartSec = 0;
    accumulatedSec = 0;
    lastTickMs = null;
    scrobbled = false;
    nowPlayingSent = false;
  }

  async function onPlaybackState(state) {
    const cfg = typeof getConfig === "function" ? getConfig() : null;
    if (!cfg || !cfg.enabled || !cfg.token) return;
    if (!state || state.type !== "STATE" || state.isLive || !state.title || !state.artist) return;

    const key = `${state.videoId || ""}::${state.title}::${state.artist}`;
    const tNow = now();

    if (key !== currentTrackKey) {
      currentTrackKey = key;
      trackStartSec = Math.floor(tNow / 1000);
      accumulatedSec = 0;
      lastTickMs = state.paused ? null : tNow;
      scrobbled = false;
      nowPlayingSent = false;
    } else if (state.paused) {
      if (lastTickMs !== null) {
        accumulatedSec += Math.min(120, Math.max(0, (tNow - lastTickMs) / 1000));
        lastTickMs = null;
      }
      return;
    } else {
      if (lastTickMs !== null) {
        accumulatedSec += Math.min(120, Math.max(0, (tNow - lastTickMs) / 1000));
      }
      lastTickMs = tNow;
    }

    if (state.paused) return;

    if (!nowPlayingSent) {
      nowPlayingSent = true;
      try {
        await request("/submit-listens", {
          method: "POST",
          token: cfg.token,
          body: buildListenPayload(state, "playing_now"),
        });
      } catch (_) {
        nowPlayingSent = false;
      }
    }

    if (!scrobbled && shouldSubmitListenBrainz(state, accumulatedSec)) {
      scrobbled = true;
      try {
        await request("/submit-listens", {
          method: "POST",
          token: cfg.token,
          body: buildListenPayload(state, "single", trackStartSec),
        });
      } catch (_) {
        scrobbled = false;
      }
    }
  }

  return {
    validateToken,
    onPlaybackState,
    reset,
  };
}

module.exports = { createListenBrainzClient };
