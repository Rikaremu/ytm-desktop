"use strict";

const { parseLrc, cleanTrackTitle } = require("../shared/lyrics-core");

const LRCLIB_BASE = "https://lrclib.net/api";

function parseLrclibEntry(entry) {
  if (!entry || typeof entry !== "object") return null;
  if (entry.instrumental) {
    return { found: true, instrumental: true, synced: false, lines: [], plain: "" };
  }
  const syncedLines = parseLrc(entry.syncedLyrics);
  if (syncedLines.length > 0) {
    return {
      found: true,
      instrumental: false,
      synced: true,
      lines: syncedLines,
      plain: typeof entry.plainLyrics === "string" ? entry.plainLyrics.trim() : "",
    };
  }
  const plain = typeof entry.plainLyrics === "string" ? entry.plainLyrics.trim() : "";
  if (plain) {
    return { found: true, instrumental: false, synced: false, lines: [], plain };
  }
  return null;
}

function createLyricsClient({
  fetchFn = globalThis.fetch,
  appVersion = "1.1.0",
  maxCache = 100,
} = {}) {
  const cache = new Map();
  const ua = `YTM-Desktop-by-Rika/${appVersion} (https://github.com/Rikaremu/ytm-desktop)`;

  function cacheSet(key, val) {
    if (cache.has(key)) cache.delete(key);
    cache.set(key, val);
    if (cache.size > maxCache) {
      cache.delete(cache.keys().next().value);
    }
  }

  async function fetchJson(url) {
    const res = await fetchFn(url, {
      headers: { Accept: "application/json", "User-Agent": ua },
      signal: AbortSignal.timeout(6000),
    });
    if (!res || !res.ok) return null;
    return res.json();
  }

  async function getLyrics({ title, artist, duration } = {}) {
    const rawTitle = typeof title === "string" ? title.trim() : "";
    const rawArtist = typeof artist === "string" ? artist.trim() : "";
    if (!rawTitle) return { found: false, synced: false, instrumental: false, lines: [], plain: "" };

    const dur = Number.isFinite(duration) && duration > 0 ? Math.round(duration) : 0;
    const key = `${rawTitle.toLowerCase()}::${rawArtist.toLowerCase()}::${dur}`;
    if (cache.has(key)) {
      const val = cache.get(key);
      cache.delete(key);
      cache.set(key, val);
      return val;
    }

    const notFound = { found: false, synced: false, instrumental: false, lines: [], plain: "" };
    try {
      // 1. Exact lookup via /api/get
      const getParams = new URLSearchParams({ track_name: rawTitle });
      if (rawArtist) getParams.set("artist_name", rawArtist);
      if (dur > 0) getParams.set("duration", String(dur));
      const exact = parseLrclibEntry(await fetchJson(`${LRCLIB_BASE}/get?${getParams.toString()}`));
      if (exact) {
        cacheSet(key, exact);
        return exact;
      }

      // 2. Fallback search with cleaned title
      const cleaned = cleanTrackTitle(rawTitle) || rawTitle;
      const searchParams = new URLSearchParams({ track_name: cleaned });
      if (rawArtist) searchParams.set("artist_name", rawArtist);
      const rows = await fetchJson(`${LRCLIB_BASE}/search?${searchParams.toString()}`);
      if (Array.isArray(rows) && rows.length > 0) {
        // Prefer synced entries closest in duration
        const ranked = rows
          .map((row) => ({
            parsed: parseLrclibEntry(row),
            diff: dur > 0 && Number.isFinite(row && row.duration) ? Math.abs(row.duration - dur) : 999,
          }))
          .filter((r) => r.parsed)
          .sort((a, b) => {
            if (a.parsed.synced !== b.parsed.synced) return a.parsed.synced ? -1 : 1;
            return a.diff - b.diff;
          });
        if (ranked.length > 0) {
          cacheSet(key, ranked[0].parsed);
          return ranked[0].parsed;
        }
      }
      cacheSet(key, notFound);
      return notFound;
    } catch (_) {
      return notFound;
    }
  }

  return { getLyrics };
}

module.exports = { createLyricsClient };
