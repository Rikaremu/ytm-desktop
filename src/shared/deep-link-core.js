"use strict";

const { YTM_URL } = require("./constants");
const { buildYoutubeNavTarget, extractYoutubeVideoId } = require("./youtube-url-core");

const PLAYLIST_ID_RE = /^[a-zA-Z0-9_-]{10,128}$/;

function extractDeepLinkFromArgv(argv) {
  if (!Array.isArray(argv)) return null;
  for (const arg of argv) {
    if (typeof arg === "string" && /^ytmd:\/\//i.test(arg.trim())) {
      return arg.trim();
    }
  }
  return null;
}

function parseDeepLinkUrl(rawUrl) {
  if (typeof rawUrl !== "string") return null;
  const trimmed = rawUrl.trim();
  if (!/^ytmd:\/\//i.test(trimmed)) return null;

  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch (_) {
    return null;
  }
  if (parsed.protocol.toLowerCase() !== "ytmd:") return null;

  const action = parsed.hostname.toLowerCase();
  const pathSeg = parsed.pathname.replace(/^\/+/, "").split("/")[0] || "";

  if (action === "watch" || action === "play") {
    const vid = extractYoutubeVideoId(parsed.searchParams.get("v") || pathSeg);
    if (!vid) return null;
    return { mode: "ytm_video", videoId: vid, url: `${YTM_URL}/watch?v=${vid}` };
  }

  if (action === "playlist") {
    const listId = (parsed.searchParams.get("list") || pathSeg || "").trim();
    if (!PLAYLIST_ID_RE.test(listId)) return null;
    return {
      mode: "ytm_playlist",
      videoId: null,
      listId,
      url: `${YTM_URL}/playlist?list=${encodeURIComponent(listId)}`,
    };
  }

  if (action === "search") {
    let decodedSeg = "";
    if (pathSeg) {
      try {
        decodedSeg = decodeURIComponent(pathSeg);
      } catch (_) {
        return null;
      }
    }
    const q = (parsed.searchParams.get("q") || decodedSeg || "").trim();
    if (!q) return null;
    return {
      mode: "ytm_search",
      videoId: null,
      url: `${YTM_URL}/search?q=${encodeURIComponent(q.slice(0, 200))}`,
    };
  }

  if (action === "open") {
    const targetUrl = (parsed.searchParams.get("url") || "").trim();
    return targetUrl ? buildYoutubeNavTarget(targetUrl) : null;
  }

  if (action === "home" || action === "") {
    return { mode: "home", videoId: null, url: YTM_URL };
  }

  return null;
}

module.exports = {
  extractDeepLinkFromArgv,
  parseDeepLinkUrl,
};
