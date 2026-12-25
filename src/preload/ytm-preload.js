"use strict";

const crypto = require("node:crypto");
const { ipcRenderer, webFrame } = require("electron");
const { IPC } = require("../shared/constants");
const { findSkipSegment } = require("../shared/ad-pruner-core");
const { shouldSendStateUpdate, cleanArtistName } = require("../shared/tracker-core");
const { isContinueWatchingPrompt } = require("../shared/nonstop-core");
const { computeFadeMultiplier } = require("../shared/fade-core");
const {
  applyVolumeCurve,
  invertVolumeCurve,
  stepLinearVolume,
} = require("../shared/volume-core");
const { clampPlaybackRate } = require("../shared/speed-core");
const { normalizeAbLoop, shouldLoopBack, formatTimestampMs } = require("../shared/ab-loop-core");
const { formatCompactCount } = require("../shared/ryd-core");
const { isTrackBlocked } = require("../shared/blocklist-core");
const { DEFAULT_AUDIO_FX } = require("../shared/audio-fx-core");
const { DEFAULT_ADDON_PREFS } = require("../shared/settings-schema");
const { buildMainWorldScript } = require("./ytm-main-world");
const { createPlaylistTools } = require("./ytm-playlist-tools");
const { createYtmLinkCard } = require("./ytm-link-card");
const { createWebRtcHost } = require("./ytm-webrtc-host");

// Never inject tracker, ad-pruner, or EQ hooks onto Google Sign-In or non-YTM pages
if (window.location.protocol !== "https:" || window.location.hostname !== "music.youtube.com") {
  return;
}

const initialAdblockArg = process.argv.find((a) => a.startsWith("--ytm-adblock="));
const initialAdblock = initialAdblockArg ? initialAdblockArg.endsWith("=1") : true;

let initNonce = crypto.randomBytes(16).toString("hex");
let mainWorldPort = null;
let pendingConfigPush = false;

function onMainWorldPortInit(ev) {
  if (!initNonce || ev.source !== window || ev.origin !== window.location.origin) return;
  const msg = ev.data;
  if (!msg || msg.source !== "ytm-desktop-main" || msg.nonce !== initNonce || msg.type !== "PORT_INIT") {
    return;
  }
  const port = ev.ports && ev.ports[0];
  if (!port) return;
  initNonce = null;
  window.removeEventListener("message", onMainWorldPortInit);
  mainWorldPort = port;
  mainWorldPort.onmessage = (pe) => {
    const pmsg = pe && pe.data;
    if (!pmsg || typeof pmsg !== "object") return;
    if (pmsg.type === "EME_STATE") {
      ipcRenderer.send(IPC.EQ_EME_STATE, { active: Boolean(pmsg.active) });
    } else if (pmsg.type === "STREAM_INFO" && pmsg.info) {
      ipcRenderer.send(IPC.STREAM_INFO, pmsg.info);
    }
  };
  mainWorldPort.start();
  if (pendingConfigPush) {
    pendingConfigPush = false;
    pushConfigToMainWorld();
  }
}
window.addEventListener("message", onMainWorldPortInit);
webFrame.executeJavaScript(buildMainWorldScript(initNonce, initialAdblock), true).catch(() => {});

let currentSettings = {
  adblock: initialAdblock,
  sponsorBlock: true,
  sponsorBlockCategories: ["sponsor", "selfpromo", "interaction", "intro", "outro", "music_offtopic"],
  nonStop: true,
  returnDislike: true,
  fadeTransitions: false,
  fadeDurationSec: 3,
  exponentialVolume: false,
  volumeStep: 2,
  playbackRate: 1,
  preservesPitch: true,
  skipDisliked: false,
  disableAutoplayOnLaunch: false,
  addToTopOfPlaylist: false,
  audioOutputDeviceId: "",
  rtcBitrate: 128,
  eq: { enabled: false, preamp: 0, bands: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  audioFx: { ...DEFAULT_AUDIO_FX },
  hotCuesEnabled: false,
  hotCues: {},
  blocklist: { artists: [], tracks: [] },
  addonPrefs: { ...DEFAULT_ADDON_PREFS },
};

// Fetch sanitized YTM settings immediately so early fetches/SponsorBlock honor saved toggles
ipcRenderer
  .invoke(IPC.YTM_SETTINGS_GET)
  .then((s) => {
    if (s && typeof s === "object") {
      currentSettings = s;
      webrtcHost.setBitrate(currentSettings.rtcBitrate);
      pushConfigToMainWorld();
      applyPlaybackSpeed();
      applyAudioOutputDevice();
      if (!currentSettings.sponsorBlock) {
        sbSegments = [];
        sbSkippedUuids.clear();
      }
    }
  })
  .catch(() => {});

let lastSent = null;
let lastKnownVideoId = null;
let lastKnownTrackKey = "";
let clearTimer = null;
let pauseTimer = null;
let durTimer = null;

// SponsorBlock state per video
let sbVideoId = null;
let sbSegments = [];
const sbSkippedUuids = new Set();
let toastTimer = null;
let toastHost = null;
let toastShadow = null;

// Return YouTube Dislike state per video
let rydVideoId = null;
let rydVotes = null;
let lastNonStopClickAt = 0;
let reportedUnavailableVideoId = null;

const linkCard = createYtmLinkCard({
  resolveLink: (raw) => ipcRenderer.invoke(IPC.YT_LINK_RESOLVE, raw),
  searchYoutube: (query, limit) => ipcRenderer.invoke(IPC.YT_SEARCH, query, limit),
  openInBrowser: (videoId, startSec) =>
    ipcRenderer.invoke(IPC.YT_LINK_OPEN_BROWSER, { videoId, startSec }),
  navigateYtm: (url) => {
    window.location.assign(url);
  },
});

const ALLOWED_HOST_REACTIONS = new Set([
  "\u2764\ufe0f",
  "\u{1F525}",
  "\u{1F3B5}",
  "\u{1F44F}",
  "\u{1F62D}",
  "\u{1F92F}",
]);
let reactHost = null;
let reactShadow = null;

function showHostReaction(emoji) {
  if (!emoji || !ALLOWED_HOST_REACTIONS.has(emoji) || document.hidden || !document.documentElement) {
    return;
  }
  try {
    if (!reactHost || !document.documentElement.contains(reactHost)) {
      reactHost = document.createElement("div");
      reactHost.id = "ytm-rpc-react-host";
      reactHost.style.cssText =
        "position:fixed;right:22px;bottom:92px;width:120px;height:220px;pointer-events:none;z-index:2147483646;overflow:visible;";
      reactShadow = reactHost.attachShadow({ mode: "closed" });
      const style = document.createElement("style");
      style.textContent =
        "#stage{position:relative;width:100%;height:100%;pointer-events:none;overflow:visible;}" +
        ".rf{position:absolute;bottom:0;font-size:26px;line-height:1;opacity:0;filter:drop-shadow(0 2px 6px rgba(0,0,0,.55));" +
        "animation:ytmRpcFloat 1.85s ease-out forwards;will-change:transform,opacity;}" +
        "@keyframes ytmRpcFloat{0%{transform:translateY(0) scale(.7);opacity:0}16%{opacity:1;transform:translateY(-22px) scale(1.1)}100%{transform:translateY(-190px) scale(.92);opacity:0}}";
      const stage = document.createElement("div");
      stage.id = "stage";
      reactShadow.append(style, stage);
      document.documentElement.appendChild(reactHost);
    }
    const stage = reactShadow && reactShadow.getElementById("stage");
    if (!stage) return;
    while (stage.childNodes.length >= 10) {
      stage.removeChild(stage.firstChild);
    }
    const sp = document.createElement("span");
    sp.className = "rf";
    sp.textContent = emoji;
    sp.style.left = (10 + Math.random() * 68).toFixed(1) + "%";
    const cleanup = () => {
      if (sp.parentNode) sp.parentNode.removeChild(sp);
    };
    sp.addEventListener("animationend", cleanup, { once: true });
    setTimeout(cleanup, 2400);
    stage.appendChild(sp);
  } catch (_) {}
}

const webrtcHost = createWebRtcHost({
  getPrimaryVideo: () => getPrimaryVideo(),
  isHostAdShowing: () => isHostAdShowing(),
  sendToBridge: (msg) => ipcRenderer.send(IPC.RTC_FROM_YTM, msg),
  onAdEnded: () => sendUpdate(true),
  initialBitrateKbps: currentSettings.rtcBitrate,
});

ipcRenderer.on(IPC.RTC_TO_YTM, (_ev, msg) => {
  webrtcHost.handleBridgeMessage(msg);
});

ipcRenderer.on(IPC.HOST_REACTION, (_ev, emoji) => {
  showHostReaction(emoji);
});

ipcRenderer.on(IPC.YT_LINK_BANNER, (_ev, payload) => {
  linkCard.showBanner(payload);
});

function pushConfigToMainWorld() {
  if (!mainWorldPort) {
    pendingConfigPush = true;
    return;
  }
  try {
    mainWorldPort.postMessage({
      type: "CONFIG",
      adblock: Boolean(currentSettings.adblock),
      nonStop: Boolean(currentSettings.nonStop),
      addToTopOfPlaylist: Boolean(currentSettings.addToTopOfPlaylist),
      eq: currentSettings.eq,
      audioFx: currentSettings.audioFx,
      addonPrefs: currentSettings.addonPrefs,
    });
  } catch (_) {}
}

// Ported directly from Rika's ytm-rpc/extension/content.js
function getPrimaryVideo() {
  const preferred = document.querySelectorAll(
    "#movie_player video, ytmusic-player video, video.html5-main-video"
  );
  for (const v of preferred) {
    if (!v.paused && v.readyState > 0) return v;
  }
  for (const v of preferred) {
    if (v.currentSrc || v.readyState > 0) return v;
  }
  const all = document.querySelectorAll("video");
  for (const v of all) {
    if (!v.paused && v.readyState > 0) return v;
  }
  return preferred[0] || all[0] || null;
}

function extractVideoIdFromUrl(str) {
  if (!str || typeof str !== "string") return null;
  try {
    const u = new URL(str, window.location.origin);
    const v = u.searchParams.get("v");
    if (v && /^[a-zA-Z0-9_-]{11}$/.test(v)) return v;
  } catch (_) {}
  const m = str.match(/[?&]v=([a-zA-Z0-9_-]{11})/);
  if (m) return m[1];
  const thumb = str.match(/\/vi(?:_webp)?\/([a-zA-Z0-9_-]{11})\//);
  if (thumb) return thumb[1];
  return null;
}

function getCurrentVideoId(title, artist, artworkUrl) {
  let vid = extractVideoIdFromUrl(window.location.href);
  if (vid) return vid;

  const linkSelectors = [
    '#movie_player a.ytp-title-link[href*="v="]',
    'a.ytp-title-link[href*="v="]',
    'ytmusic-player a[href*="v="]',
    'ytmusic-player-bar a[href*="watch?v="]',
    'ytmusic-player-bar a[href*="v="]',
    'ytmusic-player-queue-item[selected] a[href*="v="]',
    '#movie_player a[href*="v="]',
  ];
  for (const sel of linkSelectors) {
    const el = document.querySelector(sel);
    if (el && el.href) {
      vid = extractVideoIdFromUrl(el.href);
      if (vid) return vid;
    }
  }

  const ytmPlayer = document.querySelector("ytmusic-player[video-id]");
  if (ytmPlayer) {
    const attr = ytmPlayer.getAttribute("video-id");
    if (attr && /^[a-zA-Z0-9_-]{11}$/.test(attr)) return attr;
  }

  vid = extractVideoIdFromUrl(artworkUrl);
  if (vid) return vid;

  const barImg = document.querySelector("ytmusic-player-bar img.image, ytmusic-player-bar #thumbnail img");
  if (barImg && barImg.src) {
    vid = extractVideoIdFromUrl(barImg.src);
    if (vid) return vid;
  }

  const trackKey = `${title}::${artist}`;
  if (trackKey !== "::" && trackKey === lastKnownTrackKey && lastKnownVideoId) {
    return lastKnownVideoId;
  }
  return null;
}

function cleanSongUrl(videoId) {
  return videoId ? `${window.location.origin}/watch?v=${videoId}` : window.location.href;
}

function getExplicitBehindLive() {
  const timeEls = document.querySelectorAll(
    "#movie_player .ytp-time-current, ytmusic-player-bar .time-info"
  );
  for (const el of timeEls) {
    const txt = (el.textContent || "").trim();
    const m = txt.match(/^-(\d+):(\d{2})(?::(\d{2}))?$/);
    if (m) {
      return m[3] !== undefined
        ? parseInt(m[1], 10) * 3600 + parseInt(m[2], 10) * 60 + parseInt(m[3], 10)
        : parseInt(m[1], 10) * 60 + parseInt(m[2], 10);
    }
  }
  return null;
}

function detectIsLive(video) {
  if (video && video.duration === Infinity) return true;
  if (document.querySelector("#movie_player.ytp-live, .html5-video-player.ytp-live")) return true;
  const badges = document.querySelectorAll(
    "#movie_player .ytp-live-badge, ytmusic-player-bar .badge-style-type-live-now"
  );
  for (const b of badges) {
    const style = window.getComputedStyle(b);
    if (style.display !== "none" && style.visibility !== "hidden" && b.offsetWidth > 0) {
      return true;
    }
  }
  const ti = document.querySelector("ytmusic-player-bar .time-info");
  if (ti) {
    const txt = (ti.textContent || "").trim();
    if (/^live$/i.test(txt) || /^-\d+:\d{2}/.test(txt)) return true;
  }
  return false;
}

function isHostAdShowing() {
  return Boolean(
    document.querySelector(
      "#movie_player.ad-showing, .html5-video-player.ad-showing, #movie_player.ad-interrupting"
    )
  );
}

function getUpNextQueue(currentTitle) {
  const items = [];
  try {
    const nodes = Array.from(document.querySelectorAll("ytmusic-player-queue-item"));
    if (!nodes.length) return items;
    let startIdx = nodes.findIndex((n) => n.hasAttribute("selected"));
    if (startIdx < 0 && currentTitle) {
      startIdx = nodes.findIndex((n) => {
        const t = n.querySelector(".song-title");
        return t && (t.textContent || "").trim() === currentTitle;
      });
    }
    const slice = startIdx >= 0 ? nodes.slice(startIdx + 1, startIdx + 7) : [];
    for (const n of slice) {
      const titleEl = n.querySelector(".song-title");
      const artistEl = n.querySelector(".byline");
      const durEl = n.querySelector(".duration");
      const t = ((titleEl && titleEl.textContent) || "").trim().slice(0, 100);
      if (!t) continue;
      const a = cleanArtistName((artistEl && artistEl.textContent) || "").slice(0, 80);
      const d = ((durEl && durEl.textContent) || "").trim().slice(0, 16);
      items.push({ title: t, artist: a, duration: d });
    }
  } catch (_) {}
  return items;
}

function getState() {
  if (isHostAdShowing()) return { type: "AD_PLAYING" };

  const video = getPrimaryVideo();
  const ms = navigator.mediaSession;
  const meta = ms && ms.metadata ? ms.metadata : null;

  let title = (meta && meta.title) || "";
  let artist = (meta && meta.artist) || "";
  const album = ((meta && meta.album) || "").trim();

  // Fallback to player bar DOM if mediaSession metadata is momentarily empty while minimized
  if (!title) {
    const tEl = document.querySelector("ytmusic-player-bar .title");
    if (tEl) title = (tEl.textContent || "").trim();
  }
  if (!artist) {
    const aEl = document.querySelector("ytmusic-player-bar .byline a, ytmusic-player-bar .byline");
    if (aEl) artist = (aEl.textContent || "").trim().split("•")[0].trim();
  }
  artist = cleanArtistName(artist);
  if (!title) return { type: "EMPTY" };

  let artworkUrl = null;
  if (meta && meta.artwork && meta.artwork.length > 0) {
    const sorted = [...meta.artwork].sort((a, b) => {
      const aw = parseInt((a.sizes || "0x0").split("x")[0], 10) || 0;
      const bw = parseInt((b.sizes || "0x0").split("x")[0], 10) || 0;
      return bw - aw;
    });
    artworkUrl = sorted[0].src || null;
  }
  if (!artworkUrl) {
    const img = document.querySelector("ytmusic-player-bar img.yt-img-shadow, #thumbnail img");
    if (img && img.src) artworkUrl = img.src;
  }

  const videoId = getCurrentVideoId(title, artist, artworkUrl);
  if (videoId) {
    lastKnownVideoId = videoId;
    lastKnownTrackKey = `${title}::${artist}`;
  } else if (`${title}::${artist}` !== lastKnownTrackKey) {
    lastKnownVideoId = null;
    lastKnownTrackKey = `${title}::${artist}`;
  }

  const isLive = detectIsLive(video);
  const explicitBehindLive = getExplicitBehindLive();
  const rawDur = video ? video.duration : 0;
  const duration = !isLive && Number.isFinite(rawDur) && rawDur > 0 ? Math.floor(rawDur) : 0;
  const curTime =
    video && Number.isFinite(video.currentTime) ? Number((video.currentTime || 0).toFixed(3)) : 0;
  const playbackRate =
    video && Number.isFinite(video.playbackRate) && video.playbackRate > 0
      ? Number(video.playbackRate.toFixed(2))
      : 1;
  const bar = document.querySelector("ytmusic-player-bar");
  const repeatAttr = bar ? String(bar.getAttribute("repeat-mode") || "").toUpperCase() : "";
  const repeatMode =
    repeatAttr === "ONE" ? "ONE" : repeatAttr === "ALL" ? "ALL" : "OFF";
  const shuffleBtn = document.querySelector("ytmusic-player-bar .shuffle");
  const shuffle = Boolean(
    (bar && bar.hasAttribute("shuffle-active")) ||
      (shuffleBtn &&
        (shuffleBtn.getAttribute("aria-pressed") === "true" ||
          shuffleBtn.hasAttribute("active") ||
          shuffleBtn.classList.contains("active")))
  );

  return {
    type: "STATE",
    title,
    artist,
    album,
    artworkUrl,
    currentTime: curTime,
    duration,
    paused: video ? video.paused || video.ended : true,
    isLive,
    explicitBehindLive,
    playbackRate,
    shuffle,
    repeatMode,
    source: "ytmusic",
    videoId,
    songUrl: cleanSongUrl(videoId),
    upNext: getUpNextQueue(title),
    timestamp: Date.now(),
  };
}

function showSkipToast(category, fromTime, manualTarget = null) {
  if (!document.body) return;
  if (!toastHost) {
    toastHost = document.createElement("div");
    toastHost.style.cssText =
      "position:fixed;right:18px;bottom:86px;z-index:2147483647;pointer-events:auto;";
    toastShadow = toastHost.attachShadow({ mode: "closed" });
    document.body.appendChild(toastHost);
  }
  const shadow = toastShadow;
  if (!shadow) return;

  const label = String(category || "segment").replace(/_/g, " ");
  shadow.replaceChildren();
  const style = document.createElement("style");
  style.textContent = `
    .toast {
      display:flex;align-items:center;gap:10px;padding:8px 12px;border-radius:10px;
      background:rgba(18,18,18,0.95);border:1px solid #303030;color:#f1f1f1;
      font:600 12px/1.2 -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;
      box-shadow:0 8px 24px rgba(0,0,0,0.55);
    }
    .dot { width:7px;height:7px;border-radius:50%;background:#ff2a2a;flex-shrink:0; }
    button {
      background:#262626;color:#fff;border:1px solid #3a3a3a;border-radius:6px;
      padding:4px 8px;font:600 11px/1 -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;
      cursor:pointer;
    }
    button:hover { background:#353535; }
  `;
  const box = document.createElement("div");
  box.className = "toast";
  const dot = document.createElement("span");
  dot.className = "dot";
  const txt = document.createElement("span");
  const isManual = typeof manualTarget === "number" && Number.isFinite(manualTarget);
  txt.textContent = isManual ? `SponsorBlock: ${label}` : `Skipped ${label}`;
  const actionBtn = document.createElement("button");
  actionBtn.textContent = isManual ? "Skip" : "Undo";
  actionBtn.addEventListener("click", () => {
    const v = getPrimaryVideo();
    if (v) {
      if (isManual) v.currentTime = Math.max(0, manualTarget);
      else if (Number.isFinite(fromTime)) v.currentTime = Math.max(0, fromTime);
    }
    shadow.replaceChildren();
  });
  box.append(dot, txt, actionBtn);
  shadow.append(style, box);

  if (toastTimer) clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    if (shadow) shadow.replaceChildren();
  }, isManual ? 5500 : 3000);
}

async function refreshSponsorBlock(videoId) {
  if (!currentSettings.sponsorBlock || !videoId) {
    sbVideoId = videoId;
    sbSegments = [];
    sbSkippedUuids.clear();
    return;
  }
  if (videoId === sbVideoId) return;
  sbVideoId = videoId;
  sbSegments = [];
  sbSkippedUuids.clear();
  try {
    const segs = await ipcRenderer.invoke(IPC.SPONSORBLOCK_SEGMENTS, videoId);
    if (sbVideoId === videoId && Array.isArray(segs)) {
      sbSegments = segs;
    }
  } catch (_) {}
}

function checkSponsorBlockSkip(video) {
  if (
    !currentSettings.sponsorBlock ||
    !video ||
    video.paused ||
    isHostAdShowing() ||
    sbSegments.length === 0
  ) {
    return;
  }
  const hit = findSkipSegment(sbSegments, video.currentTime, sbSkippedUuids);
  if (!hit) return;
  const previousTime = video.currentTime;
  const target = Math.min(
    hit.segment[1],
    Number.isFinite(video.duration) && video.duration > 0 ? video.duration - 0.1 : hit.segment[1]
  );
  if (Number.isFinite(target) && target > previousTime) {
    sbSkippedUuids.add(hit.UUID);
    const prefs = currentSettings.addonPrefs || {};
    if (prefs.sbAutoSkip === false) {
      showSkipToast(hit.category, previousTime, target);
    } else {
      video.currentTime = target;
      if (prefs.sbShowToast !== false) {
        showSkipToast(hit.category, previousTime);
      }
    }
  }
}

function isVisibleEl(el) {
  if (!el || !el.isConnected) return false;
  if (el.hidden || el.getAttribute("aria-hidden") === "true") return false;
  const style = window.getComputedStyle(el);
  if (style.display === "none" || style.visibility === "hidden" || style.opacity === "0") {
    return false;
  }
  return el.offsetWidth > 0 || el.offsetHeight > 0;
}

function dismissContinueWatchingIfPresent() {
  if (!currentSettings.nonStop) return false;
  const now = Date.now();
  if (now - lastNonStopClickAt < 1000) return false;

  // 1. Dedicated ytmusic-you-there-renderer
  const youThere = document.querySelector("ytmusic-you-there-renderer");
  if (youThere && isVisibleEl(youThere)) {
    const btn = youThere.querySelector(
      "#confirm-button button, #confirm-button tp-yt-paper-button, yt-button-renderer button, button"
    );
    if (btn) {
      lastNonStopClickAt = now;
      btn.click();
      setTimeout(() => {
        const v = getPrimaryVideo();
        if (v && v.paused) v.play().catch(() => {});
      }, 250);
      return true;
    }
  }

  // 2. Generic YouTube confirm dialog ("Video paused. Continue watching? [Yes]")
  const dialogs = document.querySelectorAll(
    "tp-yt-paper-dialog, yt-confirm-dialog-renderer, ytmusic-popup-container tp-yt-paper-dialog"
  );
  for (const dlg of dialogs) {
    if (!isVisibleEl(dlg)) continue;
    const text = (dlg.innerText || dlg.textContent || "").trim();
    if (!isContinueWatchingPrompt(text)) continue;
    const confirmBtn = dlg.querySelector(
      "#confirm-button button, #confirm-button tp-yt-paper-button, #confirm-button, yt-button-renderer#confirm-button"
    );
    if (confirmBtn) {
      lastNonStopClickAt = now;
      confirmBtn.click();
      setTimeout(() => {
        const v = getPrimaryVideo();
        if (v && v.paused) v.play().catch(() => {});
      }, 250);
      return true;
    }
  }
  return false;
}

function clearDislikeBadge() {
  const existing = document.getElementById("ytm-desktop-ryd-count");
  if (existing) existing.remove();
}

function renderDislikeBadge() {
  if (!currentSettings.returnDislike || !rydVotes) {
    clearDislikeBadge();
    return;
  }
  const dislikeBtn = document.querySelector(
    'ytmusic-player-bar ytmusic-like-button-renderer #button-shape-dislike, ' +
    'ytmusic-player-bar ytmusic-like-button-renderer .dislike, ' +
    'ytmusic-player-bar ytmusic-like-button-renderer [aria-label*="Dislike"]'
  );
  if (!dislikeBtn) return;

  const anchor = dislikeBtn.closest("yt-button-shape, tp-yt-paper-icon-button") || dislikeBtn;
  const parent = anchor.parentElement;
  if (!parent) return;

  let badge = document.getElementById("ytm-desktop-ryd-count");
  if (!badge) {
    badge = document.createElement("span");
    badge.id = "ytm-desktop-ryd-count";
    badge.style.cssText =
      "display:inline-flex;align-items:center;margin-left:2px;margin-right:8px;" +
      "font:600 12px/1 Roboto,Arial,sans-serif;color:#aaaaaa;user-select:none;" +
      "letter-spacing:0.1px;pointer-events:auto;vertical-align:middle;" +
      "white-space:nowrap;flex-shrink:0;";
  }
  const prefs = currentSettings.addonPrefs || {};
  const total = rydVotes.likes + rydVotes.dislikes;
  const ratio = total > 0 ? Math.round((rydVotes.likes / total) * 100) : 0;
  let display = "";
  if (prefs.rydFormat === "exact") {
    display = rydVotes.dislikes > 0 ? rydVotes.dislikes.toLocaleString() : "";
  } else if (prefs.rydFormat === "ratio") {
    display = total > 0 ? `${ratio}%` : "";
  } else {
    display = formatCompactCount(rydVotes.dislikes);
  }
  if (!display) {
    badge.remove();
    return;
  }
  badge.replaceChildren();
  const txtNode = document.createElement("span");
  txtNode.textContent = display;
  badge.appendChild(txtNode);
  if (prefs.rydShowRatio && total > 0) {
    const track = document.createElement("span");
    track.style.cssText =
      "display:inline-block;width:32px;height:3px;border-radius:2px;background:rgba(255,255,255,0.2);overflow:hidden;margin-left:6px;vertical-align:middle;";
    const fill = document.createElement("span");
    fill.style.cssText = `display:block;height:100%;width:${ratio}%;background:#4ade80;`;
    track.appendChild(fill);
    badge.appendChild(track);
  }
  badge.title = `${rydVotes.likes.toLocaleString()} likes · ${rydVotes.dislikes.toLocaleString()} dislikes (${ratio}% liked) — Return YouTube Dislike`;
  if (badge.parentElement !== parent || badge.previousSibling !== anchor) {
    anchor.insertAdjacentElement("afterend", badge);
  }
}

async function refreshReturnDislike(videoId) {
  if (!currentSettings.returnDislike || !videoId) {
    rydVideoId = videoId;
    rydVotes = null;
    clearDislikeBadge();
    return;
  }
  if (videoId === rydVideoId) {
    renderDislikeBadge();
    return;
  }
  rydVideoId = videoId;
  rydVotes = null;
  clearDislikeBadge();
  try {
    const votes = await ipcRenderer.invoke(IPC.RYD_VOTES, videoId);
    if (rydVideoId === videoId && votes) {
      rydVotes = votes;
      renderDislikeBadge();
    }
  } catch (_) {}
}

function dispatchState(state) {
  lastSent = state;
  ipcRenderer.send(IPC.STATE_UPDATE, { type: "UPDATE", data: state });
}

function sendUpdate(force = false) {
  const state = getState();
  if (state.type === "AD_PLAYING") return;
  if (state.type === "EMPTY") {
    if (pauseTimer) {
      clearTimeout(pauseTimer);
      pauseTimer = null;
    }
    if (lastSent && lastSent.type === "STATE") {
      lastSent = state;
      ipcRenderer.send(IPC.STATE_UPDATE, { type: "CLEAR" });
    }
    return;
  }
  if (state.videoId && state.videoId !== sbVideoId) {
    refreshSponsorBlock(state.videoId);
  }
  if (state.videoId && state.videoId !== rydVideoId) {
    refreshReturnDislike(state.videoId);
  } else if (currentSettings.returnDislike && rydVotes) {
    renderDislikeBadge();
  }

  // Playing resumed/started — cancel any pending track-transition pause clear
  if (!state.paused && pauseTimer) {
    clearTimeout(pauseTimer);
    pauseTimer = null;
  }

  // Wait briefly when a non-live track just switched and duration hasn't loaded yet (avoids dur=0s + dur=120s double-send)
  if (!state.paused && !state.isLive && state.duration === 0 && !force) {
    if (!durTimer) {
      durTimer = setTimeout(() => {
        durTimer = null;
        sendUpdate(true);
      }, 350);
    }
    return;
  }
  if (durTimer && state.duration > 0) {
    clearTimeout(durTimer);
    durTimer = null;
  }

  // Debounce playing -> paused by 1200ms so natural track-end transitions never clear Discord RPC
  if (state.paused && lastSent && lastSent.type === "STATE" && !lastSent.paused) {
    if (!pauseTimer) {
      pauseTimer = setTimeout(() => {
        pauseTimer = null;
        const latest = getState();
        if (latest.type === "STATE" && latest.paused) {
          dispatchState(latest);
        }
      }, 1200);
    }
    return;
  }

  const now = Date.now();
  const vidChanged = Boolean(
    lastSent && lastSent.type === "STATE" && state.videoId && state.videoId !== lastSent.videoId
  );
  if (force || shouldSendStateUpdate(lastSent, state, now)) {
    if (vidChanged) {
      hotCueOverride = null;
      if (webrtcHost.hasActivePeers()) {
        webrtcHost.markTrackNeedsSwap(true);
      }
    }
    dispatchState(state);
  }
}

function hookVideo() {
  const videos = document.querySelectorAll("video");
  videos.forEach((video) => {
    if (video.__ytmDesktopHooked) return;
    video.__ytmDesktopHooked = true;

    const onEvent = () => {
      if (video !== getPrimaryVideo()) return;
      if (clearTimer) {
        clearTimeout(clearTimer);
        clearTimer = null;
      }
      setTimeout(() => sendUpdate(false), 250);
    };

    video.addEventListener("play", onEvent);
    video.addEventListener("playing", () => {
      if (video === getPrimaryVideo()) webrtcHost.onVideoMediaEvent(video);
      onEvent();
    });
    video.addEventListener("loadeddata", () => {
      if (video === getPrimaryVideo()) webrtcHost.onVideoMediaEvent(video);
    });
    video.addEventListener("canplay", () => {
      if (video === getPrimaryVideo()) webrtcHost.onVideoMediaEvent(video);
    });
    video.addEventListener("pause", () => {
      dismissContinueWatchingIfPresent();
      onEvent();
    });
    video.addEventListener("seeked", onEvent);
    video.addEventListener("ratechange", onEvent);
    video.addEventListener("loadedmetadata", onEvent);
    video.addEventListener("durationchange", () => {
      if (video === getPrimaryVideo()) webrtcHost.onVideoMediaEvent(video);
      onEvent();
    });
    video.addEventListener("timeupdate", () => {
      if (video !== getPrimaryVideo()) return;
      webrtcHost.onVideoTimeUpdate(video);
      checkSponsorBlockSkip(video);
      if (!video.paused && lastSent && lastSent.type === "STATE" && !lastSent.isLive) {
        const elapsedSec = Math.max(0, (Date.now() - (lastSent.timestamp || Date.now())) / 1000);
        const projected = (lastSent.currentTime || 0) + elapsedSec * (lastSent.playbackRate || 1);
        if (Math.abs((video.currentTime || 0) - projected) > 3.5) {
          sendUpdate(false);
        }
      }
    });
    video.addEventListener("enterpictureinpicture", () => {
      ipcRenderer.send(IPC.PIP_STATE, { active: true });
    });
    video.addEventListener("leavepictureinpicture", () => {
      ipcRenderer.send(IPC.PIP_STATE, { active: false });
    });
    video.addEventListener("emptied", () => {
      if (video !== getPrimaryVideo()) return;
      webrtcHost.onVideoEmptied();
      if (clearTimer) clearTimeout(clearTimer);
      clearTimer = setTimeout(() => {
        clearTimer = null;
        const pv = getPrimaryVideo();
        if (pv && !pv.paused && pv.readyState > 0) return;
        lastSent = null;
        ipcRenderer.send(IPC.STATE_UPDATE, { type: "CLEAR" });
      }, 2500);
    });
  });
}

// DRM-safe Volume Curve + Smooth Fade Transitions via native video.volume (never touches Web Audio)
let userBaseVolume = null;
let lastAppliedFadeVol = null;
let fadeInterval = null;
let volToastHost = null;
let volToastEl = null;
let volToastTimer = null;
let lastSkippedDislikedId = null;
let lastTrackChangedAt = 0;
let lastObservedVideoIdForSkip = null;
let userInteractedSinceLoad = false;
let launchAutoplayHandled = false;
const pageLoadedAt = Date.now();
const playlistTools = createPlaylistTools({
  onTrueShuffle: (videoIds) => ipcRenderer.invoke(IPC.PLAYLIST_TRUE_SHUFFLE, videoIds),
  onRecommend: (payload) => ipcRenderer.invoke(IPC.PLAYLIST_RECOMMEND, payload),
  getPlayMap: () => ipcRenderer.invoke(IPC.STATS_PLAY_MAP_GET),
});
let abFastInterval = null;
let sleepFadeTimer = null;
let hotCueOverride = null; // { videoId, speed, preservesPitch }

// A-B Section Loop (auto-clears when track changes)
let abLoop = { a: null, b: null, active: false };
let abLoopTrackKey = "";

function applyPlaybackSpeed(video = getPrimaryVideo()) {
  if (!video) return;
  const curVid = lastKnownVideoId || extractVideoIdFromUrl(window.location.href) || "";
  const useCue = Boolean(hotCueOverride && hotCueOverride.videoId && hotCueOverride.videoId === curVid);
  const targetRate = clampPlaybackRate(useCue ? hotCueOverride.speed : currentSettings.playbackRate);
  const preserve = useCue ? hotCueOverride.preservesPitch !== false : currentSettings.preservesPitch !== false;
  // Never touch video playbackRate/preservesPitch when at defaults unless previously modified
  if (targetRate === 1 && preserve && !video.__ytmSpeedTouched) return;
  video.__ytmSpeedTouched = targetRate !== 1 || !preserve;
  if (Math.abs((video.playbackRate || 1) - targetRate) > 0.005) {
    try {
      video.playbackRate = targetRate;
    } catch (_) {}
  }
  try {
    if ("preservesPitch" in video && video.preservesPitch !== preserve) {
      video.preservesPitch = preserve;
    }
    if ("webkitPreservesPitch" in video && video.webkitPreservesPitch !== preserve) {
      video.webkitPreservesPitch = preserve;
    }
  } catch (_) {}
}

function applyAudioOutputDevice(video = getPrimaryVideo()) {
  if (!video || typeof video.setSinkId !== "function") return;
  const targetId = typeof currentSettings.audioOutputDeviceId === "string"
    ? currentSettings.audioOutputDeviceId
    : "";
  const prevApplied = typeof video.__ytmAppliedSinkId === "string" ? video.__ytmAppliedSinkId : "";
  // Never call setSinkId("") on a default-sink video (can destabilize active Widevine/MSE playback)
  if (targetId === prevApplied) return;
  video.__ytmAppliedSinkId = targetId;
  video.setSinkId(targetId).catch(() => {});
}

async function refreshAudioOutputDevices() {
  try {
    if (!navigator.mediaDevices || typeof navigator.mediaDevices.enumerateDevices !== "function") {
      return;
    }
    const all = await navigator.mediaDevices.enumerateDevices();
    const outputs = all
      .filter((d) => d && d.kind === "audiooutput" && d.deviceId)
      .map((d, idx) => ({
        deviceId: d.deviceId,
        label: d.label || (d.deviceId === "default" ? "System Default" : `Audio Output ${idx + 1}`),
      }));
    ipcRenderer.send(IPC.AUDIO_DEVICES_LIST, outputs);
  } catch (_) {}
}

function showCornerToast(text) {
  if (!document.body) return;
  if (!volToastHost || !volToastHost.isConnected) {
    volToastHost = document.createElement("div");
    volToastHost.style.cssText =
      "position:fixed;right:20px;bottom:86px;z-index:2147483646;pointer-events:none;";
    const sh = volToastHost.attachShadow({ mode: "closed" });
    const vt = document.createElement("div");
    vt.style.cssText =
      "padding:6px 12px;border-radius:8px;background:rgba(16,16,18,0.92);border:1px solid rgba(255,255,255,0.14);color:#fff;font:600 12px/1.2 -apple-system,Segoe UI,Roboto,sans-serif;box-shadow:0 6px 18px rgba(0,0,0,0.45);font-variant-numeric:tabular-nums;";
    sh.appendChild(vt);
    volToastEl = vt;
    document.body.appendChild(volToastHost);
  }
  if (volToastEl) volToastEl.textContent = String(text || "");
  volToastHost.style.display = "block";
  if (volToastTimer) clearTimeout(volToastTimer);
  volToastTimer = setTimeout(() => {
    volToastTimer = null;
    if (volToastHost) volToastHost.style.display = "none";
  }, 1400);
}

function showVolumeToast(percent) {
  showCornerToast(`Volume ${percent}%`);
}

function adjustVolumeBySteps(direction) {
  const v = getPrimaryVideo();
  if (!v) return;
  if (userBaseVolume === null) {
    userBaseVolume = invertVolumeCurve(v.volume, currentSettings.exponentialVolume);
  }
  const nextLinear = stepLinearVolume(userBaseVolume, direction, currentSettings.volumeStep);
  userBaseVolume = nextLinear;
  if (v.muted && nextLinear > 0) v.muted = false;

  const mult = currentSettings.fadeTransitions
    ? computeFadeMultiplier({
        enabled: true,
        currentTime: v.currentTime,
        duration: v.duration,
        fadeSec: currentSettings.fadeDurationSec,
        isLive: detectIsLive(v),
        paused: v.paused,
      })
    : 1;
  const output = Math.max(
    0,
    Math.min(1, applyVolumeCurve(nextLinear, currentSettings.exponentialVolume) * mult)
  );
  lastAppliedFadeVol = output;
  v.volume = output;

  const slider = document.querySelector("#volume-slider");
  if (slider && "value" in slider) {
    try {
      slider.value = Math.round(nextLinear * 100);
    } catch (_) {}
  }
  const pct = Math.round(nextLinear * 100);
  ipcRenderer.send(IPC.VOLUME_STATE, { percent: pct });
  showVolumeToast(pct);
}

function checkSkipDisliked() {
  const bl = currentSettings.blocklist || { artists: [], tracks: [] };
  const hasBlocklist =
    (Array.isArray(bl.artists) && bl.artists.length > 0) ||
    (Array.isArray(bl.tracks) && bl.tracks.length > 0);
  if (!currentSettings.skipDisliked && !hasBlocklist) return;
  const vid = lastKnownVideoId || extractVideoIdFromUrl(window.location.href);
  if (!vid) return;
  if (vid !== lastObservedVideoIdForSkip) {
    lastObservedVideoIdForSkip = vid;
    lastTrackChangedAt = Date.now();
    return;
  }
  if (vid === lastSkippedDislikedId) return;
  if (Date.now() - lastTrackChangedAt < 900) return;
  const v = getPrimaryVideo();
  if (!v || v.paused || v.readyState === 0) return;

  if (hasBlocklist) {
    const st = getState();
    if (st && st.type === "STATE" && isTrackBlocked(bl, st)) {
      lastSkippedDislikedId = vid;
      showCornerToast("Blocked track skipped");
      const nextBtn = document.querySelector(".next-button, .ytp-next-button");
      if (nextBtn) nextBtn.click();
      return;
    }
  }

  if (!currentSettings.skipDisliked) return;
  const likeRenderer = document.querySelector("ytmusic-player-bar ytmusic-like-button-renderer");
  const isDisliked =
    (likeRenderer && likeRenderer.getAttribute("like-status") === "DISLIKE") ||
    Boolean(
      document.querySelector(
        'ytmusic-player-bar #button-shape-dislike button[aria-pressed="true"], ytmusic-player-bar tp-yt-paper-icon-button.dislike[aria-pressed="true"]'
      )
    );
  if (isDisliked) {
    lastSkippedDislikedId = vid;
    const nextBtn = document.querySelector(".next-button, .ytp-next-button");
    if (nextBtn) nextBtn.click();
  }
}

function checkDisableAutoplayOnLaunch() {
  if (!currentSettings.disableAutoplayOnLaunch || userInteractedSinceLoad || launchAutoplayHandled) {
    return;
  }
  if (Date.now() - pageLoadedAt > 12000) {
    launchAutoplayHandled = true;
    return;
  }
  const v = getPrimaryVideo();
  if (v && !v.paused && v.currentSrc && v.readyState > 0) {
    v.pause();
    launchAutoplayHandled = true;
    setTimeout(() => sendUpdate(true), 200);
  }
}

function emitAbLoop() {
  ipcRenderer.send(IPC.AB_LOOP_STATE, { ...abLoop });
}

function resetAbLoop() {
  if (abLoop.a !== null || abLoop.b !== null || abLoop.active) {
    abLoop = { a: null, b: null, active: false };
    abLoopTrackKey = "";
    emitAbLoop();
  }
}

function tickAbLoop() {
  const v = getPrimaryVideo();
  if (!v || !v.currentSrc) return;
  const curKey = lastKnownVideoId || lastKnownTrackKey;
  if (abLoop.a !== null && curKey && abLoopTrackKey && curKey !== abLoopTrackKey) {
    resetAbLoop();
    return;
  }
  if (shouldLoopBack(abLoop, v.currentTime, v.paused)) {
    v.currentTime = abLoop.a;
  }
}

function restoreFadeVolume() {
  const v = getPrimaryVideo();
  if (v && userBaseVolume !== null && lastAppliedFadeVol !== null) {
    const output = applyVolumeCurve(userBaseVolume, currentSettings.exponentialVolume);
    v.volume = Math.max(0, Math.min(1, output));
    lastAppliedFadeVol = currentSettings.exponentialVolume ? output : null;
  } else {
    lastAppliedFadeVol = null;
  }
}

function tickSmoothFade() {
  if (sleepFadeTimer) return;
  const v = getPrimaryVideo();
  if (!v || !v.currentSrc || v.muted) return;

  const expOn = Boolean(currentSettings.exponentialVolume);
  const fadeOn = Boolean(currentSettings.fadeTransitions);

  if (!expOn && !fadeOn) {
    if (lastAppliedFadeVol !== null) restoreFadeVolume();
    return;
  }

  // Detect user dragging the volume slider vs our own writes
  if (
    userBaseVolume === null ||
    lastAppliedFadeVol === null ||
    Math.abs(v.volume - lastAppliedFadeVol) > 0.025
  ) {
    if (v.volume > 0.04 || !fadeOn) {
      userBaseVolume = v.volume;
    }
  }
  if (userBaseVolume === null) userBaseVolume = v.volume;

  const mult = fadeOn
    ? computeFadeMultiplier({
        enabled: true,
        currentTime: v.currentTime,
        duration: v.duration,
        fadeSec: currentSettings.fadeDurationSec,
        isLive: detectIsLive(v),
        paused: v.paused,
      })
    : 1;

  const baseOutput = applyVolumeCurve(userBaseVolume, expOn);
  if (mult < 0.999 || expOn) {
    const target = Math.max(0, Math.min(1, baseOutput * mult));
    if (Math.abs(v.volume - target) > 0.002 || lastAppliedFadeVol === null) {
      lastAppliedFadeVol = target;
      v.volume = target;
    }
  } else if (lastAppliedFadeVol !== null) {
    v.volume = Math.max(0, Math.min(1, userBaseVolume));
    lastAppliedFadeVol = null;
  }
}

ipcRenderer.on(IPC.YTM_SETTINGS_CHANGED, (_ev, nextSettings) => {
  if (!nextSettings || typeof nextSettings !== "object") return;
  const prevSb = currentSettings.sponsorBlock;
  const prevCats = JSON.stringify(currentSettings.sponsorBlockCategories || []);
  const prevRyd = currentSettings.returnDislike;
  const prevFade = currentSettings.fadeTransitions;
  const prevExpVol = currentSettings.exponentialVolume;
  const prevSink = currentSettings.audioOutputDeviceId;
  const prevRate = currentSettings.playbackRate;
  const prevPitch = currentSettings.preservesPitch;
  currentSettings = nextSettings;
  if (currentSettings.playbackRate !== prevRate || currentSettings.preservesPitch !== prevPitch) {
    hotCueOverride = null;
  }
  webrtcHost.setBitrate(currentSettings.rtcBitrate);
  pushConfigToMainWorld();
  if ((prevFade && !currentSettings.fadeTransitions) || (prevExpVol && !currentSettings.exponentialVolume)) {
    restoreFadeVolume();
  }
  applyPlaybackSpeed();
  if (currentSettings.audioOutputDeviceId !== prevSink) {
    applyAudioOutputDevice();
  }
  if (!currentSettings.sponsorBlock) {
    sbSegments = [];
    sbSkippedUuids.clear();
  } else if (
    currentSettings.sponsorBlock !== prevSb ||
    JSON.stringify(currentSettings.sponsorBlockCategories || []) !== prevCats
  ) {
    const vid = sbVideoId;
    sbVideoId = null;
    if (vid) refreshSponsorBlock(vid);
  }
  if (!currentSettings.returnDislike) {
    rydVotes = null;
    clearDislikeBadge();
  } else if (currentSettings.returnDislike !== prevRyd) {
    const vid = rydVideoId || lastKnownVideoId;
    rydVideoId = null;
    if (vid) refreshReturnDislike(vid);
  } else if (rydVotes) {
    renderDislikeBadge();
  }
});

ipcRenderer.on(IPC.AUDIO_DEVICES_GET, () => {
  refreshAudioOutputDevices();
});

ipcRenderer.on(IPC.PLAYER_COMMAND, (_ev, cmd) => {
  if (!cmd || typeof cmd.type !== "string") return;
  userInteractedSinceLoad = true;
  if (cmd.type === "PLAYPAUSE") {
    const v = getPrimaryVideo();
    if (v && v.currentSrc) {
      v.paused ? v.play().catch(() => {}) : v.pause();
    } else {
      const btn = document.querySelector("#play-pause-button, .ytp-play-button");
      if (btn) btn.click();
    }
    setTimeout(() => sendUpdate(true), 250);
  } else if (cmd.type === "PAUSE") {
    const v = getPrimaryVideo();
    if (v && !v.paused) v.pause();
    setTimeout(() => sendUpdate(true), 250);
  } else if (cmd.type === "NEXT") {
    const btn = document.querySelector(".next-button, .ytp-next-button");
    if (btn) btn.click();
    setTimeout(() => sendUpdate(true), 500);
  } else if (cmd.type === "PREV") {
    const btn = document.querySelector(".previous-button, .ytp-prev-button");
    if (btn) btn.click();
    setTimeout(() => sendUpdate(true), 500);
  } else if (cmd.type === "SEEK") {
    const v = getPrimaryVideo();
    if (v && typeof cmd.time === "number" && Number.isFinite(cmd.time) && cmd.time >= 0) {
      v.currentTime = cmd.time;
    }
    setTimeout(() => sendUpdate(true), 120);
  } else if (cmd.type === "VOLUME_DELTA") {
    adjustVolumeBySteps(Number(cmd.delta) > 0 ? 1 : -1);
  } else if (cmd.type === "MUTE_TOGGLE") {
    const v = getPrimaryVideo();
    if (v) {
      v.muted = !v.muted;
      showCornerToast(v.muted ? "Muted" : "Unmuted");
    }
  } else if (cmd.type === "LIKE") {
    const btn = document.querySelector(
      'ytmusic-player-bar ytmusic-like-button-renderer #button-shape-like button, ytmusic-player-bar ytmusic-like-button-renderer .like button, ytmusic-player-bar ytmusic-like-button-renderer [aria-label*="Like"]'
    );
    if (btn) btn.click();
  } else if (cmd.type === "DISLIKE") {
    const btn = document.querySelector(
      'ytmusic-player-bar ytmusic-like-button-renderer #button-shape-dislike button, ytmusic-player-bar ytmusic-like-button-renderer .dislike button, ytmusic-player-bar ytmusic-like-button-renderer [aria-label*="Dislike"]'
    );
    if (btn) btn.click();
  } else if (cmd.type === "SEEK_DELTA") {
    const v = getPrimaryVideo();
    const delta = Number(cmd.delta) || 0;
    if (v && Number.isFinite(v.currentTime) && delta !== 0) {
      const dur = Number.isFinite(v.duration) && v.duration > 0 ? v.duration : Infinity;
      v.currentTime = Math.max(0, Math.min(dur, v.currentTime + delta));
      showCornerToast(`${delta > 0 ? "+" : ""}${delta}s`);
    }
    setTimeout(() => sendUpdate(true), 120);
  } else if (cmd.type === "FADE_OUT_PAUSE") {
    const v = getPrimaryVideo();
    if (sleepFadeTimer) {
      clearInterval(sleepFadeTimer);
      sleepFadeTimer = null;
    }
    if (!v || v.paused) return;
    const origVol = v.volume;
    let step = 0;
    const steps = 32;
    sleepFadeTimer = setInterval(() => {
      step += 1;
      const frac = Math.max(0, 1 - step / steps);
      try {
        v.volume = Math.max(0, Math.min(1, origVol * frac));
      } catch (_) {}
      if (step >= steps) {
        clearInterval(sleepFadeTimer);
        sleepFadeTimer = null;
        v.pause();
        setTimeout(() => {
          try {
            v.volume = origVol;
            if (lastAppliedFadeVol !== null) lastAppliedFadeVol = origVol;
          } catch (_) {}
          sendUpdate(true);
        }, 120);
      }
    }, 95);
  } else if (cmd.type === "TRIGGER_HOT_CUE") {
    const v = getPrimaryVideo();
    if (v && typeof cmd.timeSec === "number" && Number.isFinite(cmd.timeSec)) {
      v.currentTime = Math.max(0, cmd.timeSec);
      const curVid = lastKnownVideoId || extractVideoIdFromUrl(window.location.href) || "";
      const cueSpeed = typeof cmd.speed === "number" && Number.isFinite(cmd.speed)
        ? clampPlaybackRate(cmd.speed)
        : clampPlaybackRate(currentSettings.playbackRate);
      const cuePitch = typeof cmd.preservesPitch === "boolean"
        ? cmd.preservesPitch
        : currentSettings.preservesPitch !== false;
      if (curVid) {
        hotCueOverride = { videoId: curVid, speed: cueSpeed, preservesPitch: cuePitch };
      }
      applyPlaybackSpeed(v);
      if (v.paused) v.play().catch(() => {});
      showCornerToast(`Cue #${cmd.slot ?? ""} (${formatTimestampMs(cmd.timeSec)})`);
      setTimeout(() => sendUpdate(true), 120);
    }
  } else if (cmd.type === "SHUFFLE") {
    const btn = document.querySelector(
      "ytmusic-player-bar .shuffle button, ytmusic-player-bar tp-yt-paper-icon-button.shuffle, ytmusic-player-bar .shuffle"
    );
    if (btn) btn.click();
    setTimeout(() => sendUpdate(true), 160);
  } else if (cmd.type === "REPEAT") {
    const btn = document.querySelector(
      "ytmusic-player-bar .repeat button, ytmusic-player-bar tp-yt-paper-icon-button.repeat, ytmusic-player-bar .repeat"
    );
    if (btn) btn.click();
    setTimeout(() => sendUpdate(true), 160);
  } else if (cmd.type === "SHOW_TOAST" && typeof cmd.text === "string" && cmd.text.trim()) {
    showCornerToast(cmd.text.trim().slice(0, 120));
  } else if (cmd.type === "FORCE_SYNC") {
    sendUpdate(true);
  }
});

ipcRenderer.on(IPC.AB_LOOP_CMD, (_ev, cmd) => {
  if (!cmd || typeof cmd.action !== "string") return;
  if (cmd.action === "clear") {
    resetAbLoop();
    return;
  }
  const v = getPrimaryVideo();
  if (!v || !Number.isFinite(v.currentTime)) return;
  const curKey = lastKnownVideoId || lastKnownTrackKey;
  if (curKey && curKey !== abLoopTrackKey) {
    abLoop = { a: null, b: null, active: false };
    abLoopTrackKey = curKey;
  } else if (!abLoopTrackKey && curKey) {
    abLoopTrackKey = curKey;
  }
  if (cmd.action === "setA") {
    abLoop = normalizeAbLoop({ a: v.currentTime, b: abLoop.b });
    emitAbLoop();
  } else if (cmd.action === "setB") {
    abLoop = normalizeAbLoop({ a: abLoop.a, b: v.currentTime });
    if (abLoop.active && v.currentTime >= abLoop.b) {
      v.currentTime = abLoop.a;
    }
    emitAbLoop();
  } else if (cmd.action === "setCustom") {
    const nextA = cmd.a !== undefined ? cmd.a : abLoop.a;
    const nextB = cmd.b !== undefined ? cmd.b : abLoop.b;
    abLoop = normalizeAbLoop({ a: nextA, b: nextB });
    if (abLoop.active && (v.currentTime < abLoop.a || v.currentTime >= abLoop.b)) {
      v.currentTime = abLoop.a;
    }
    emitAbLoop();
  }
});

function checkVideoUnavailable() {
  if (window.location.pathname !== "/watch") {
    reportedUnavailableVideoId = null;
    return;
  }
  const vid = extractVideoIdFromUrl(window.location.href);
  if (!vid || vid === reportedUnavailableVideoId) return;
  const v = getPrimaryVideo();
  if (v && v.readyState > 0) return;
  const errEl = document.querySelector(
    ".ytp-error-content-wrap-reason, yt-player-error-message-renderer"
  );
  if (!errEl) return;
  const style = window.getComputedStyle(errEl);
  if (style.display === "none" || style.visibility === "hidden") return;
  const txt = (errEl.textContent || "").trim();
  if (/video\s+(?:is\s+)?unavailable|song\s+(?:is\s+)?unavailable|not available/i.test(txt)) {
    reportedUnavailableVideoId = vid;
    ipcRenderer.send(IPC.YTM_VIDEO_UNAVAILABLE, { videoId: vid });
  }
}

function startObservers() {
  pushConfigToMainWorld();
  linkCard.attach();

  // Track genuine user interaction so Disable Autoplay on Launch never interferes afterwards
  window.addEventListener("pointerdown", (ev) => {
    if (ev.isTrusted) userInteractedSinceLoad = true;
  }, { passive: true, capture: true });
  window.addEventListener("keydown", (ev) => {
    if (!ev.isTrusted) return;
    userInteractedSinceLoad = true;
    if ((ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === "f") {
      if (playlistTools.focusFilter()) {
        ev.preventDefault();
      }
      return;
    }
    // 0-9 Hot-Cue Sampler & Pitch Pads (active only when enabled and not typing in an input)
    if (
      currentSettings.hotCuesEnabled &&
      !ev.ctrlKey &&
      !ev.metaKey &&
      !ev.altKey &&
      /^Digit[0-9]$/.test(ev.code || "")
    ) {
      const t = ev.target;
      const tag = t && t.tagName ? t.tagName.toUpperCase() : "";
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || (t && t.isContentEditable)) {
        return;
      }
      const slot = ev.code.slice(5);
      const vid = lastKnownVideoId || extractVideoIdFromUrl(window.location.href);
      const v = getPrimaryVideo();
      if (!vid || !v || !Number.isFinite(v.currentTime)) return;

      if (ev.shiftKey) {
        ev.preventDefault();
        ev.stopPropagation();
        const cue = {
          timeSec: Number(v.currentTime.toFixed(3)),
          speed: Number(clampPlaybackRate(v.playbackRate || 1).toFixed(2)),
          preservesPitch: currentSettings.preservesPitch !== false,
        };
        if (!currentSettings.hotCues || typeof currentSettings.hotCues !== "object") {
          currentSettings.hotCues = {};
        }
        currentSettings.hotCues[vid] = { ...(currentSettings.hotCues[vid] || {}), [slot]: cue };
        ipcRenderer.invoke(IPC.HOT_CUES_SET, { videoId: vid, slot, cue }).catch(() => {});
        showCornerToast(`Saved Cue #${slot} (${formatTimestampMs(cue.timeSec)})`);
      } else {
        const trackCues = currentSettings.hotCues && currentSettings.hotCues[vid];
        const cue = trackCues && trackCues[slot];
        if (cue && typeof cue.timeSec === "number") {
          ev.preventDefault();
          ev.stopPropagation();
          v.currentTime = Math.max(0, cue.timeSec);
          const cueSpeed = typeof cue.speed === "number" && Number.isFinite(cue.speed)
            ? clampPlaybackRate(cue.speed)
            : clampPlaybackRate(currentSettings.playbackRate);
          const cuePitch = typeof cue.preservesPitch === "boolean"
            ? cue.preservesPitch
            : currentSettings.preservesPitch !== false;
          hotCueOverride = { videoId: vid, speed: cueSpeed, preservesPitch: cuePitch };
          applyPlaybackSpeed(v);
          if (v.paused) v.play().catch(() => {});
          showCornerToast(`Cue #${slot} (${formatTimestampMs(cue.timeSec)})`);
        }
      }
    }
  }, { capture: true });

  // Mouse-wheel fine volume control over player bar or album artwork
  window.addEventListener("wheel", (ev) => {
    const target = ev.target;
    if (!target || typeof target.closest !== "function") return;
    if (target.closest("ytmusic-player-bar, #volume-slider, #song-image, ytmusic-player #player")) {
      ev.preventDefault();
      adjustVolumeBySteps(ev.deltaY < 0 ? 1 : -1);
    }
  }, { passive: false, capture: true });

  if (navigator.mediaDevices && typeof navigator.mediaDevices.addEventListener === "function") {
    navigator.mediaDevices.addEventListener("devicechange", () => refreshAudioOutputDevices());
  }
  refreshAudioOutputDevices();

  let hookTimer = null;
  let adObservedEl = null;
  let adClassObserver = null;
  function attachAdObserver() {
    const mp = document.getElementById("movie_player");
    if (mp === adObservedEl) return;
    if (adClassObserver) {
      try {
        adClassObserver.disconnect();
      } catch (_) {}
      adClassObserver = null;
    }
    adObservedEl = mp;
    if (mp) {
      adClassObserver = new MutationObserver(() => {
        webrtcHost.syncAdMute();
      });
      adClassObserver.observe(mp, { attributes: true, attributeFilter: ["class"] });
    }
    webrtcHost.syncAdMute();
  }

  window.addEventListener("yt-navigate-finish", () => {
    hookVideo();
    attachAdObserver();
    if (webrtcHost.hasActivePeers() && !webrtcHost.isAdMuted()) {
      webrtcHost.markTrackNeedsSwap(true);
    }
    setTimeout(() => sendUpdate(true), 400);
  });

  if (document.documentElement) {
    new MutationObserver(() => {
      if (hookTimer) return;
      hookTimer = setTimeout(() => {
        hookTimer = null;
        hookVideo();
        attachAdObserver();
        applyPlaybackSpeed();
        if (currentSettings.audioOutputDeviceId) applyAudioOutputDevice();
        dismissContinueWatchingIfPresent();
        checkVideoUnavailable();
        playlistTools.tick();
        linkCard.tick();
        if (currentSettings.returnDislike && rydVotes) renderDislikeBadge();
      }, 250);
    }).observe(document.documentElement, { childList: true, subtree: true });
  }
  hookVideo();
  attachAdObserver();
  applyPlaybackSpeed();
  if (currentSettings.audioOutputDeviceId) applyAudioOutputDevice();
  playlistTools.tick();
  linkCard.tick();
  setInterval(() => {
    dismissContinueWatchingIfPresent();
    checkVideoUnavailable();
    checkSkipDisliked();
    applyPlaybackSpeed();
    playlistTools.tick();
    linkCard.tick();
    sendUpdate(false);
  }, 1500);
  fadeInterval = setInterval(() => {
    const needAutoplayCheck =
      Boolean(currentSettings.disableAutoplayOnLaunch) && !userInteractedSinceLoad && !launchAutoplayHandled;
    const needFadeOrVol =
      Boolean(currentSettings.fadeTransitions) ||
      Boolean(currentSettings.exponentialVolume) ||
      lastAppliedFadeVol !== null;
    const needAb = Boolean(abLoop.active || abLoop.a !== null);
    if (!needAutoplayCheck && !needFadeOrVol && !needAb) return;
    if (needAutoplayCheck) checkDisableAutoplayOnLaunch();
    if (needFadeOrVol) tickSmoothFade();
    if (needAb) tickAbLoop();
  }, 100);
  abFastInterval = setInterval(() => {
    if (abLoop.active) tickAbLoop();
  }, 35);
  setTimeout(() => sendUpdate(true), 2000);
}

if (document.readyState === "loading") {
  window.addEventListener("DOMContentLoaded", startObservers, { once: true });
} else {
  startObservers();
}

window.addEventListener("pagehide", () => {
  webrtcHost.closeAll({ clearAdState: true });
  ipcRenderer.send(IPC.PIP_STATE, { active: false });
  if (pauseTimer) { clearTimeout(pauseTimer); pauseTimer = null; }
  if (durTimer) { clearTimeout(durTimer); durTimer = null; }
  if (clearTimer) { clearTimeout(clearTimer); clearTimer = null; }
  if (toastTimer) { clearTimeout(toastTimer); toastTimer = null; }
  if (volToastTimer) { clearTimeout(volToastTimer); volToastTimer = null; }
  if (fadeInterval) { clearInterval(fadeInterval); fadeInterval = null; }
  if (abFastInterval) { clearInterval(abFastInterval); abFastInterval = null; }
  if (sleepFadeTimer) { clearInterval(sleepFadeTimer); sleepFadeTimer = null; }
  playlistTools.destroy();
  restoreFadeVolume();
  if (lastSent && lastSent.type === "STATE") {
    lastSent = null;
    ipcRenderer.send(IPC.STATE_UPDATE, { type: "CLEAR" });
  }
});
