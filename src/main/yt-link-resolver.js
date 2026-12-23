"use strict";

const { YTM_URL } = require("../shared/constants");
const {
  parseExplicitYoutubeUrl,
  extractYoutubeVideoId,
} = require("../shared/youtube-url-core");

const VIDEO_ID_RE = /^[a-zA-Z0-9_-]{11}$/;
const SAFE_THUMB_HOSTS = ["ytimg.com", "googleusercontent.com", "ggpht.com"];
const YTM_PLAYER_ENDPOINT = "https://music.youtube.com/youtubei/v1/player?prettyPrint=false";
const YT_SEARCH_ENDPOINT = "https://www.youtube.com/youtubei/v1/search?prettyPrint=false";
const YTM_CLIENT_VERSION = "1.20261213.16.00";
const YT_WEB_CLIENT_VERSION = "2.20261213.00.00";
const UNAVAILABLE_REASON_RE =
  /video\s+(?:is\s+)?unavailable|song\s+(?:is\s+)?unavailable|not available on youtube music|this video is private/i;

function isSafeThumbUrl(raw) {
  if (!raw || typeof raw !== "string" || raw.length > 512) return false;
  try {
    const u = new URL(raw);
    if (u.protocol !== "https:") return false;
    const h = u.hostname.toLowerCase();
    return SAFE_THUMB_HOSTS.some((d) => h === d || h.endsWith("." + d));
  } catch (_) {
    return false;
  }
}

function pickBestThumbnail(thumbnails, videoId) {
  if (Array.isArray(thumbnails) && thumbnails.length > 0) {
    const valid = thumbnails
      .filter((t) => t && isSafeThumbUrl(t.url))
      .sort((a, b) => (Number(b.width) || 0) - (Number(a.width) || 0));
    if (valid[0]) return valid[0].url;
  }
  return `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`;
}

// Pure classifier for YouTube Music WEB_REMIX /youtubei/v1/player responses.
function classifyYtmPlayerResponse(data, videoId) {
  const playability = (data && data.playabilityStatus) || {};
  const details = (data && data.videoDetails) || {};
  const micro = (data && data.microformat && data.microformat.microformatDataRenderer) || {};

  const status = typeof playability.status === "string" ? playability.status : "";
  const rawReason = typeof playability.reason === "string" ? playability.reason.trim() : "";
  const title = typeof details.title === "string" ? details.title.trim() : "";
  const author = typeof details.author === "string" ? details.author.trim() : "";
  const category = typeof micro.category === "string" ? micro.category.trim() : "";
  const thumbnailUrl = pickBestThumbnail(
    details.thumbnail && details.thumbnail.thumbnails,
    videoId
  );

  if (status === "ERROR" && !title) {
    return {
      found: false,
      availableOnYtm: false,
      canPlayInYtm: false,
      playableViaWebFallback: false,
      videoId,
      title: "",
      author: "",
      category: "",
      thumbnailUrl,
      reason: rawReason || "Video unavailable or private",
    };
  }

  if (UNAVAILABLE_REASON_RE.test(rawReason)) {
    const hasVideo = Boolean(title);
    const label = hasVideo
      ? (category ? `YouTube Video (${category})` : "YouTube Video")
      : (rawReason || "Video unavailable or private");
    return {
      found: hasVideo,
      availableOnYtm: false,
      canPlayInYtm: hasVideo,
      playableViaWebFallback: hasVideo,
      videoId,
      title,
      author,
      category,
      thumbnailUrl,
      reason: label,
    };
  }

  return {
    found: true,
    availableOnYtm: true,
    canPlayInYtm: true,
    playableViaWebFallback: false,
    videoId,
    title,
    author,
    category,
    thumbnailUrl,
    reason: "",
  };
}

function buildYtmWatchUrl(videoId, startSec = null) {
  const sec =
    Number.isFinite(startSec) && startSec > 0 && startSec < 86400 ? Math.floor(startSec) : null;
  return sec ? `${YTM_URL}/watch?v=${videoId}&t=${sec}` : `${YTM_URL}/watch?v=${videoId}`;
}

function buildExternalYoutubeWatchUrl(videoId, startSec = null) {
  if (!videoId || !VIDEO_ID_RE.test(videoId)) return null;
  const sec =
    Number.isFinite(startSec) && startSec > 0 && startSec < 86400 ? Math.floor(startSec) : null;
  return sec
    ? `https://www.youtube.com/watch?v=${videoId}&t=${sec}`
    : `https://www.youtube.com/watch?v=${videoId}`;
}

function readYoutubeText(field) {
  if (!field || typeof field !== "object") return "";
  if (typeof field.simpleText === "string") return field.simpleText.trim();
  if (Array.isArray(field.runs)) {
    return field.runs
      .map((r) => (r && typeof r.text === "string" ? r.text : ""))
      .join("")
      .trim();
  }
  return "";
}

function extractYoutubeSearchVideos(data, limit = 5) {
  const cap = Math.max(1, Math.min(25, Math.floor(Number(limit) || 5)));
  const out = [];
  const seen = new Set();

  function walk(node, depth = 0) {
    if (!node || typeof node !== "object" || depth > 16 || out.length >= cap) return;
    if (node.videoRenderer && typeof node.videoRenderer === "object") {
      const vr = node.videoRenderer;
      const vid = typeof vr.videoId === "string" ? vr.videoId : "";
      if (VIDEO_ID_RE.test(vid) && !seen.has(vid)) {
        const title = readYoutubeText(vr.title);
        if (title) {
          seen.add(vid);
          const author = readYoutubeText(vr.ownerText) || readYoutubeText(vr.longBylineText);
          const duration = readYoutubeText(vr.lengthText);
          const thumbnailUrl = pickBestThumbnail(
            vr.thumbnail && vr.thumbnail.thumbnails,
            vid
          );
          out.push({
            videoId: vid,
            title: title.slice(0, 140),
            author: author.slice(0, 80),
            duration: duration.slice(0, 20),
            thumbnailUrl,
            ytmUrl: buildYtmWatchUrl(vid, null),
          });
        }
      }
      return;
    }
    if (Array.isArray(node)) {
      for (let i = 0; i < node.length && out.length < cap; i++) walk(node[i], depth + 1);
      return;
    }
    const keys = Object.keys(node);
    for (let i = 0; i < keys.length && out.length < cap; i++) walk(node[keys[i]], depth + 1);
  }

  walk(data, 0);
  return out;
}

function createYtLinkResolver({ fetchFn = globalThis.fetch, ttlMs = 10 * 60 * 1000, maxCache = 100 } = {}) {
  const cache = new Map();
  const searchCache = new Map();

  function getCached(videoId) {
    const hit = cache.get(videoId);
    if (!hit) return null;
    if (Date.now() - hit.at > ttlMs) {
      cache.delete(videoId);
      return null;
    }
    return hit.value;
  }

  function setCached(videoId, value) {
    if (cache.size >= maxCache) {
      const oldestKey = cache.keys().next().value;
      if (oldestKey !== undefined) cache.delete(oldestKey);
    }
    cache.set(videoId, { at: Date.now(), value });
  }

  async function fetchOembed(videoId) {
    if (typeof fetchFn !== "function") return null;
    try {
      const res = await fetchFn(
        `https://www.youtube.com/oembed?url=https://www.youtube.com/watch?v=${videoId}&format=json`,
        { signal: AbortSignal.timeout(3500) }
      );
      if (!res || !res.ok) return null;
      const json = await res.json();
      if (!json || typeof json !== "object") return null;
      return {
        title: typeof json.title === "string" ? json.title.trim() : "",
        author: typeof json.author_name === "string" ? json.author_name.trim() : "",
        thumbnailUrl: isSafeThumbUrl(json.thumbnail_url)
          ? json.thumbnail_url
          : `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`,
      };
    } catch (_) {
      return null;
    }
  }

  async function resolveVideo(videoId, startSec = null) {
    if (!videoId || !VIDEO_ID_RE.test(videoId)) return null;
    const cached = getCached(videoId);
    if (cached) {
      return {
        ...cached,
        startSec: startSec || null,
        ytmUrl: buildYtmWatchUrl(videoId, startSec),
        youtubeUrl: buildExternalYoutubeWatchUrl(videoId, startSec),
      };
    }

    let base = null;
    if (typeof fetchFn === "function") {
      try {
        const res = await fetchFn(YTM_PLAYER_ENDPOINT, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Origin: YTM_URL,
          },
          body: JSON.stringify({
            context: {
              client: {
                clientName: "WEB_REMIX",
                clientVersion: YTM_CLIENT_VERSION,
              },
            },
            videoId,
          }),
          signal: AbortSignal.timeout(5000),
        });
        if (res && res.ok) {
          const data = await res.json();
          base = classifyYtmPlayerResponse(data, videoId);
        }
      } catch (_) {}
    }

    if (!base) {
      // Network error / offline fallback: try oEmbed, default optimistic so YTM can still attempt load
      const oe = await fetchOembed(videoId);
      base = {
        found: true,
        availableOnYtm: true,
        canPlayInYtm: true,
        playableViaWebFallback: false,
        videoId,
        title: (oe && oe.title) || "",
        author: (oe && oe.author) || "",
        category: "",
        thumbnailUrl: (oe && oe.thumbnailUrl) || `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`,
        reason: "",
      };
    } else if (!base.title && base.found) {
      const oe = await fetchOembed(videoId);
      if (oe) {
        base = {
          ...base,
          title: oe.title || base.title,
          author: oe.author || base.author,
          thumbnailUrl: oe.thumbnailUrl || base.thumbnailUrl,
        };
      }
    }

    const record = { kind: "video", ...base };
    setCached(videoId, record);
    return {
      ...record,
      startSec: startSec || null,
      ytmUrl: buildYtmWatchUrl(videoId, startSec),
      youtubeUrl: buildExternalYoutubeWatchUrl(videoId, startSec),
    };
  }

  async function resolveInput(rawInput, { allowBareId = false } = {}) {
    if (typeof rawInput !== "string" || !rawInput.trim()) return null;
    const explicit = parseExplicitYoutubeUrl(rawInput);
    if (explicit) {
      if (explicit.mode === "ytm_playlist") {
        return {
          kind: "playlist",
          listId: explicit.listId,
          ytmUrl: explicit.url,
          youtubeUrl: `https://www.youtube.com/playlist?list=${encodeURIComponent(explicit.listId)}`,
          found: true,
          availableOnYtm: true,
          canPlayInYtm: true,
          playableViaWebFallback: false,
          title: "YouTube Playlist",
          author: "",
          thumbnailUrl: "",
          reason: "",
        };
      }
      if (explicit.mode === "ytm_video" && explicit.videoId) {
        return resolveVideo(explicit.videoId, explicit.startSec || null);
      }
    }
    if (allowBareId) {
      const bareId = extractYoutubeVideoId(rawInput);
      if (bareId) {
        return resolveVideo(bareId, null);
      }
    }
    return null;
  }

  function markUnavailable(videoId) {
    if (!videoId || !VIDEO_ID_RE.test(videoId)) return;
    const prev = getCached(videoId);
    if (prev) {
      setCached(videoId, {
        ...prev,
        availableOnYtm: false,
        canPlayInYtm: false,
        playableViaWebFallback: false,
        reason: "Not playable in YouTube Music",
      });
    }
  }

  async function searchVideos(rawQuery, limit = 5) {
    const query = typeof rawQuery === "string" ? rawQuery.trim().slice(0, 160) : "";
    if (query.length < 2 || typeof fetchFn !== "function") return [];
    const cap = Math.max(1, Math.min(20, Math.floor(Number(limit) || 5)));
    const cacheKey = `${query.toLowerCase()}::${cap}`;
    const hit = searchCache.get(cacheKey);
    if (hit && Date.now() - hit.at <= 5 * 60 * 1000) {
      return hit.value;
    }
    try {
      const res = await fetchFn(YT_SEARCH_ENDPOINT, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          query,
          params: "EgIQAQ%3D%3D", // Videos only
          context: {
            client: {
              clientName: "WEB",
              clientVersion: YT_WEB_CLIENT_VERSION,
              hl: "en",
              gl: "US",
            },
          },
        }),
        signal: AbortSignal.timeout(5000),
      });
      if (!res || !res.ok) return [];
      const data = await res.json();
      const videos = extractYoutubeSearchVideos(data, cap);
      if (searchCache.size >= 50) {
        const oldest = searchCache.keys().next().value;
        if (oldest !== undefined) searchCache.delete(oldest);
      }
      searchCache.set(cacheKey, { at: Date.now(), value: videos });
      return videos;
    } catch (_) {
      return [];
    }
  }

  return {
    resolveVideo,
    resolveInput,
    searchVideos,
    markUnavailable,
  };
}

module.exports = {
  classifyYtmPlayerResponse,
  extractYoutubeSearchVideos,
  buildExternalYoutubeWatchUrl,
  createYtLinkResolver,
};
