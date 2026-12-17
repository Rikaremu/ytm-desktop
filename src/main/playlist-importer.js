"use strict";

const { parseTrackList, buildWatchVideosUrl } = require("../shared/playlist-importer-core");

const YTM_SEARCH_URL = "https://music.youtube.com/youtubei/v1/search?prettyPrint=false";
const VIDEO_ID_RE = /^[a-zA-Z0-9_-]{11}$/;

function extractFirstVideoIdFromSearch(node, depth = 0) {
  if (!node || typeof node !== "object" || depth > 22) return null;
  if (typeof node.videoId === "string" && VIDEO_ID_RE.test(node.videoId)) {
    return node.videoId;
  }
  if (Array.isArray(node)) {
    for (let i = 0; i < node.length; i++) {
      const hit = extractFirstVideoIdFromSearch(node[i], depth + 1);
      if (hit) return hit;
    }
    return null;
  }
  const keys = Object.keys(node);
  for (let i = 0; i < keys.length; i++) {
    const hit = extractFirstVideoIdFromSearch(node[keys[i]], depth + 1);
    if (hit) return hit;
  }
  return null;
}

function createPlaylistImporter({ fetchFn = globalThis.fetch, onProgress } = {}) {
  let controller = null;

  function emit(state) {
    if (typeof onProgress === "function") onProgress(state);
  }

  function cancel() {
    if (controller) {
      try {
        controller.abort();
      } catch (_) {}
      controller = null;
    }
  }

  async function searchOne(query, signal) {
    try {
      const res = await fetchFn(YTM_SEARCH_URL, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "User-Agent":
            "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.0.0 Safari/537.36",
        },
        body: JSON.stringify({
          query,
          params: "EgWKAQIIAWoMEAMQBBAJEAoQBRAV",
          context: {
            client: {
              clientName: "WEB_REMIX",
              clientVersion: "1.20261201.01.00",
            },
          },
        }),
        signal,
      });
      if (!res.ok) return null;
      const data = await res.json();
      return extractFirstVideoIdFromSearch(data);
    } catch (_) {
      return null;
    }
  }

  async function resolveTracks(tracks) {
    cancel();
    const list = Array.isArray(tracks) ? tracks.slice(0, 50) : [];
    if (list.length === 0) {
      const empty = { running: false, done: 0, total: 0, matched: 0, results: [], queueUrl: null };
      emit(empty);
      return empty;
    }

    const ctrl = new AbortController();
    controller = ctrl;
    const results = [];
    let matched = 0;

    emit({ running: true, done: 0, total: list.length, matched: 0, results: [], queueUrl: null });

    for (let i = 0; i < list.length; i++) {
      if (ctrl.signal.aborted) break;
      const item = list[i];
      const videoId = await searchOne(item.query || item.title, ctrl.signal);
      if (ctrl.signal.aborted) break;
      if (videoId) matched++;
      results.push({
        title: item.title,
        artist: item.artist || "",
        videoId,
      });
      emit({
        running: true,
        done: i + 1,
        total: list.length,
        matched,
        results: [...results],
        queueUrl: buildWatchVideosUrl(results.map((r) => r.videoId).filter(Boolean)),
      });
    }

    if (controller === ctrl) controller = null;
    const finalState = {
      running: false,
      cancelled: ctrl.signal.aborted,
      done: results.length,
      total: list.length,
      matched,
      results,
      queueUrl: buildWatchVideosUrl(results.map((r) => r.videoId).filter(Boolean)),
    };
    emit(finalState);
    return finalState;
  }

  return {
    parse: parseTrackList,
    resolveTracks,
    cancel,
  };
}

module.exports = {
  extractFirstVideoIdFromSearch,
  createPlaylistImporter,
};
