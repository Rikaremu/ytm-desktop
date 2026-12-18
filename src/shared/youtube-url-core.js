"use strict";

const { YTM_URL } = require("./constants");

const VIDEO_ID_RE = /^[a-zA-Z0-9_-]{11}$/;
const PLAYLIST_ID_RE = /^[a-zA-Z0-9_-]{10,128}$/;
const INVISIBLE_RE = /[\u200B-\u200F\u202A-\u202E\u2060\uFEFF]/g;
const ALLOWED_YT_HOSTS = new Set([
  "youtube.com",
  "www.youtube.com",
  "m.youtube.com",
  "music.youtube.com",
  "youtu.be",
  "www.youtu.be",
  "m.youtu.be",
  "youtube-nocookie.com",
  "www.youtube-nocookie.com",
]);
const SHORT_YT_HOSTS = new Set(["youtu.be", "www.youtu.be", "m.youtu.be"]);

function cleanRawToken(raw) {
  if (typeof raw !== "string") return "";
  return raw
    .replace(INVISIBLE_RE, "")
    .trim()
    .replace(/^["'`<(\[]+/, "")
    .replace(/["'`>)\],.;!?]+$/, "")
    .trim();
}

function tryParseYoutubeUrl(token) {
  const cleaned = cleanRawToken(token);
  if (!cleaned) return null;

  let candidate = cleaned;
  if (!/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(candidate)) {
    const lower = candidate.toLowerCase();
    let matchedHost = false;
    for (const host of ALLOWED_YT_HOSTS) {
      if (lower.startsWith(`${host}/`) || lower.startsWith(`${host}?`)) {
        matchedHost = true;
        break;
      }
    }
    if (!matchedHost) return null;
    candidate = `https://${candidate}`;
  }

  let parsed;
  try {
    parsed = new URL(candidate);
  } catch (_) {
    return null;
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return null;
  const host = parsed.hostname.toLowerCase();
  if (!ALLOWED_YT_HOSTS.has(host)) return null;
  return parsed;
}

function parseStartSeconds(rawT) {
  if (typeof rawT !== "string" || !rawT.trim()) return null;
  const s = rawT.trim().toLowerCase();
  if (/^\d+s?$/.test(s)) {
    const n = parseInt(s, 10);
    return Number.isFinite(n) && n > 0 && n < 86400 ? n : null;
  }
  const hms = s.match(/^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s)?$/);
  if (hms && (hms[1] || hms[2] || hms[3])) {
    const total =
      (parseInt(hms[1] || "0", 10) * 3600) +
      (parseInt(hms[2] || "0", 10) * 60) +
      parseInt(hms[3] || "0", 10);
    return Number.isFinite(total) && total > 0 && total < 86400 ? total : null;
  }
  return null;
}

function extractVideoIdFromParsedUrl(parsed) {
  const host = parsed.hostname.toLowerCase();

  // Handle /attribution_link?u=%2Fwatch%3Fv%3D...
  if (parsed.pathname === "/attribution_link") {
    const nested = parsed.searchParams.get("u");
    if (nested) {
      try {
        const inner = new URL(nested, "https://www.youtube.com");
        const innerId = extractVideoIdFromParsedUrl(inner);
        if (innerId) return innerId;
      } catch (_) {}
    }
  }

  const v = parsed.searchParams.get("v");
  if (v && VIDEO_ID_RE.test(v)) return v;

  const pathMatch = parsed.pathname.match(
    /^\/(?:shorts|embed|live|v)\/([a-zA-Z0-9_-]{11})(?:\/|$)/
  );
  if (pathMatch) return pathMatch[1];

  if (SHORT_YT_HOSTS.has(host)) {
    const seg = parsed.pathname.replace(/^\/+/, "").split("/")[0];
    if (VIDEO_ID_RE.test(seg)) return seg;
  }

  return null;
}

function extractYoutubeVideoId(raw) {
  if (typeof raw !== "string") return null;
  const cleaned = cleanRawToken(raw);
  if (!cleaned) return null;
  if (VIDEO_ID_RE.test(cleaned)) return cleaned;

  const direct = tryParseYoutubeUrl(cleaned);
  if (direct) {
    return extractVideoIdFromParsedUrl(direct);
  }

  // Also extract a YouTube URL pasted alongside title/share text (e.g. from mobile Share or Discord)
  const tokens = raw.replace(INVISIBLE_RE, "").split(/\s+/);
  for (const tok of tokens) {
    const parsed = tryParseYoutubeUrl(tok);
    if (!parsed) continue;
    const id = extractVideoIdFromParsedUrl(parsed);
    if (id) return id;
  }

  return null;
}

function parseExplicitYoutubeUrl(raw) {
  if (typeof raw !== "string") return null;
  const candidates = [raw, ...raw.replace(INVISIBLE_RE, "").split(/\s+/)];
  for (const cand of candidates) {
    const parsed = tryParseYoutubeUrl(cand);
    if (!parsed) continue;
    const videoId = extractVideoIdFromParsedUrl(parsed);
    if (videoId) {
      const startSec = parseStartSeconds(
        parsed.searchParams.get("t") || parsed.searchParams.get("start")
      );
      const url = startSec
        ? `${YTM_URL}/watch?v=${videoId}&t=${startSec}`
        : `${YTM_URL}/watch?v=${videoId}`;
      return startSec
        ? { mode: "ytm_video", videoId, startSec, url }
        : { mode: "ytm_video", videoId, url };
    }
    if (parsed.pathname === "/playlist") {
      const listId = parsed.searchParams.get("list");
      if (listId && PLAYLIST_ID_RE.test(listId)) {
        return {
          mode: "ytm_playlist",
          videoId: null,
          listId,
          url: `${YTM_URL}/playlist?list=${encodeURIComponent(listId)}`,
        };
      }
    }
  }
  return null;
}

function buildYoutubeNavTarget(rawInput) {
  if (typeof rawInput !== "string") return null;
  const trimmed = rawInput.replace(INVISIBLE_RE, "").trim();
  if (!trimmed) return null;

  const explicit = parseExplicitYoutubeUrl(trimmed);
  if (explicit) return explicit;

  const cleaned = cleanRawToken(trimmed);
  if (VIDEO_ID_RE.test(cleaned)) {
    return {
      mode: "ytm_video",
      videoId: cleaned,
      url: `${YTM_URL}/watch?v=${cleaned}`,
    };
  }

  const params = new URLSearchParams({ q: trimmed.slice(0, 200) });
  return {
    mode: "ytm_search",
    videoId: null,
    url: `${YTM_URL}/search?${params.toString()}`,
  };
}

module.exports = {
  extractYoutubeVideoId,
  parseExplicitYoutubeUrl,
  buildYoutubeNavTarget,
};
