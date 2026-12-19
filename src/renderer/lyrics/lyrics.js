"use strict";

const lyricsTitle = document.getElementById("lyrics-title");
const lyricsArtist = document.getElementById("lyrics-artist");
const lyricsBadge = document.getElementById("lyrics-badge");
const lyricsBody = document.getElementById("lyrics-body");
const lyricsEmpty = document.getElementById("lyrics-empty");
const lyricsLinesEl = document.getElementById("lyrics-lines");
const lyricsPlainEl = document.getElementById("lyrics-plain");
const ftrHint = document.getElementById("ftr-hint");
const offsetControls = document.getElementById("offset-controls");
const btnOffsetMinus = document.getElementById("btn-offset-minus");
const btnOffsetReset = document.getElementById("btn-offset-reset");
const btnOffsetPlus = document.getElementById("btn-offset-plus");

document.getElementById("btn-close-lyrics").addEventListener("click", () => {
  window.lyricsApi.close();
});

const MAX_OFFSET_SEC = 15;
const OFFSET_STEP_SEC = 0.5;

let latestState = null;
let latestStateAt = 0;
let currentTrackKey = "";
let loadedBaseKey = "";
let loadedSynced = false;
let lyricOffsetSec = 0;
let syncedLines = [];
let lineButtons = [];
let activeIdx = -1;
let userScrolledUntil = 0;

function renderOffsetBadge() {
  const sign = lyricOffsetSec > 0 ? "+" : "";
  btnOffsetReset.textContent = `${sign}${lyricOffsetSec.toFixed(1)}s`;
  btnOffsetReset.classList.toggle("active", Math.abs(lyricOffsetSec) > 0.01);
}

function setLyricOffset(nextSec) {
  const clamped = Math.max(-MAX_OFFSET_SEC, Math.min(MAX_OFFSET_SEC, Math.round(nextSec * 2) / 2));
  lyricOffsetSec = Object.is(clamped, -0) ? 0 : clamped;
  renderOffsetBadge();
  tickHighlight(true);
}

btnOffsetMinus.addEventListener("click", () => setLyricOffset(lyricOffsetSec - OFFSET_STEP_SEC));
btnOffsetPlus.addEventListener("click", () => setLyricOffset(lyricOffsetSec + OFFSET_STEP_SEC));
btnOffsetReset.addEventListener("click", () => setLyricOffset(0));

lyricsBody.addEventListener("wheel", () => {
  userScrolledUntil = Date.now() + 4500;
}, { passive: true });

function liveCurrentTime() {
  if (!latestState) return 0;
  if (latestState.paused || latestState.isLive) return latestState.currentTime || 0;
  const rate = Number(latestState.playbackRate) || 1;
  const elapsed = (Date.now() - latestStateAt) / 1000;
  const cur = (latestState.currentTime || 0) + elapsed * rate;
  return latestState.duration > 0 ? Math.min(cur, latestState.duration) : cur;
}

function showMessage(msg) {
  syncedLines = [];
  lineButtons = [];
  activeIdx = -1;
  lyricsBadge.classList.add("hidden");
  lyricsLinesEl.classList.add("hidden");
  lyricsPlainEl.classList.add("hidden");
  offsetControls.classList.add("hidden");
  lyricsEmpty.textContent = msg;
  lyricsEmpty.classList.remove("hidden");
  ftrHint.textContent = "";
}

function renderSyncedLines(lines) {
  syncedLines = lines;
  lineButtons = [];
  activeIdx = -1;
  lyricsLinesEl.textContent = "";

  lines.forEach((line) => {
    const btn = document.createElement("button");
    btn.className = "lyric-line";
    btn.textContent = line.text;
    btn.addEventListener("click", () => {
      userScrolledUntil = 0;
      window.lyricsApi.seekTo(Math.max(0, line.timeSec - lyricOffsetSec));
    });
    lyricsLinesEl.appendChild(btn);
    lineButtons.push(btn);
  });

  lyricsBadge.textContent = "Synced";
  lyricsBadge.className = "badge";
  lyricsEmpty.classList.add("hidden");
  lyricsPlainEl.classList.add("hidden");
  lyricsLinesEl.classList.remove("hidden");
  offsetControls.classList.remove("hidden");
  renderOffsetBadge();
  ftrHint.textContent = "Click line to seek";
  lyricsBody.scrollTop = 0;
  tickHighlight(true);
}

function renderPlainLyrics(text) {
  syncedLines = [];
  lineButtons = [];
  activeIdx = -1;
  lyricsPlainEl.textContent = text;
  lyricsBadge.textContent = "Plain";
  lyricsBadge.className = "badge plain-badge";
  lyricsEmpty.classList.add("hidden");
  lyricsLinesEl.classList.add("hidden");
  offsetControls.classList.add("hidden");
  lyricsPlainEl.classList.remove("hidden");
  ftrHint.textContent = "Unsynced lyrics";
  lyricsBody.scrollTop = 0;
}

function tickHighlight(forceScroll = false) {
  if (syncedLines.length === 0 || !latestState) return;
  const adjustedTime = Math.max(0, liveCurrentTime() + lyricOffsetSec);
  const nextIdx = window.lyricsApi.findActiveLineIndex(syncedLines, adjustedTime);
  if (nextIdx === activeIdx && !forceScroll) return;

  activeIdx = nextIdx;
  for (let i = 0; i < lineButtons.length; i++) {
    const btn = lineButtons[i];
    btn.classList.toggle("active", i === activeIdx);
    btn.classList.toggle("past", activeIdx >= 0 && i < activeIdx);
  }

  if (activeIdx >= 0 && lineButtons[activeIdx] && (forceScroll || Date.now() > userScrolledUntil)) {
    lineButtons[activeIdx].scrollIntoView({ behavior: forceScroll ? "auto" : "smooth", block: "center" });
  }
}

async function loadLyricsForTrack(state) {
  const durBucket = state.duration > 0 ? Math.round(state.duration) : 0;
  const baseKey = `${state.videoId || ""}::${state.title || ""}::${state.artist || ""}`;
  const key = `${baseKey}::${durBucket}`;
  if (key === currentTrackKey) return;
  if (loadedSynced && loadedBaseKey === baseKey) return;

  const trackChanged = baseKey !== loadedBaseKey;
  currentTrackKey = key;
  loadedBaseKey = baseKey;
  loadedSynced = false;
  if (trackChanged) {
    lyricOffsetSec = 0;
    renderOffsetBadge();
  }

  lyricsTitle.textContent = state.title || "Untitled";
  lyricsArtist.textContent = state.artist || "YouTube Music";

  if (state.isLive) {
    showMessage("Synced lyrics are not available for livestreams.");
    return;
  }

  showMessage("Searching LRCLIB for lyrics…");
  const res = await window.lyricsApi
    .getLyrics({
      title: state.title,
      artist: state.artist,
      duration: state.duration,
    })
    .catch(() => null);

  if (currentTrackKey !== key) return;
  if (!res || !res.found) {
    showMessage("No lyrics found for this track on LRCLIB.");
    return;
  }
  if (res.instrumental) {
    showMessage("Instrumental track — no lyrics.");
    return;
  }
  if (res.synced && Array.isArray(res.lines) && res.lines.length > 0) {
    loadedSynced = true;
    renderSyncedLines(res.lines);
  } else if (res.plain) {
    renderPlainLyrics(res.plain);
  } else {
    showMessage("No lyrics found for this track on LRCLIB.");
  }
}

window.lyricsApi.onState((state) => {
  latestState = state;
  latestStateAt = Date.now();
  if (!state || !state.title) {
    currentTrackKey = "";
    loadedBaseKey = "";
    loadedSynced = false;
    lyricOffsetSec = 0;
    lyricsTitle.textContent = "Nothing playing";
    lyricsArtist.textContent = "Play a track to load synced lyrics";
    showMessage("Play a song on YouTube Music to see live karaoke lyrics here.");
    return;
  }
  loadLyricsForTrack(state);
  tickHighlight(false);
});

setInterval(() => tickHighlight(false), 150);
