"use strict";

const DEFAULT_COMPANION_PORT = 28454;

function clampCompanionPort(port) {
  const n = Number(port);
  if (!Number.isInteger(n) || n < 1024 || n > 65535) return DEFAULT_COMPANION_PORT;
  return n;
}

function serializeNowPlaying(state, updatedAt = Date.now()) {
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
    };
  }
  return {
    playing: !state.paused,
    paused: Boolean(state.paused),
    isLive: Boolean(state.isLive),
    title: String(state.title || ""),
    artist: String(state.artist || ""),
    artworkUrl: state.artworkUrl || null,
    videoId: state.videoId || null,
    songUrl: state.songUrl || null,
    currentTime: Number(state.currentTime) || 0,
    duration: Number(state.duration) || 0,
    playbackRate: Number(state.playbackRate) || 1,
    updatedAt,
  };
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
  .fill { height: 100%; width: 0%; background: #ff3b3b; border-radius: 999px; transition: width 0.4s linear; }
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
<script>
  const card = document.getElementById("card");
  const art = document.getElementById("art");
  const title = document.getElementById("title");
  const artist = document.getElementById("artist");
  const fill = document.getElementById("fill");
  let last = null;
  let lastAt = 0;

  async function poll() {
    try {
      const res = await fetch("/api/now-playing", { cache: "no-store" });
      if (!res.ok) return;
      last = await res.json();
      lastAt = Date.now();
      if (!last || !last.playing || !last.title) {
        card.classList.remove("visible");
        return;
      }
      title.textContent = last.title;
      artist.textContent = last.artist || "YouTube Music";
      if (last.artworkUrl && art.src !== last.artworkUrl) art.src = last.artworkUrl;
      art.style.display = last.artworkUrl ? "block" : "none";
      card.classList.add("visible");
      tick();
    } catch (_) {}
  }

  function tick() {
    if (!last || !last.playing) return;
    if (last.isLive) { fill.style.width = "100%"; return; }
    const elapsed = (Date.now() - lastAt) / 1000;
    const cur = (last.currentTime || 0) + elapsed * (last.playbackRate || 1);
    const pct = last.duration > 0 ? Math.max(0, Math.min(100, (cur / last.duration) * 100)) : 0;
    fill.style.width = pct.toFixed(1) + "%";
  }

  poll();
  setInterval(poll, 1200);
  setInterval(tick, 400);
</script>
</body>
</html>`;
}

module.exports = {
  DEFAULT_COMPANION_PORT,
  clampCompanionPort,
  serializeNowPlaying,
  buildOverlayHtml,
};
