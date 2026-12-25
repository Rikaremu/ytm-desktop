"use strict";

// Prevent drag-and-drop file/link navigation inside privileged Lyrics drawer
window.addEventListener("dragover", (ev) => ev.preventDefault());
window.addEventListener("drop", (ev) => ev.preventDefault());

const lyricsTitle = document.getElementById("lyrics-title");
const lyricsArtist = document.getElementById("lyrics-artist");
const lyricsBadge = document.getElementById("lyrics-badge");
const lyricsBody = document.getElementById("lyrics-body");
const lyricsEmpty = document.getElementById("lyrics-empty");
const lyricsLinesEl = document.getElementById("lyrics-lines");
const lyricsPlainEl = document.getElementById("lyrics-plain");
const ftrSource = document.getElementById("ftr-source");
const ftrHint = document.getElementById("ftr-hint");
const offsetControls = document.getElementById("offset-controls");
const btnOffsetMinus = document.getElementById("btn-offset-minus");
const btnOffsetReset = document.getElementById("btn-offset-reset");
const btnOffsetPlus = document.getElementById("btn-offset-plus");
const btnRomanize = document.getElementById("btn-romanize");
const btnCopyLyrics = document.getElementById("btn-copy-lyrics");

document.getElementById("btn-close-lyrics").addEventListener("click", () => {
  window.lyricsApi.close();
});

window.addEventListener("keydown", (ev) => {
  if (ev.key === "Escape") {
    ev.preventDefault();
    window.lyricsApi.close();
  }
});

const MAX_OFFSET_SEC = 15;
const OFFSET_STEP_SEC = 0.5;

let latestState = null;
let currentTrackKey = "";
let loadedBaseKey = "";
let loadedSynced = false;
let lyricOffsetSec = 0;
let syncedLines = [];
let plainLyricsText = "";
let lineButtons = [];
let activeIdx = -1;
let userScrolledUntil = 0;
let drawerVisible = false;
let tickTimer = null;
let romanizeEnabled = false;

function stopTick() {
  if (tickTimer) {
    clearInterval(tickTimer);
    tickTimer = null;
  }
}

function syncTickLifecycle() {
  const shouldRun = Boolean(drawerVisible && !document.hidden && syncedLines.length > 0 && latestState && !latestState.paused);
  if (shouldRun && !tickTimer) {
    tickTimer = setInterval(() => tickHighlight(false), 150);
  } else if (!shouldRun && tickTimer) {
    stopTick();
  }
}

document.addEventListener("visibilitychange", syncTickLifecycle);

btnRomanize.addEventListener("click", () => {
  romanizeEnabled = !romanizeEnabled;
  btnRomanize.classList.toggle("active", romanizeEnabled);
  window.lyricsApi.updateSettings({ lyricsRomanize: romanizeEnabled }).catch(() => {});
  if (syncedLines.length > 0) renderSyncedLines(syncedLines);
  else if (plainLyricsText) renderPlainLyrics(plainLyricsText);
});

btnCopyLyrics.addEventListener("click", async () => {
  const text =
    syncedLines.length > 0
      ? syncedLines.map((l) => l.text).join("\n")
      : plainLyricsText;
  if (!text) return;
  const ok = await window.lyricsApi.copyText(text).catch(() => false);
  if (!ok) return;
  btnCopyLyrics.textContent = "Copied!";
  setTimeout(() => { btnCopyLyrics.textContent = "Copy"; }, 1300);
});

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
  return window.lyricsApi.getLiveTime(performance.now());
}

function setFooterSource(source, credit) {
  if (!ftrSource) return;
  const cleanCredit = typeof credit === "string" ? credit.replace(/\s+/g, " ").trim() : "";
  if (source === "YouTube Music") {
    ftrSource.textContent = cleanCredit ? `YTM · ${cleanCredit}` : "YouTube Music";
  } else if (source === "LRCLIB") {
    ftrSource.textContent = "Powered by LRCLIB";
  } else {
    ftrSource.textContent = "LRCLIB + YTM";
  }
  ftrSource.title = ftrSource.textContent;
}

function showMessage(msg) {
  syncedLines = [];
  plainLyricsText = "";
  lineButtons = [];
  activeIdx = -1;
  lyricsBadge.classList.add("hidden");
  btnRomanize.classList.add("hidden");
  btnCopyLyrics.classList.add("hidden");
  lyricsLinesEl.classList.add("hidden");
  lyricsPlainEl.classList.add("hidden");
  offsetControls.classList.add("hidden");
  lyricsEmpty.textContent = msg;
  lyricsEmpty.classList.remove("hidden");
  ftrHint.textContent = "";
  setFooterSource("");
  syncTickLifecycle();
}

function renderSyncedLines(lines) {
  syncedLines = lines;
  plainLyricsText = "";
  lineButtons = [];
  activeIdx = -1;
  lyricsLinesEl.textContent = "";

  const canRom = lines.some((l) => window.lyricsApi.hasRomanizableScript(l.text));
  btnRomanize.classList.toggle("hidden", !canRom);
  btnRomanize.classList.toggle("active", romanizeEnabled);

  lines.forEach((line) => {
    const btn = document.createElement("button");
    btn.className = "lyric-line";
    const main = document.createElement("div");
    main.textContent = line.text;
    btn.appendChild(main);
    if (romanizeEnabled && window.lyricsApi.hasRomanizableScript(line.text)) {
      const romText = window.lyricsApi.romanizeLine(line.text);
      if (romText && romText !== line.text) {
        const rom = document.createElement("div");
        rom.className = "lyric-romaji";
        rom.textContent = romText;
        btn.appendChild(rom);
      }
    }
    btn.addEventListener("click", () => {
      userScrolledUntil = 0;
      window.lyricsApi.seekTo(Math.max(0, line.timeSec - lyricOffsetSec));
    });
    lyricsLinesEl.appendChild(btn);
    lineButtons.push(btn);
  });

  lyricsBadge.textContent = "Synced";
  lyricsBadge.className = "badge";
  btnCopyLyrics.classList.remove("hidden");
  lyricsEmpty.classList.add("hidden");
  lyricsPlainEl.classList.add("hidden");
  lyricsLinesEl.classList.remove("hidden");
  offsetControls.classList.remove("hidden");
  renderOffsetBadge();
  ftrHint.textContent = "Click line to seek";
  lyricsBody.scrollTop = 0;
  tickHighlight(true);
  syncTickLifecycle();
}

function renderPlainLyrics(text) {
  syncedLines = [];
  plainLyricsText = text;
  lineButtons = [];
  activeIdx = -1;
  const canRom = window.lyricsApi.hasRomanizableScript(text);
  btnRomanize.classList.toggle("hidden", !canRom);
  btnRomanize.classList.toggle("active", romanizeEnabled);
  if (romanizeEnabled && canRom) {
    const out = [];
    for (const rawLine of String(text || "").split(/\r?\n/)) {
      out.push(rawLine);
      if (window.lyricsApi.hasRomanizableScript(rawLine)) {
        const rom = window.lyricsApi.romanizeLine(rawLine);
        if (rom && rom !== rawLine) out.push(`  ${rom}`);
      }
    }
    lyricsPlainEl.textContent = out.join("\n");
  } else {
    lyricsPlainEl.textContent = text;
  }
  lyricsBadge.textContent = "Plain";
  lyricsBadge.className = "badge plain-badge";
  btnCopyLyrics.classList.remove("hidden");
  lyricsEmpty.classList.add("hidden");
  lyricsLinesEl.classList.add("hidden");
  offsetControls.classList.add("hidden");
  lyricsPlainEl.classList.remove("hidden");
  ftrHint.textContent = "Unsynced lyrics";
  lyricsBody.scrollTop = 0;
  syncTickLifecycle();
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

  showMessage("Searching for lyrics…");
  const res = await window.lyricsApi
    .getLyrics({
      videoId: state.videoId,
      title: state.title,
      artist: state.artist,
      duration: state.duration,
    })
    .catch(() => null);

  if (currentTrackKey !== key) return;
  if (!res || !res.found) {
    showMessage("No lyrics found for this track.");
    return;
  }
  if (res.instrumental) {
    showMessage("Instrumental track — no lyrics.");
    setFooterSource(res.source, res.credit);
    return;
  }
  if (res.synced && Array.isArray(res.lines) && res.lines.length > 0) {
    loadedSynced = true;
    renderSyncedLines(res.lines);
    setFooterSource(res.source, res.credit);
  } else if (res.plain) {
    renderPlainLyrics(res.plain);
    setFooterSource(res.source, res.credit);
  } else {
    showMessage("No lyrics found for this track.");
  }
}

window.lyricsApi.onState((state) => {
  latestState = state;
  if (!state || !state.title) {
    window.lyricsApi.resetProgress();
    currentTrackKey = "";
    loadedBaseKey = "";
    loadedSynced = false;
    lyricOffsetSec = 0;
    lyricsTitle.textContent = "Nothing playing";
    lyricsArtist.textContent = "Play a track to load synced lyrics";
    showMessage("Play a song on YouTube Music to see live karaoke lyrics here.");
    return;
  }
  window.lyricsApi.syncProgress(state, performance.now(), Date.now());
  if (drawerVisible) {
    loadLyricsForTrack(state);
    tickHighlight(false);
  }
  syncTickLifecycle();
});

window.lyricsApi.onModeChange(({ lyricsOpen }) => {
  drawerVisible = Boolean(lyricsOpen);
  if (drawerVisible) {
    if (latestState && latestState.title) loadLyricsForTrack(latestState);
    tickHighlight(true);
  }
  syncTickLifecycle();
});

window.lyricsApi.onThemeAccentChanged((pal) => {
  const accent = pal && pal.accent ? pal.accent : "";
  document.documentElement.style.setProperty("--lyrics-accent", accent || "#ff3333");
});

function applyRomanizeSetting(s) {
  const next = Boolean(s && s.lyricsRomanize);
  if (next === romanizeEnabled) return;
  romanizeEnabled = next;
  btnRomanize.classList.toggle("active", romanizeEnabled);
  if (syncedLines.length > 0) renderSyncedLines(syncedLines);
  else if (plainLyricsText) renderPlainLyrics(plainLyricsText);
}

window.lyricsApi.onSettingsChanged(applyRomanizeSetting);
window.lyricsApi.getSettings().then(applyRomanizeSetting).catch(() => {});
