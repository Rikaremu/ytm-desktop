"use strict";

const crypto = require("node:crypto");

const VIDEO_ID_RE = /^[a-zA-Z0-9_-]{11}$/;
const SB_API_BASE = "https://sponsor.ajay.app/api/skipSegments";

function hashVideoIdPrefix(videoId) {
  return crypto.createHash("sha256").update(String(videoId)).digest("hex").slice(0, 4);
}

function createSponsorBlockClient({ fetchFn = globalThis.fetch, maxCache = 200 } = {}) {
  const cache = new Map();

  function cacheSet(key, value) {
    if (cache.has(key)) cache.delete(key);
    cache.set(key, value);
    if (cache.size > maxCache) {
      const oldest = cache.keys().next().value;
      cache.delete(oldest);
    }
  }

  async function getSegments(videoId, categories) {
    if (!VIDEO_ID_RE.test(String(videoId || ""))) return [];
    const cats = Array.isArray(categories) ? categories.filter((c) => typeof c === "string" && c) : [];
    if (cats.length === 0) return [];

    const sortedCats = [...new Set(cats)].sort();
    const cacheKey = `${videoId}:${sortedCats.join(",")}`;
    if (cache.has(cacheKey)) {
      const val = cache.get(cacheKey);
      cache.delete(cacheKey);
      cache.set(cacheKey, val);
      return val;
    }

    const prefix = hashVideoIdPrefix(videoId);
    const params = new URLSearchParams();
    params.set("categories", JSON.stringify(sortedCats));
    const url = `${SB_API_BASE}/${prefix}?${params.toString()}`;

    try {
      const res = await fetchFn(url, {
        headers: { Accept: "application/json" },
        signal: AbortSignal.timeout(5000),
      });
      if (!res || !res.ok) {
        if (res && res.status === 404) cacheSet(cacheKey, []);
        return [];
      }
      const rows = await res.json();
      if (!Array.isArray(rows)) return [];
      const match = rows.find((r) => r && r.videoID === videoId);
      const allowed = new Set(sortedCats);
      const clean = [];
      if (match && Array.isArray(match.segments)) {
        for (const seg of match.segments) {
          if (
            seg &&
            typeof seg.UUID === "string" &&
            seg.UUID.length > 0 &&
            allowed.has(seg.category) &&
            Array.isArray(seg.segment) &&
            seg.segment.length >= 2 &&
            Number.isFinite(seg.segment[0]) &&
            Number.isFinite(seg.segment[1]) &&
            seg.segment[1] > seg.segment[0]
          ) {
            clean.push({
              UUID: seg.UUID,
              category: seg.category,
              segment: [seg.segment[0], seg.segment[1]],
            });
          }
        }
      }
      cacheSet(cacheKey, clean);
      return clean;
    } catch (_) {
      return [];
    }
  }

  return { getSegments };
}

module.exports = {
  hashVideoIdPrefix,
  createSponsorBlockClient,
};
