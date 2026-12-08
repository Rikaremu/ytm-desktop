"use strict";

const { formatCompactCount } = require("../shared/ryd-core");

const VIDEO_ID_RE = /^[a-zA-Z0-9_-]{11}$/;
const RYD_API_BASE = "https://returnyoutubedislikeapi.com/votes";

function createRydClient({ fetchFn = globalThis.fetch, maxCache = 200 } = {}) {
  const cache = new Map();

  function cacheSet(key, value) {
    if (cache.has(key)) cache.delete(key);
    cache.set(key, value);
    if (cache.size > maxCache) {
      const oldest = cache.keys().next().value;
      cache.delete(oldest);
    }
  }

  async function getVotes(videoId) {
    if (!VIDEO_ID_RE.test(String(videoId || ""))) return null;

    if (cache.has(videoId)) {
      const cached = cache.get(videoId);
      cache.delete(videoId);
      cache.set(videoId, cached);
      return cached;
    }

    const url = `${RYD_API_BASE}?videoId=${encodeURIComponent(videoId)}`;
    try {
      const res = await fetchFn(url, {
        headers: { Accept: "application/json" },
        signal: AbortSignal.timeout(5000),
      });
      if (!res || !res.ok) return null;
      const data = await res.json();
      if (!data || typeof data !== "object") return null;

      const likes = Number(data.likes);
      const dislikes = Number(data.dislikes);
      if (!Number.isFinite(dislikes) || dislikes < 0) return null;

      const parsed = {
        videoId,
        likes: Number.isFinite(likes) && likes >= 0 ? Math.floor(likes) : 0,
        dislikes: Math.floor(dislikes),
        rating: Number.isFinite(Number(data.rating)) ? Number(data.rating) : 0,
        viewCount:
          Number.isFinite(Number(data.viewCount)) && Number(data.viewCount) >= 0
            ? Math.floor(Number(data.viewCount))
            : 0,
      };
      cacheSet(videoId, parsed);
      return parsed;
    } catch (_) {
      return null;
    }
  }

  return { getVotes };
}

module.exports = {
  formatCompactCount,
  createRydClient,
};
