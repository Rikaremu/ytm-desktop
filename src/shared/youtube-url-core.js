"use strict";

const { YTM_URL } = require("./constants");

const VIDEO_ID_RE = /^[a-zA-Z0-9_-]{11}$/;
const ALLOWED_YT_HOSTS = new Set([
  "youtube.com",
  "www.youtube.com",
  "m.youtube.com",
  "music.youtube.com",
  "youtu.be",
]);

function extractYoutubeVideoId(raw) {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (VIDEO_ID_RE.test(trimmed)) return trimmed;

  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch (_) {
    return null;
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return null;
  const host = parsed.hostname.toLowerCase();
  if (!ALLOWED_YT_HOSTS.has(host)) return null;

  if (host === "youtu.be") {
    const seg = parsed.pathname.replace(/^\/+/, "").split("/")[0];
    return VIDEO_ID_RE.test(seg) ? seg : null;
  }

  const v = parsed.searchParams.get("v");
  if (v && VIDEO_ID_RE.test(v)) return v;

  const m = parsed.pathname.match(/^\/(?:shorts|embed|live)\/([a-zA-Z0-9_-]{11})(?:\/|$)/);
  return m ? m[1] : null;
}

function buildYoutubeNavTarget(rawInput) {
  if (typeof rawInput !== "string") return null;
  const trimmed = rawInput.trim();
  if (!trimmed) return null;

  const videoId = extractYoutubeVideoId(trimmed);
  if (videoId) {
    return {
      mode: "ytm_video",
      videoId,
      url: `${YTM_URL}/watch?v=${videoId}`,
    };
  }

  const params = new URLSearchParams({ search_query: trimmed.slice(0, 200) });
  return {
    mode: "yt_search",
    videoId: null,
    url: `https://www.youtube.com/results?${params.toString()}`,
  };
}

module.exports = {
  extractYoutubeVideoId,
  buildYoutubeNavTarget,
};
