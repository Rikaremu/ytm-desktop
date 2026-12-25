"use strict";

const {
  parseLrc,
  cleanTrackTitle,
  extractYtmLyricsBrowseId,
  extractYtmLyricsFromBrowse,
} = require("../shared/lyrics-core");

const LRCLIB_BASE = "https://lrclib.net/api";
const YTM_BASE = "https://music.youtube.com/youtubei/v1";
const YTM_CLIENT_VERSION = "1.20261213.01.00";
const VIDEO_ID_RE = /^[a-zA-Z0-9_-]{11}$/;

function parseLrclibEntry(entry) {
  if (!entry || typeof entry !== "object") return null;
  if (entry.instrumental) {
    return { found: true, instrumental: true, synced: false, lines: [], plain: "", source: "LRCLIB" };
  }
  const syncedLines = parseLrc(entry.syncedLyrics);
  if (syncedLines.length > 0) {
    return {
      found: true,
      instrumental: false,
      synced: true,
      lines: syncedLines,
      plain: typeof entry.plainLyrics === "string" ? entry.plainLyrics.trim() : "",
      source: "LRCLIB",
    };
  }
  const plain = typeof entry.plainLyrics === "string" ? entry.plainLyrics.trim() : "";
  if (plain) {
    return { found: true, instrumental: false, synced: false, lines: [], plain, source: "LRCLIB" };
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
    try {
      const res = await fetchFn(url, {
        headers: { Accept: "application/json", "User-Agent": ua },
        signal: AbortSignal.timeout(6000),
      });
      if (!res) return { data: null, transientError: true };
      if (!res.ok) {
        return { data: null, transientError: res.status === 429 || res.status >= 500 };
      }
      return { data: await res.json(), transientError: false };
    } catch (_) {
      return { data: null, transientError: true };
    }
  }

  async function postYtmJson(endpoint, payload) {
    try {
      const res = await fetchFn(`${YTM_BASE}/${endpoint}?prettyPrint=false`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json",
          Origin: "https://music.youtube.com",
          Referer: "https://music.youtube.com/",
          "X-YouTube-Client-Name": "67",
          "X-YouTube-Client-Version": YTM_CLIENT_VERSION,
          "User-Agent": ua,
        },
        body: JSON.stringify({
          context: {
            client: {
              clientName: "WEB_REMIX",
              clientVersion: YTM_CLIENT_VERSION,
              hl: "en",
              gl: "US",
            },
          },
          ...payload,
        }),
        signal: AbortSignal.timeout(6000),
      });
      if (!res) return { data: null, transientError: true };
      if (!res.ok) {
        return { data: null, transientError: res.status === 429 || res.status >= 500 };
      }
      return { data: await res.json(), transientError: false };
    } catch (_) {
      return { data: null, transientError: true };
    }
  }

  async function fetchYtmBuiltInLyrics(videoId) {
    if (!VIDEO_ID_RE.test(videoId)) return { hit: null, transientError: false };
    const nextRes = await postYtmJson("next", { videoId });
    if (nextRes.transientError) return { hit: null, transientError: true };
    const browseId = extractYtmLyricsBrowseId(nextRes.data);
    if (!browseId) return { hit: null, transientError: false };
    const browseRes = await postYtmJson("browse", { browseId });
    if (browseRes.transientError) return { hit: null, transientError: true };
    return { hit: extractYtmLyricsFromBrowse(browseRes.data), transientError: false };
  }

  async function getLyrics({ videoId, title, artist, duration } = {}) {
    const cleanVideoId = typeof videoId === "string" && VIDEO_ID_RE.test(videoId.trim()) ? videoId.trim() : "";
    const rawTitle = typeof title === "string" ? title.trim() : "";
    const rawArtist = typeof artist === "string" ? artist.trim() : "";
    if (!rawTitle && !cleanVideoId) {
      return { found: false, synced: false, instrumental: false, lines: [], plain: "" };
    }

    const dur = Number.isFinite(duration) && duration > 0 ? Math.round(duration) : 0;
    const key = `${cleanVideoId}::${rawTitle.toLowerCase()}::${rawArtist.toLowerCase()}::${dur}`;
    if (cache.has(key)) {
      const val = cache.get(key);
      cache.delete(key);
      cache.set(key, val);
      return val;
    }

    const notFound = { found: false, synced: false, instrumental: false, lines: [], plain: "" };
    let hadTransientError = false;
    try {
      if (rawTitle) {
        // 1. Exact lookup via LRCLIB /api/get
        const getParams = new URLSearchParams({ track_name: rawTitle });
        if (rawArtist) getParams.set("artist_name", rawArtist);
        if (dur > 0) getParams.set("duration", String(dur));
        const exactRes = await fetchJson(`${LRCLIB_BASE}/get?${getParams.toString()}`);
        if (exactRes.transientError) hadTransientError = true;
        const exact = parseLrclibEntry(exactRes.data);
        if (exact) {
          cacheSet(key, exact);
          return exact;
        }

        // 2. Fallback search via LRCLIB /api/search with cleaned title
        const cleaned = cleanTrackTitle(rawTitle) || rawTitle;
        const searchParams = new URLSearchParams({ track_name: cleaned });
        if (rawArtist) searchParams.set("artist_name", rawArtist);
        const searchRes = await fetchJson(`${LRCLIB_BASE}/search?${searchParams.toString()}`);
        if (searchRes.transientError) hadTransientError = true;
        const rows = searchRes.data;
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
      }

      // 3. Built-in YouTube Music Lyrics tab fallback (great for indie / Vocaloid / remixes missing on LRCLIB)
      if (cleanVideoId) {
        const ytmRes = await fetchYtmBuiltInLyrics(cleanVideoId);
        if (ytmRes.transientError) hadTransientError = true;
        if (ytmRes.hit) {
          cacheSet(key, ytmRes.hit);
          return ytmRes.hit;
        }
      }

      if (!hadTransientError) {
        cacheSet(key, notFound);
      }
      return notFound;
    } catch (_) {
      return notFound;
    }
  }

  return { getLyrics };
}

module.exports = { createLyricsClient };
