"use strict";

const { createProgressSmoother } = require("./progress-smoother");

const DEFAULT_COMPANION_PORT = 28454;
const SAFE_ARTWORK_HOSTS = ["ytimg.com", "googleusercontent.com", "ggpht.com", "gstatic.com"];
const VIDEO_ID_RE = /^[a-zA-Z0-9_-]{11}$/;

function sanitizeArtworkUrl(rawUrl) {
  if (!rawUrl || typeof rawUrl !== "string" || rawUrl.length > 512) return null;
  try {
    const u = new URL(rawUrl);
    if (u.protocol !== "https:") return null;
    const h = u.hostname.toLowerCase();
    return SAFE_ARTWORK_HOSTS.some((d) => h === d || h.endsWith("." + d)) ? rawUrl : null;
  } catch (_) {
    return null;
  }
}

function clampCompanionPort(port) {
  const n = Number(port);
  if (!Number.isInteger(n) || n < 1024 || n > 65535) return DEFAULT_COMPANION_PORT;
  return n;
}

function serializeNowPlaying(state, updatedAt = Date.now(), serverTime = Date.now()) {
  if (!state || state.type !== "STATE" || !state.title) {
    return {
      playing: false,
      paused: true,
      isLive: false,
      title: "",
      artist: "",
      artworkUrl: null,
      videoId: null,
      songUrl: null,
      currentTime: 0,
      duration: 0,
      playbackRate: 1,
      updatedAt,
      serverTime,
    };
  }
  const cleanVid =
    typeof state.videoId === "string" && VIDEO_ID_RE.test(state.videoId) ? state.videoId : null;
  return {
    playing: !state.paused,
    paused: Boolean(state.paused),
    isLive: Boolean(state.isLive),
    title: String(state.title || "").slice(0, 200),
    artist: String(state.artist || "").slice(0, 140),
    artworkUrl: sanitizeArtworkUrl(state.artworkUrl),
    videoId: cleanVid,
    songUrl: cleanVid ? `https://music.youtube.com/watch?v=${cleanVid}` : null,
    currentTime: Number(state.currentTime) || 0,
    duration: Number(state.duration) || 0,
    playbackRate: Number(state.playbackRate) || 1,
    updatedAt,
    serverTime,
  };
}

function buildOverlayScript() {
  return `"use strict";
  ${createProgressSmoother.toString()}
  const card = document.getElementById("card");
  const art = document.getElementById("art");
  const title = document.getElementById("title");
  const artist = document.getElementById("artist");
  const fill = document.getElementById("fill");
  const smoother = createProgressSmoother();
  let isVisible = false;
  let rafId = 0;

  function renderFrame(nowMono) {
    if (!isVisible) { rafId = 0; return; }
    const ratio = smoother.getProgress(nowMono);
    fill.style.transform = "scaleX(" + ratio.toFixed(5) + ")";
    rafId = requestAnimationFrame(renderFrame);
  }

  function ensureRaf() {
    if (isVisible && !rafId) rafId = requestAnimationFrame(renderFrame);
  }

  async function poll() {
    try {
      const res = await fetch("/api/now-playing", { cache: "no-store" });
      if (!res.ok) return;
      const data = await res.json();
      if (!data || !data.playing || !data.title) {
        isVisible = false;
        smoother.reset();
        card.classList.remove("visible");
        return;
      }
      title.textContent = data.title;
      artist.textContent = data.artist || "YouTube Music";
      if (data.artworkUrl && art.src !== data.artworkUrl) art.src = data.artworkUrl;
      art.style.display = data.artworkUrl ? "block" : "none";
      smoother.sync(data, performance.now(), Date.now());
      isVisible = true;
      card.classList.add("visible");
      ensureRaf();
    } catch (_) {}
  }

  poll();
  setInterval(poll, 1200);`;
}

function buildOverlayHtml() {
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<title>YTM Desktop OBS Overlay</title>
<style>
  * { box-sizing: border-box; margin: 0; padding: 0; }
  html, body { background: transparent; overflow: hidden; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; }
  .card {
    display: flex; align-items: center; gap: 14px;
    width: 390px; padding: 12px 16px 12px 12px;
    background: rgba(14, 14, 16, 0.86);
    border: 1px solid rgba(255, 255, 255, 0.12);
    border-radius: 14px;
    color: #fff;
    box-shadow: 0 10px 28px rgba(0, 0, 0, 0.45);
    transition: opacity 0.35s ease, transform 0.35s ease;
    opacity: 0; transform: translateY(8px);
  }
  .card.visible { opacity: 1; transform: translateY(0); }
  .art { width: 64px; height: 64px; border-radius: 9px; object-fit: cover; background: #222; flex-shrink: 0; }
  .meta { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 5px; }
  .title { font-size: 15px; font-weight: 700; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .artist { font-size: 12.5px; color: #bdbdbd; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .bar { height: 4px; border-radius: 999px; background: rgba(255, 255, 255, 0.16); overflow: hidden; margin-top: 3px; }
  .fill { height: 100%; width: 100%; background: #ff3b3b; border-radius: 999px; transform-origin: left center; transform: scaleX(0); will-change: transform; }
</style>
</head>
<body>
  <div id="card" class="card">
    <img id="art" class="art" alt="">
    <div class="meta">
      <div id="title" class="title"></div>
      <div id="artist" class="artist"></div>
      <div class="bar"><div id="fill" class="fill"></div></div>
    </div>
  </div>
<script src="/overlay.js"></script>
</body>
</html>`;
}

module.exports = {
  DEFAULT_COMPANION_PORT,
  clampCompanionPort,
  sanitizeArtworkUrl,
  serializeNowPlaying,
  buildOverlayScript,
  buildOverlayHtml,
};
