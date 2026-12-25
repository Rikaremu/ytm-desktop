"use strict";

const { YTM_URL } = require("../shared/constants");
const {
  parseExplicitYoutubeUrl,
  extractYoutubeVideoId,
} = require("../shared/youtube-url-core");
const {
  parseExternalMusicUrl,
  extractOgMetadataFromHtml,
} = require("../shared/external-link-core");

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

  function isAllowedProviderUrl(rawUrl, provider) {
    if (typeof rawUrl !== "string") return false;
    try {
      const u = new URL(rawUrl);
      if (u.protocol !== "https:" || u.port || u.username || u.password) return false;
      const h = u.hostname.toLowerCase();
      if (provider === "spotify") return h === "open.spotify.com" || h === "play.spotify.com";
      if (provider === "soundcloud") return h === "soundcloud.com" || h === "www.soundcloud.com" || h === "m.soundcloud.com";
      if (provider === "apple") return h === "music.apple.com";
      if (provider === "bandcamp") return h.endsWith(".bandcamp.com") && h.length > ".bandcamp.com".length;
      return false;
    } catch (_) {
      return false;
    }
  }

  async function fetchBoundedText(startUrl, provider, headers, maxBytes, timeoutMs) {
    let currentUrl = startUrl;
    for (let hop = 0; hop <= 3; hop++) {
      if (!isAllowedProviderUrl(currentUrl, provider)) return null;
      const res = await fetchFn(currentUrl, {
        headers,
        redirect: "manual",
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (!res) return null;
      if (res.status >= 300 && res.status < 400) {
        const loc = res.headers && typeof res.headers.get === "function" ? res.headers.get("location") : null;
        if (!loc || hop === 3) return null;
        currentUrl = new URL(loc, currentUrl).toString();
        continue;
      }
      if (!res.ok) return null;
      if (res.body && typeof res.body.getReader === "function") {
        const reader = res.body.getReader();
        const chunks = [];
        let total = 0;
        try {
          while (total < maxBytes) {
            const { done, value } = await reader.read();
            if (done) break;
            const buf = Buffer.from(value);
            const remain = maxBytes - total;
            chunks.push(buf.length > remain ? buf.subarray(0, remain) : buf);
            total += buf.length;
          }
        } finally {
          reader.cancel().catch(() => {});
        }
        return Buffer.concat(chunks).toString("utf8");
      }
      if (typeof res.text === "function") {
        return String(await res.text()).slice(0, maxBytes);
      }
      if (typeof res.json === "function") {
        return JSON.stringify(await res.json()).slice(0, maxBytes);
      }
      return null;
    }
    return null;
  }

  async function fetchExternalMetadata(parsed) {
    if (!parsed || typeof fetchFn !== "function") return null;
    // Try public oEmbed first for Spotify & SoundCloud (fast, reliable JSON)
    if (parsed.provider === "spotify" || parsed.provider === "soundcloud") {
      const oembedUrl =
        parsed.provider === "spotify"
          ? `https://open.spotify.com/oembed?url=${encodeURIComponent(parsed.url)}`
          : `https://soundcloud.com/oembed?format=json&url=${encodeURIComponent(parsed.url)}`;
      try {
        const rawJson = await fetchBoundedText(
          oembedUrl,
          parsed.provider,
          { Accept: "application/json" },
          65_536,
          4500
        );
        if (rawJson) {
          const json = JSON.parse(rawJson);
          if (json && typeof json.title === "string" && json.title.trim()) {
            return {
              title: json.title.trim(),
              artist: typeof json.author_name === "string" ? json.author_name.trim() : "",
              thumbnailUrl: typeof json.thumbnail_url === "string" ? json.thumbnail_url.trim() : "",
            };
          }
        }
      } catch (_) {}
    }

    // Fallback (and primary for Apple Music / Bandcamp): fetch public page HTML Open Graph tags
    // Strictly pinned to provider HTTPS hosts (rejects Bandcamp Pro custom-domain / loopback redirects)
    try {
      const html = await fetchBoundedText(
        parsed.url,
        parsed.provider,
        { Accept: "text/html,application/xhtml+xml" },
        65_536,
        5000
      );
      if (html) {
        const og = extractOgMetadataFromHtml(html, parsed.provider);
        if (og && og.title) {
          return {
            title: og.title,
            artist: og.artist || "",
            thumbnailUrl: og.image || "",
          };
        }
      }
    } catch (_) {}

    return null;
  }

  async function resolveExternalMusicLink(rawInput) {
    const parsed = parseExternalMusicUrl(rawInput);
    if (!parsed) return null;
    const meta = await fetchExternalMetadata(parsed);
    let sourceTitle = (meta && meta.title) || "";
    let sourceArtist = (meta && meta.artist) || "";

    // Strip common provider suffixes from OG titles (e.g. "Song - song and lyrics by Artist | Spotify")
    sourceTitle = sourceTitle
      .replace(/\s*\|\s*Spotify$/i, "")
      .replace(/\s*on\s+Apple\s+Music$/i, "")
      .replace(/\s*by\s+([^|]+)$/i, (m, who) => {
        if (!sourceArtist && who) sourceArtist = who.trim();
        return "";
      })
      .replace(/\s*-\s*song\s+(?:and\s+lyrics\s+)?by\s+.+$/i, "")
      .trim();

    if (!sourceTitle && parsed.slugHint) {
      sourceTitle = parsed.slugHint;
    }

    const searchQuery = [sourceTitle, sourceArtist].filter(Boolean).join(" ").trim().slice(0, 140);
    const matches = searchQuery.length >= 2 ? await searchVideos(searchQuery, 5) : [];
    const top = matches[0] || null;
    return {
      kind: "external_match",
      provider: parsed.provider,
      providerLabel: parsed.providerLabel,
      sourceUrl: parsed.url,
      sourceTitle,
      sourceArtist,
      searchQuery,
      matches,
      found: Boolean(top),
      availableOnYtm: Boolean(top),
      canPlayInYtm: Boolean(top),
      playableViaWebFallback: false,
      videoId: top ? top.videoId : null,
      title: (top && top.title) || sourceTitle || parsed.providerLabel,
      author: (top && top.author) || sourceArtist || "",
      thumbnailUrl: (top && top.thumbnailUrl) || (meta && meta.thumbnailUrl) || "",
      ytmUrl: top ? top.ytmUrl : "",
      youtubeUrl: top ? buildExternalYoutubeWatchUrl(top.videoId, null) : parsed.url,
      reason: top
        ? `Matched from ${parsed.providerLabel}`
        : `No YouTube match found for ${parsed.providerLabel} link`,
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
    const external = await resolveExternalMusicLink(rawInput);
    if (external) return external;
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

  async function recommendFromSeeds(seeds, excludeIds = [], limit = 16) {
    if (!Array.isArray(seeds) || seeds.length === 0) return [];
    const cap = Math.max(1, Math.min(30, Math.floor(Number(limit) || 16)));
    const excluded = new Set(
      (Array.isArray(excludeIds) ? excludeIds : []).filter((id) => typeof id === "string" && VIDEO_ID_RE.test(id))
    );

    // Shuffle a copy of the seed list so repeated Discover clicks yield fresh suggestions
    const pool = seeds
      .filter((s) => s && (s.artist || s.title))
      .map((s) => ({
        title: String(s.title || "").trim().slice(0, 80),
        artist: String(s.artist || "").trim().slice(0, 60),
      }));
    for (let i = pool.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      const tmp = pool[i];
      pool[i] = pool[j];
      pool[j] = tmp;
    }

    const queries = [];
    const seenArtists = new Set();
    for (const item of pool) {
      if (queries.length >= 4) break;
      const artistKey = item.artist.toLowerCase();
      if (item.artist && !seenArtists.has(artistKey)) {
        seenArtists.add(artistKey);
        queries.push(`${item.artist} songs`);
      } else if (item.title) {
        queries.push(`${item.title} ${item.artist}`.trim());
      }
    }

    const results = [];
    const picked = new Set(excluded);
    for (const q of queries) {
      if (results.length >= cap) break;
      const found = await searchVideos(q, 8);
      for (const v of found) {
        if (results.length >= cap) break;
        if (!v || !v.videoId || picked.has(v.videoId)) continue;
        picked.add(v.videoId);
        results.push(v);
      }
    }
    return results;
  }

  return {
    resolveVideo,
    resolveInput,
    resolveExternalMusicLink,
    searchVideos,
    recommendFromSeeds,
    markUnavailable,
  };
}

module.exports = {
  classifyYtmPlayerResponse,
  extractYoutubeSearchVideos,
  buildExternalYoutubeWatchUrl,
  createYtLinkResolver,
};
