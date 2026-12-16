"use strict";

const lyricsTitle = document.getElementById("lyrics-title");
const lyricsArtist = document.getElementById("lyrics-artist");
const lyricsBadge = document.getElementById("lyrics-badge");
const lyricsBody = document.getElementById("lyrics-body");
const lyricsEmpty = document.getElementById("lyrics-empty");
const lyricsLinesEl = document.getElementById("lyrics-lines");
const lyricsPlainEl = document.getElementById("lyrics-plain");
const ftrHint = document.getElementById("ftr-hint");

document.getElementById("btn-close-lyrics").addEventListener("click", () => {
  window.lyricsApi.close();
});

let latestState = null;
let latestStateAt = 0;
let currentTrackKey = "";
let syncedLines = [];
let lineButtons = [];
let activeIdx = -1;
let userScrolledUntil = 0;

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
      window.lyricsApi.seekTo(line.timeSec);
    });
    lyricsLinesEl.appendChild(btn);
    lineButtons.push(btn);
  });

  lyricsBadge.textContent = "Synced";
  lyricsBadge.className = "badge";
  lyricsEmpty.classList.add("hidden");
  lyricsPlainEl.classList.add("hidden");
  lyricsLinesEl.classList.remove("hidden");
  ftrHint.textContent = "Click any synced line to seek";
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
  lyricsPlainEl.classList.remove("hidden");
  ftrHint.textContent = "Unsynced lyrics";
  lyricsBody.scrollTop = 0;
}

function tickHighlight(forceScroll = false) {
  if (syncedLines.length === 0 || !latestState) return;
  const nextIdx = window.lyricsApi.findActiveLineIndex(syncedLines, liveCurrentTime());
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
  const key = `${state.videoId || ""}::${state.title || ""}::${state.artist || ""}`;
  if (key === currentTrackKey) return;
  currentTrackKey = key;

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
    lyricsTitle.textContent = "Nothing playing";
    lyricsArtist.textContent = "Play a track to load synced lyrics";
    showMessage("Play a song on YouTube Music to see live karaoke lyrics here.");
    return;
  }
  loadLyricsForTrack(state);
  tickHighlight(false);
});

setInterval(() => tickHighlight(false), 150);
