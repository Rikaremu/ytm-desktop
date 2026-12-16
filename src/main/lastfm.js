"use strict";

const {
  LASTFM_API_URL,
  LASTFM_AUTH_URL,
  buildApiSig,
  shouldScrobble,
} = require("../shared/lastfm-core");

function createLastFmClient({
  getConfig,
  fetchFn = globalThis.fetch,
  now = Date.now,
} = {}) {
  let pendingToken = null;
  let activeTrack = null;

  async function callApi(method, extraParams, { apiKey, apiSecret, post = false }) {
    const params = { method, api_key: apiKey, ...extraParams };
    const api_sig = buildApiSig(params, apiSecret);
    const bodyParams = new URLSearchParams({ ...params, api_sig, format: "json" });
    const opts = post
      ? {
          method: "POST",
          headers: { "Content-Type": "application/x-www-form-urlencoded" },
          body: bodyParams.toString(),
          signal: AbortSignal.timeout(8000),
        }
      : {
          method: "GET",
          signal: AbortSignal.timeout(8000),
        };
    const url = post ? LASTFM_API_URL : `${LASTFM_API_URL}?${bodyParams.toString()}`;
    const res = await fetchFn(url, opts);
    if (!res || !res.ok) {
      throw new Error(`Last.fm HTTP ${res ? res.status : "network"}`);
    }
    const data = await res.json();
    if (data && data.error) {
      throw new Error(data.message || `Last.fm error ${data.error}`);
    }
    return data;
  }

  async function beginAuth(apiKey, apiSecret) {
    const key = String(apiKey || "").trim();
    const secret = String(apiSecret || "").trim();
    if (!key || !secret) {
      throw new Error("Enter both Last.fm API Key and Shared Secret first");
    }
    const data = await callApi("auth.getToken", {}, { apiKey: key, apiSecret: secret, post: false });
    const token = data && typeof data.token === "string" ? data.token.trim() : "";
    if (!token) throw new Error("Last.fm did not return an auth token");
    pendingToken = token;
    return {
      token,
      authUrl: `${LASTFM_AUTH_URL}?api_key=${encodeURIComponent(key)}&token=${encodeURIComponent(token)}`,
    };
  }

  async function completeAuth(apiKey, apiSecret) {
    const key = String(apiKey || "").trim();
    const secret = String(apiSecret || "").trim();
    if (!pendingToken) {
      throw new Error("Click 'Connect Last.fm' first and approve in your browser");
    }
    const data = await callApi(
      "auth.getSession",
      { token: pendingToken },
      { apiKey: key, apiSecret: secret, post: false }
    );
    const sess = data && data.session;
    if (!sess || !sess.key) {
      throw new Error("Authorization not completed yet — click Allow on Last.fm first");
    }
    pendingToken = null;
    return {
      sessionKey: String(sess.key),
      username: String(sess.name || ""),
    };
  }

  async function onPlaybackState(state) {
    const cfg = typeof getConfig === "function" ? getConfig() : null;
    if (!cfg || !cfg.enabled || !cfg.apiKey || !cfg.apiSecret || !cfg.sessionKey) return;
    if (!state || state.type !== "STATE" || state.isLive) return;
    const title = String(state.title || "").trim();
    const artist = String(state.artist || "").trim();
    if (!title || !artist) return;

    const nowMs = now();
    const key = `${state.videoId || ""}::${title}::${artist}`;

    if (!activeTrack || activeTrack.key !== key) {
      activeTrack = {
        key,
        title,
        artist,
        duration: Number(state.duration) || 0,
        startedAtSec: Math.floor(nowMs / 1000),
        playedMs: 0,
        lastTickMs: state.paused ? null : nowMs,
        scrobbled: false,
      };
      if (!state.paused) {
        try {
          const p = { artist, track: title, sk: cfg.sessionKey };
          if (activeTrack.duration > 0) p.duration = String(Math.floor(activeTrack.duration));
          await callApi("track.updateNowPlaying", p, {
            apiKey: cfg.apiKey,
            apiSecret: cfg.apiSecret,
            post: true,
          });
        } catch (_) {}
      }
      return;
    }

    if (Number(state.duration) > 0 && activeTrack.duration <= 0) {
      activeTrack.duration = Number(state.duration);
    }

    if (state.paused) {
      if (activeTrack.lastTickMs !== null) {
        activeTrack.playedMs += Math.max(0, Math.min(120_000, nowMs - activeTrack.lastTickMs));
        activeTrack.lastTickMs = null;
      }
      return;
    }

    if (activeTrack.lastTickMs !== null) {
      activeTrack.playedMs += Math.max(0, Math.min(120_000, nowMs - activeTrack.lastTickMs));
    }
    activeTrack.lastTickMs = nowMs;

    if (
      !activeTrack.scrobbled &&
      shouldScrobble({
        duration: activeTrack.duration,
        playedSec: activeTrack.playedMs / 1000,
        isLive: Boolean(state.isLive),
      })
    ) {
      activeTrack.scrobbled = true;
      try {
        const p = {
          artist: activeTrack.artist,
          track: activeTrack.title,
          timestamp: String(activeTrack.startedAtSec),
          sk: cfg.sessionKey,
        };
        if (activeTrack.duration > 0) p.duration = String(Math.floor(activeTrack.duration));
        await callApi("track.scrobble", p, {
          apiKey: cfg.apiKey,
          apiSecret: cfg.apiSecret,
          post: true,
        });
      } catch (_) {
        activeTrack.scrobbled = false;
      }
    }
  }

  function reset() {
    activeTrack = null;
  }

  return {
    beginAuth,
    completeAuth,
    onPlaybackState,
    reset,
    hasPendingToken: () => Boolean(pendingToken),
  };
}

module.exports = { createLastFmClient };
