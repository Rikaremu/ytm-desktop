"use strict";

const DEFAULT_WIDTH = 1240;
const DEFAULT_HEIGHT = 820;
const MIN_WIDTH = 780;
const MIN_HEIGHT = 520;
const MAX_WIDTH = 7680;
const MAX_HEIGHT = 4320;
const VIDEO_ID_RE = /^[a-zA-Z0-9_-]{11}$/;

function clampZoomFactor(value) {
  const num = Number(value);
  if (!Number.isFinite(num)) return 1;
  const clamped = Math.max(0.7, Math.min(1.5, num));
  return Math.round(clamped * 10) / 10;
}

function normalizeWindowBounds(raw) {
  if (!raw || typeof raw !== "object") return null;
  const w = Math.round(Number(raw.width));
  const h = Math.round(Number(raw.height));
  if (!Number.isFinite(w) || !Number.isFinite(h)) return null;
  const width = Math.max(MIN_WIDTH, Math.min(MAX_WIDTH, w));
  const height = Math.max(MIN_HEIGHT, Math.min(MAX_HEIGHT, h));
  const x = Number.isFinite(Number(raw.x)) ? Math.round(Number(raw.x)) : null;
  const y = Number.isFinite(Number(raw.y)) ? Math.round(Number(raw.y)) : null;
  return {
    width,
    height,
    x,
    y,
    maximized: Boolean(raw.maximized),
  };
}

function fitBoundsToWorkArea(bounds, workArea) {
  const norm = normalizeWindowBounds(bounds) || {
    width: DEFAULT_WIDTH,
    height: DEFAULT_HEIGHT,
    x: null,
    y: null,
    maximized: false,
  };
  if (!workArea || typeof workArea !== "object") return norm;

  const waX = Number.isFinite(workArea.x) ? workArea.x : 0;
  const waY = Number.isFinite(workArea.y) ? workArea.y : 0;
  const waW = Number.isFinite(workArea.width) && workArea.width > 0 ? workArea.width : DEFAULT_WIDTH;
  const waH = Number.isFinite(workArea.height) && workArea.height > 0 ? workArea.height : DEFAULT_HEIGHT;

  const width = Math.min(norm.width, Math.max(MIN_WIDTH, waW));
  const height = Math.min(norm.height, Math.max(MIN_HEIGHT, waH));

  let x = norm.x;
  let y = norm.y;
  if (x !== null && y !== null) {
    const minX = waX - Math.floor(width * 0.5);
    const maxX = waX + waW - Math.min(width, 200);
    const minY = waY;
    const maxY = waY + waH - 80;
    if (x < minX || x > maxX || y < minY || y > maxY) {
      x = waX + Math.max(0, Math.floor((waW - width) / 2));
      y = waY + Math.max(0, Math.floor((waH - height) / 2));
    }
  }

  return {
    width,
    height,
    x,
    y,
    maximized: norm.maximized,
  };
}

function formatWindowTitle(state) {
  const base = "YTM Desktop by Rika";
  if (!state || state.type !== "STATE" || state.paused || !state.title) return base;
  const title = String(state.title).trim().slice(0, 80);
  const artist = state.artist ? String(state.artist).trim().slice(0, 60) : "";
  if (!title) return base;
  return artist ? `${title} — ${artist} · ${base}` : `${title} · ${base}`;
}

function buildCleanSongUrl(videoId) {
  if (typeof videoId !== "string" || !VIDEO_ID_RE.test(videoId)) return null;
  return `https://music.youtube.com/watch?v=${videoId}`;
}

module.exports = {
  DEFAULT_WIDTH,
  DEFAULT_HEIGHT,
  MIN_WIDTH,
  MIN_HEIGHT,
  clampZoomFactor,
  normalizeWindowBounds,
  fitBoundsToWorkArea,
  formatWindowTitle,
  buildCleanSongUrl,
};
