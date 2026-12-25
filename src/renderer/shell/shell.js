"use strict";

// Prevent accidental or malicious drag-and-drop file/link navigation inside privileged UI views
window.addEventListener("dragover", (ev) => ev.preventDefault());
window.addEventListener("drop", (ev) => ev.preventDefault());

const SAFE_ARTWORK_HOSTS = ["ytimg.com", "googleusercontent.com", "ggpht.com", "gstatic.com"];

function isSafeArtworkUrl(rawUrl) {
  if (!rawUrl || typeof rawUrl !== "string" || rawUrl.length > 512) return false;
  try {
    const u = new URL(rawUrl);
    if (u.protocol !== "https:") return false;
    const h = u.hostname.toLowerCase();
    return SAFE_ARTWORK_HOSTS.some((d) => h === d || h.endsWith("." + d));
  } catch (_) {
    return false;
  }
}

function fmtTime(sec) {
  if (!Number.isFinite(sec) || sec < 0) return "0:00";
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}:${String(s).padStart(2, "0")}`;
}

const titlebar = document.getElementById("titlebar");
const miniPlayer = document.getElementById("mini-player");
const tbNowPlaying = document.getElementById("tb-now-playing");
const btnYtSwitch = document.getElementById("btn-yt-switch");
const btnSleepPill = document.getElementById("btn-sleep-pill");
const btnRpcPill = document.getElementById("btn-rpc-pill");
const rpcDot = document.getElementById("rpc-dot");
const rpcLabel = document.getElementById("rpc-label");
const btnUpdatePill = document.getElementById("btn-update-pill");
const btnEmePill = document.getElementById("btn-eme-pill");
const btnLyrics = document.getElementById("btn-lyrics");
const btnPip = document.getElementById("btn-pip");
const btnSettings = document.getElementById("btn-settings");
const btnMax = document.getElementById("btn-max");
const iconMax = document.getElementById("icon-max");
const iconRestore = document.getElementById("icon-restore");

const miniArt = document.getElementById("mini-art");
const miniArtPh = document.getElementById("mini-art-ph");
const miniTitle = document.getElementById("mini-title");
const miniArtist = document.getElementById("mini-artist");
const miniPlayPath = document.getElementById("mini-play-path");
const miniCur = document.getElementById("mini-cur");
const miniDur = document.getElementById("mini-dur");
const miniProg = document.getElementById("mini-prog");
const miniProgFill = document.getElementById("mini-prog-fill");
const miniLyric = document.getElementById("mini-lyric");
const miniVolToast = document.getElementById("mini-vol-toast");
const brandDot = document.querySelector(".brand-dot");
const miniPlayBtn = document.getElementById("mini-play");
const miniShuffleBtn = document.getElementById("mini-shuffle");
const miniRepeatBtn = document.getElementById("mini-repeat");
const miniRepeatPath = document.getElementById("mini-repeat-path");

const PATH_PLAY = "M8 5v14l11-7z";
const PATH_PAUSE = "M6 19h4V5H6v14zm8-14v14h4V5h-4z";
const PATH_REPEAT = "M7 7h10v3l4-4-4-4v3H5v6h2V7zm10 10H7v-3l-4 4 4 4v-3h12v-6h-2v4z";
const PATH_REPEAT_ONE =
  "M7 7h10v3l4-4-4-4v3H5v6h2V7zm10 10H7v-3l-4 4 4 4v-3h12v-6h-2v4zm-4-2V9h-1l-2 1v1h1.5v4H13z";

let latestState = null;
let miniRafId = 0;
let lastRenderedSec = -1;
let isScrubbing = false;
let scrubRatio = 0;
let copiedTrackTimer = null;
let bridgeStatus = {
  connected: false,
  discordConnected: null,
  tunnelStatus: "off",
  tunnelUrl: null,
  tunnelError: null,
  listenerCount: 0,
};
let settings = { rpcEnabled: true, listenAlong: false, miniPlayerLyrics: true };
let miniModeActive = false;
let lyricsDrawerOpen = false;
let miniSyncedLines = [];
let miniLyricsKey = "";
let miniLyricsState = "idle"; // idle | loading | synced | plain | instrumental | none
let miniVolToastTimer = null;

function renderRpcBadge() {
  if (!settings.rpcEnabled) {
    rpcDot.className = "status-dot";
    rpcLabel.textContent = "RPC Off";
    btnRpcPill.title = "Discord Rich Presence is turned off — click to open settings";
  } else if (bridgeStatus.connected && bridgeStatus.discordConnected === false) {
    rpcDot.className = "status-dot warn";
    rpcLabel.textContent = "No Discord";
    btnRpcPill.title = "Discord is not running — waiting for Discord to connect";
  } else if (bridgeStatus.connected && bridgeStatus.tunnelStatus === "warming") {
    rpcDot.className = "status-dot warn";
    rpcLabel.textContent = "Warming…";
    btnRpcPill.title = "Warming up Listen Along link (waiting for Cloudflare DNS)…";
  } else if (
    bridgeStatus.connected &&
    bridgeStatus.tunnelUrl &&
    (settings.listenAlong || bridgeStatus.tunnelStatus === "ready")
  ) {
    const cnt = bridgeStatus.listenerCount || 0;
    rpcDot.className = "status-dot live";
    rpcLabel.textContent = cnt > 0 ? `Live · ${cnt}` : "Live";
    btnRpcPill.title =
      cnt > 0
        ? `Listen Along live (${cnt} listening · ${bridgeStatus.tunnelUrl}) — click to manage`
        : `Listen Along live (${bridgeStatus.tunnelUrl}) — click to manage`;
  } else if (bridgeStatus.connected) {
    rpcDot.className = "status-dot ok";
    rpcLabel.textContent = "RPC";
    btnRpcPill.title = "Discord Rich Presence connected — click to open settings";
  } else {
    rpcDot.className = "status-dot warn";
    rpcLabel.textContent = "RPC";
    btnRpcPill.title = bridgeStatus.error
      ? `Bridge offline: ${bridgeStatus.error}`
      : "Connecting to ytm_bridge.exe…";
  }
}

function liveCurrentTime(nowMono = performance.now()) {
  if (!latestState) return 0;
  return window.shellApi.getLiveTime(nowMono);
}

function renderShuffleRepeat() {
  const shuf = Boolean(latestState && latestState.shuffle);
  const rep = (latestState && latestState.repeatMode) || "OFF";
  if (miniShuffleBtn) {
    miniShuffleBtn.classList.toggle("active", shuf);
    miniShuffleBtn.title = shuf ? "Shuffle: On" : "Shuffle: Off";
  }
  if (miniRepeatBtn && miniRepeatPath) {
    miniRepeatBtn.classList.toggle("active", rep === "ALL" || rep === "ONE");
    miniRepeatPath.setAttribute("d", rep === "ONE" ? PATH_REPEAT_ONE : PATH_REPEAT);
    miniRepeatBtn.title =
      rep === "ONE" ? "Repeat: One" : rep === "ALL" ? "Repeat: All" : "Repeat: Off";
  }
}

function renderPlayback() {
  if (!latestState) {
    if (!copiedTrackTimer) {
      tbNowPlaying.textContent = "";
      tbNowPlaying.classList.add("hidden");
    }
    miniTitle.textContent = "Nothing playing";
    miniArtist.textContent = "Open YouTube Music to start";
    miniArt.classList.add("hidden");
    miniArtPh.classList.remove("hidden");
    miniCur.textContent = "0:00";
    miniDur.textContent = "0:00";
    lastRenderedSec = -1;
    miniProgFill.style.transform = "scaleX(0)";
    miniPlayPath.setAttribute("d", PATH_PLAY);
    renderShuffleRepeat();
    return;
  }

  const label = latestState.artist
    ? `${latestState.title} — ${latestState.artist}`
    : latestState.title || "";
  if (!copiedTrackTimer) {
    const visible = Boolean(!latestState.paused && label);
    tbNowPlaying.textContent = visible ? label : "";
    tbNowPlaying.classList.toggle("hidden", !visible);
    tbNowPlaying.title =
      latestState.videoId ? "Click to copy song link" : label;
  }

  miniTitle.textContent = latestState.title || "Untitled";
  miniArtist.textContent = latestState.artist || "YouTube Music";

  if (isSafeArtworkUrl(latestState.artworkUrl)) {
    if (miniArt.src !== latestState.artworkUrl) miniArt.src = latestState.artworkUrl;
    miniArt.classList.remove("hidden");
    miniArtPh.classList.add("hidden");
  } else {
    miniArt.classList.add("hidden");
    miniArtPh.classList.remove("hidden");
  }

  miniPlayPath.setAttribute("d", latestState.paused ? PATH_PLAY : PATH_PAUSE);
  renderShuffleRepeat();
  lastRenderedSec = -1;
  updateProgressBar(performance.now());
  ensureMiniRaf();
}

function renderMiniLyricLine() {
  const showStrip = Boolean(miniModeActive && settings && settings.miniPlayerLyrics);
  miniLyric.classList.toggle("hidden", !showStrip);
  miniLyric.classList.remove("clickable");
  if (!showStrip) return;
  if (!latestState || !latestState.title) {
    miniLyric.textContent = "♪ Scroll anywhere to adjust volume";
    return;
  }
  if (latestState.isLive) {
    miniLyric.textContent = "♪ Live stream";
    return;
  }
  if (miniLyricsState === "loading") {
    miniLyric.textContent = "♪ Loading lyrics…";
    return;
  }
  if (miniLyricsState === "instrumental") {
    miniLyric.textContent = "♪ Instrumental";
    return;
  }
  if (miniLyricsState === "plain") {
    miniLyric.textContent = "♪ Unsynced lyrics — click to open drawer";
    miniLyric.classList.add("clickable");
    return;
  }
  if (!miniSyncedLines || miniSyncedLines.length === 0) {
    miniLyric.textContent = "♪ No synced lyrics for this track";
    return;
  }
  const idx = window.shellApi.findActiveLineIndex(miniSyncedLines, liveCurrentTime());
  if (idx >= 0 && miniSyncedLines[idx]) {
    miniLyric.textContent = `♪ ${miniSyncedLines[idx].text}`;
  } else if (miniSyncedLines[0]) {
    miniLyric.textContent = `♪ ${miniSyncedLines[0].text}`;
  }
}

async function maybeFetchMiniLyrics() {
  if (!miniModeActive || !settings || !settings.miniPlayerLyrics) return;
  if (!latestState || !latestState.title) {
    miniSyncedLines = [];
    miniLyricsKey = "";
    miniLyricsState = "idle";
    renderMiniLyricLine();
    return;
  }
  if (latestState.isLive) {
    miniSyncedLines = [];
    miniLyricsKey = "";
    miniLyricsState = "none";
    renderMiniLyricLine();
    return;
  }
  const durBucket = latestState.duration > 0 ? Math.round(latestState.duration) : 0;
  const baseKey = `${latestState.videoId || ""}::${latestState.title}::${latestState.artist || ""}`;
  const key = `${baseKey}::${durBucket}`;
  // Skip if we already have this exact key, or already found synced lyrics for this track
  if (key === miniLyricsKey) return;
  if (miniLyricsState === "synced" && miniLyricsKey.startsWith(`${baseKey}::`)) return;

  miniLyricsKey = key;
  miniSyncedLines = [];
  miniLyricsState = "loading";
  renderMiniLyricLine();
  try {
    const res = await window.shellApi.getLyrics({
      videoId: latestState.videoId,
      title: latestState.title,
      artist: latestState.artist,
      duration: latestState.duration,
    });
    if (key !== miniLyricsKey) return;
    if (res && res.found && res.instrumental) {
      miniSyncedLines = [];
      miniLyricsState = "instrumental";
    } else if (res && res.found && res.synced && Array.isArray(res.lines) && res.lines.length > 0) {
      miniSyncedLines = res.lines;
      miniLyricsState = "synced";
    } else if (res && res.found && res.plain) {
      miniSyncedLines = [];
      miniLyricsState = "plain";
    } else {
      miniSyncedLines = [];
      miniLyricsState = "none";
    }
  } catch (_) {
    if (key !== miniLyricsKey) return;
    miniSyncedLines = [];
    miniLyricsState = "none";
  }
  renderMiniLyricLine();
}

function updateProgressBar(nowMono = performance.now()) {
  if (isScrubbing) return;
  if (!latestState) {
    miniProgFill.style.transform = "scaleX(0)";
    renderMiniLyricLine();
    return;
  }
  if (latestState.isLive) {
    miniCur.textContent = "LIVE";
    miniDur.textContent = "LIVE";
    miniProgFill.style.transform = "scaleX(1)";
    renderMiniLyricLine();
    return;
  }
  const cur = liveCurrentTime(nowMono);
  const dur = latestState.duration || 0;
  const wholeSec = Math.floor(cur);
  if (wholeSec !== lastRenderedSec) {
    lastRenderedSec = wholeSec;
    miniCur.textContent = fmtTime(cur);
    miniDur.textContent = fmtTime(dur);
  }
  const ratio = window.shellApi.getLiveProgress(nowMono);
  miniProgFill.style.transform = `scaleX(${ratio.toFixed(5)})`;
  renderMiniLyricLine();
}

function miniRafStep(nowMono) {
  if (!miniModeActive || !latestState || latestState.paused || latestState.isLive) {
    miniRafId = 0;
    return;
  }
  updateProgressBar(nowMono);
  miniRafId = requestAnimationFrame(miniRafStep);
}

function ensureMiniRaf() {
  if (miniModeActive && latestState && !latestState.paused && !latestState.isLive && !miniRafId) {
    miniRafId = requestAnimationFrame(miniRafStep);
  }
}

// Button bindings
document.getElementById("btn-back").addEventListener("click", () => window.shellApi.nav("back"));
document.getElementById("btn-forward").addEventListener("click", () => window.shellApi.nav("forward"));
document.getElementById("btn-reload").addEventListener("click", () => window.shellApi.nav("reload"));
document.getElementById("btn-brand-home").addEventListener("click", () => window.shellApi.openYoutubeQuery("__home__"));
tbNowPlaying.addEventListener("click", async () => {
  const vid = latestState && typeof latestState.videoId === "string" ? latestState.videoId : "";
  if (!/^[a-zA-Z0-9_-]{11}$/.test(vid)) return;
  const cleanUrl = `https://music.youtube.com/watch?v=${vid}`;
  const ok = await window.shellApi.copyText(cleanUrl).catch(() => false);
  if (!ok) return;
  if (copiedTrackTimer) clearTimeout(copiedTrackTimer);
  tbNowPlaying.textContent = "Copied song link!";
  tbNowPlaying.classList.add("copied");
  copiedTrackTimer = setTimeout(() => {
    copiedTrackTimer = null;
    tbNowPlaying.classList.remove("copied");
    renderPlayback();
  }, 1400);
});
let ytmUrlState = { onYoutube: false, videoId: null };
btnYtSwitch.addEventListener("click", () => {
  window.shellApi.openYoutubeQuery("__home__");
});
btnSleepPill.addEventListener("click", () => window.shellApi.togglePopover());
btnRpcPill.addEventListener("click", () => window.shellApi.togglePopover());
let latestUpdate = null;
btnUpdatePill.addEventListener("click", () => {
  if (latestUpdate && latestUpdate.downloading) return;
  window.shellApi.installUpdate();
});
btnEmePill.addEventListener("click", () => window.shellApi.disableEqAndReload());
btnLyrics.addEventListener("click", () => window.shellApi.toggleLyrics());
btnPip.addEventListener("click", () => window.shellApi.togglePip());
btnSettings.addEventListener("click", () => window.shellApi.togglePopover());
document.getElementById("btn-mini").addEventListener("click", () => window.shellApi.toggleMini());
document.getElementById("btn-min").addEventListener("click", () => window.shellApi.windowAction("minimize"));
document.getElementById("btn-max").addEventListener("click", () => window.shellApi.windowAction("maximize"));
document.getElementById("btn-close").addEventListener("click", () => window.shellApi.windowAction("close"));

document.getElementById("mini-expand").addEventListener("click", () => window.shellApi.toggleMini());
document.getElementById("mini-close").addEventListener("click", () => window.shellApi.windowAction("close"));
miniShuffleBtn.addEventListener("click", () => window.shellApi.playerCommand({ type: "SHUFFLE" }));
document.getElementById("mini-prev").addEventListener("click", () => window.shellApi.playerCommand({ type: "PREV" }));
document.getElementById("mini-play").addEventListener("click", () => window.shellApi.playerCommand({ type: "PLAYPAUSE" }));
document.getElementById("mini-next").addEventListener("click", () => window.shellApi.playerCommand({ type: "NEXT" }));
miniRepeatBtn.addEventListener("click", () => window.shellApi.playerCommand({ type: "REPEAT" }));

function ratioFromPointer(ev) {
  const rect = miniProg.getBoundingClientRect();
  if (!rect || rect.width <= 0) return 0;
  return Math.max(0, Math.min(1, (ev.clientX - rect.left) / rect.width));
}

function previewScrub(ratio) {
  scrubRatio = ratio;
  miniProgFill.style.transform = `scaleX(${ratio.toFixed(5)})`;
  if (latestState && latestState.duration > 0) {
    miniCur.textContent = fmtTime(ratio * latestState.duration);
  }
}

miniProg.addEventListener("pointerdown", (ev) => {
  if (!latestState || latestState.isLive || !latestState.duration) return;
  isScrubbing = true;
  miniProg.classList.add("scrubbing");
  try { miniProg.setPointerCapture(ev.pointerId); } catch (_) {}
  previewScrub(ratioFromPointer(ev));
});

miniProg.addEventListener("pointermove", (ev) => {
  if (!isScrubbing) return;
  previewScrub(ratioFromPointer(ev));
});

function commitScrub(ev) {
  if (!isScrubbing) return;
  isScrubbing = false;
  miniProg.classList.remove("scrubbing");
  try { miniProg.releasePointerCapture(ev.pointerId); } catch (_) {}
  const ratio = ratioFromPointer(ev);
  if (latestState && !latestState.isLive && latestState.duration > 0) {
    const targetSec = ratio * latestState.duration;
    window.shellApi.playerCommand({ type: "SEEK", time: targetSec });
    window.shellApi.syncProgress(
      { ...latestState, currentTime: targetSec, timestamp: Date.now() },
      performance.now(),
      Date.now()
    );
    lastRenderedSec = -1;
    updateProgressBar(performance.now());
  }
}

miniProg.addEventListener("pointerup", commitScrub);
miniProg.addEventListener("pointercancel", () => {
  isScrubbing = false;
  miniProg.classList.remove("scrubbing");
  lastRenderedSec = -1;
  updateProgressBar(performance.now());
});

const miniArtWrap = document.querySelector(".mini-art-wrap");
if (miniArtWrap) {
  miniArtWrap.addEventListener("dblclick", () => window.shellApi.toggleMini());
}

miniLyric.addEventListener("click", () => {
  if (miniLyricsState !== "plain") return;
  const needOpenLyrics = !lyricsDrawerOpen;
  window.shellApi.toggleMini();
  if (needOpenLyrics) {
    setTimeout(() => window.shellApi.toggleLyrics(), 120);
  }
});

miniPlayer.addEventListener("wheel", (ev) => {
  ev.preventDefault();
  window.shellApi.playerCommand({ type: "VOLUME_DELTA", delta: ev.deltaY < 0 ? 1 : -1 });
}, { passive: false });

window.shellApi.onVolumeState((st) => {
  if (!miniModeActive || !st || typeof st.percent !== "number") return;
  miniVolToast.textContent = `Vol ${st.percent}%`;
  miniVolToast.classList.remove("hidden");
  if (miniVolToastTimer) clearTimeout(miniVolToastTimer);
  miniVolToastTimer = setTimeout(() => {
    miniVolToastTimer = null;
    miniVolToast.classList.add("hidden");
  }, 1100);
});

window.shellApi.onThemeAccentChanged((pal) => {
  const accent = pal && pal.accent ? pal.accent : "";
  const bg = pal && pal.bg ? pal.bg : "";
  titlebar.style.background = bg || "";
  if (brandDot) {
    brandDot.style.background = accent || "";
    brandDot.style.boxShadow = accent ? `0 0 8px ${accent}` : "";
  }
  if (miniPlayBtn) miniPlayBtn.style.background = accent || "";
  if (miniProgFill) miniProgFill.style.background = accent || "";
  miniPlayer.style.setProperty("--mini-accent", accent || "#ff4545");
});

window.shellApi.onState((state) => {
  latestState = state;
  if (state) {
    window.shellApi.syncProgress(state, performance.now(), Date.now());
  } else {
    window.shellApi.resetProgress();
  }
  renderPlayback();
  maybeFetchMiniLyrics();
});

window.shellApi.onModeChange(({ miniMode, popoverOpen, lyricsOpen, maximized }) => {
  miniModeActive = Boolean(miniMode);
  lyricsDrawerOpen = Boolean(lyricsOpen);
  if (miniMode) {
    titlebar.classList.add("hidden");
    miniPlayer.classList.remove("hidden");
    maybeFetchMiniLyrics();
    lastRenderedSec = -1;
    updateProgressBar(performance.now());
    ensureMiniRaf();
  } else {
    miniPlayer.classList.add("hidden");
    titlebar.classList.remove("hidden");
  }
  renderMiniLyricLine();
  btnSettings.classList.toggle("active", Boolean(popoverOpen));
  btnLyrics.classList.toggle("active", Boolean(lyricsOpen));
  if (typeof maximized === "boolean") {
    iconMax.classList.toggle("hidden", maximized);
    iconRestore.classList.toggle("hidden", !maximized);
    const label = maximized ? "Restore" : "Maximize";
    btnMax.title = label;
    btnMax.setAttribute("aria-label", label);
  }
});

window.shellApi.onBridgeStatus((status) => {
  bridgeStatus = status || bridgeStatus;
  renderRpcBadge();
});

window.shellApi.onSettingsChanged((s) => {
  if (s) settings = s;
  renderRpcBadge();
  renderMiniLyricLine();
  maybeFetchMiniLyrics();
});

function renderUpdatePill(u) {
  latestUpdate = u || null;
  const show = Boolean(u && u.available && u.latestVersion);
  btnUpdatePill.classList.toggle("hidden", !show);
  if (!show) return;
  if (u.ready) {
    btnUpdatePill.textContent = `Restart to update v${u.latestVersion}`;
    btnUpdatePill.title = `v${u.latestVersion} is downloaded and verified — click to close the app, install it, and reopen`;
  } else if (u.downloading) {
    const pct = typeof u.progress === "number" ? ` ${u.progress}%` : "";
    btnUpdatePill.textContent = `Updating${pct}…`;
    btnUpdatePill.title = `Downloading v${u.latestVersion}`;
  } else {
    btnUpdatePill.textContent = u.error ? `Retry v${u.latestVersion}` : `Update v${u.latestVersion}`;
    btnUpdatePill.title = u.error
      ? `Download failed (${u.error}) — click to retry`
      : `v${u.latestVersion} is available — click to download`;
  }
}

function renderSleepPill(st) {
  const show = Boolean(st && st.active);
  btnSleepPill.classList.toggle("hidden", !show);
  if (!show) return;
  if (st.mode === "track_end") {
    btnSleepPill.textContent = "End of track";
    btnSleepPill.title = "Sleep timer: will stop when the current track ends";
  } else if (st.mode === "tracks") {
    const n = st.remainingTracks || 1;
    btnSleepPill.textContent = `${n} track${n === 1 ? "" : "s"}`;
    btnSleepPill.title = `Sleep timer: stopping after ${n} track${n === 1 ? "" : "s"}`;
  } else {
    btnSleepPill.textContent = fmtTime(st.remainingSec || 0);
    btnSleepPill.title = `Sleep timer: stopping in ${fmtTime(st.remainingSec || 0)}`;
  }
}

function renderYtSwitch(st) {
  ytmUrlState = st || { onYoutube: false, videoId: null };
  const show = Boolean(ytmUrlState.onYoutube);
  btnYtSwitch.classList.toggle("hidden", !show);
  if (!show) return;
  btnYtSwitch.textContent = "← Back to YTM";
  btnYtSwitch.title = "Return to YouTube Music home";
}

window.shellApi.onEmeStatus((s) => {
  btnEmePill.classList.toggle("hidden", !Boolean(s && s.active));
});

window.shellApi.onPipState((s) => {
  btnPip.classList.toggle("active", Boolean(s && s.active));
});

window.shellApi.onUpdateStatus(renderUpdatePill);
window.shellApi.onSleepTimer(renderSleepPill);
window.shellApi.onYtmUrlState(renderYtSwitch);

Promise.all([
  window.shellApi.getSettings(),
  window.shellApi.getBridgeStatus(),
  window.shellApi.getEmeStatus(),
  window.shellApi.getUpdateStatus(),
  window.shellApi.getSleepTimer(),
  window.shellApi.getYtmUrlState(),
])
  .then(([s, status, eme, update, sleep, urlSt]) => {
    if (s) settings = s;
    if (status) bridgeStatus = status;
    btnEmePill.classList.toggle("hidden", !Boolean(eme && eme.active));
    renderUpdatePill(update);
    renderSleepPill(sleep);
    renderYtSwitch(urlSt);
    renderRpcBadge();
  })
  .catch(() => {});

setInterval(() => {
  if (miniModeActive && !miniRafId) updateProgressBar(performance.now());
}, 250);
