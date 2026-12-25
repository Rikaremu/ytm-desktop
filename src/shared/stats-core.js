"use strict";

const MAX_TRACKS = 2000;
const MAX_ARTISTS = 500;
const VID_RE = /^[a-zA-Z0-9_-]{11}$/;
const UNSAFE_MAP_KEYS = new Set(["__proto__", "constructor", "prototype"]);

function isSafeMapKey(k) {
  return typeof k === "string" && k.length > 0 && !UNSAFE_MAP_KEYS.has(k);
}

function ownGet(obj, key) {
  return obj && isSafeMapKey(key) && Object.prototype.hasOwnProperty.call(obj, key)
    ? obj[key]
    : undefined;
}

function createEmptyStats() {
  return {
    version: 1,
    totalPlays: 0,
    totalListenSec: 0,
    tracks: Object.create(null),
    artists: Object.create(null),
  };
}

function makeTrackStatKey(videoId, title, artist) {
  if (typeof videoId === "string" && VID_RE.test(videoId)) return `vid:${videoId}`;
  const t = String(title || "").trim().toLowerCase();
  const a = String(artist || "").trim().toLowerCase();
  if (!t) return "";
  return `ta:${t}::${a}`;
}

function normalizeStats(raw) {
  const base = createEmptyStats();
  if (!raw || typeof raw !== "object") return base;
  base.totalPlays = Math.max(0, Math.floor(Number(raw.totalPlays) || 0));
  base.totalListenSec = Math.max(0, Math.floor(Number(raw.totalListenSec) || 0));
  if (raw.tracks && typeof raw.tracks === "object" && !Array.isArray(raw.tracks)) {
    for (const [k, v] of Object.entries(raw.tracks).slice(0, MAX_TRACKS)) {
      if (!isSafeMapKey(k) || !v || typeof v !== "object") continue;
      base.tracks[k] = {
        videoId: typeof v.videoId === "string" && VID_RE.test(v.videoId) ? v.videoId : "",
        title: String(v.title || "").slice(0, 140),
        artist: String(v.artist || "").slice(0, 100),
        artworkUrl: typeof v.artworkUrl === "string" ? v.artworkUrl.slice(0, 512) : "",
        playCount: Math.max(0, Math.floor(Number(v.playCount) || 0)),
        totalSec: Math.max(0, Math.floor(Number(v.totalSec) || 0)),
        lastPlayedAt: Math.max(0, Math.floor(Number(v.lastPlayedAt) || 0)),
      };
    }
  }
  if (raw.artists && typeof raw.artists === "object" && !Array.isArray(raw.artists)) {
    for (const [k, v] of Object.entries(raw.artists).slice(0, MAX_ARTISTS)) {
      if (!isSafeMapKey(k) || !v || typeof v !== "object") continue;
      base.artists[k] = {
        name: String(v.name || k).slice(0, 100),
        playCount: Math.max(0, Math.floor(Number(v.playCount) || 0)),
        totalSec: Math.max(0, Math.floor(Number(v.totalSec) || 0)),
        lastPlayedAt: Math.max(0, Math.floor(Number(v.lastPlayedAt) || 0)),
      };
    }
  }
  return base;
}

function pruneMapLru(mapObj, maxEntries) {
  const entries = Object.entries(mapObj);
  if (entries.length <= maxEntries) return;
  entries.sort((a, b) => (b[1].playCount || 0) - (a[1].playCount || 0) || (b[1].lastPlayedAt || 0) - (a[1].lastPlayedAt || 0));
  for (let i = maxEntries; i < entries.length; i++) {
    delete mapObj[entries[i][0]];
  }
}

function recordTrackPlay(stats, entry, nowMs = Date.now()) {
  if (!stats || !entry) return stats;
  const key = makeTrackStatKey(entry.videoId, entry.title, entry.artist);
  if (!isSafeMapKey(key)) return stats;

  const addedSec = Math.max(0, Math.min(3600, Math.floor(Number(entry.listenedSec) || 0)));
  const incPlay = entry.incrementPlay !== false ? 1 : 0;

  if (incPlay) stats.totalPlays += incPlay;
  if (addedSec) stats.totalListenSec += addedSec;

  const prev = ownGet(stats.tracks, key) || {
    videoId: "",
    title: "",
    artist: "",
    artworkUrl: "",
    playCount: 0,
    totalSec: 0,
    lastPlayedAt: 0,
  };
  stats.tracks[key] = {
    videoId: (typeof entry.videoId === "string" && VID_RE.test(entry.videoId) ? entry.videoId : prev.videoId) || "",
    title: String(entry.title || prev.title || "").trim().slice(0, 140),
    artist: String(entry.artist || prev.artist || "").trim().slice(0, 100),
    artworkUrl: typeof entry.artworkUrl === "string" && entry.artworkUrl ? entry.artworkUrl.slice(0, 512) : prev.artworkUrl,
    playCount: prev.playCount + incPlay,
    totalSec: prev.totalSec + addedSec,
    lastPlayedAt: nowMs,
  };
  pruneMapLru(stats.tracks, MAX_TRACKS);

  const artistName = String(entry.artist || "").trim();
  if (artistName) {
    const aKey = artistName.toLowerCase();
    if (isSafeMapKey(aKey)) {
      const prevA = ownGet(stats.artists, aKey) || { name: artistName.slice(0, 100), playCount: 0, totalSec: 0, lastPlayedAt: 0 };
      stats.artists[aKey] = {
        name: artistName.slice(0, 100),
        playCount: prevA.playCount + incPlay,
        totalSec: prevA.totalSec + addedSec,
        lastPlayedAt: nowMs,
      };
      pruneMapLru(stats.artists, MAX_ARTISTS);
    }
  }
  return stats;
}

function summarizeStats(stats, topN = 5) {
  const s = normalizeStats(stats);
  const trackVals = Object.values(s.tracks);
  const artistVals = Object.values(s.artists);

  const topTracks = [...trackVals]
    .filter((t) => t.playCount > 0)
    .sort((a, b) => b.playCount - a.playCount || b.totalSec - a.totalSec || b.lastPlayedAt - a.lastPlayedAt)
    .slice(0, topN);

  const topArtists = [...artistVals]
    .filter((a) => a.playCount > 0)
    .sort((a, b) => b.playCount - a.playCount || b.totalSec - a.totalSec || b.lastPlayedAt - a.lastPlayedAt)
    .slice(0, topN);

  return {
    totalPlays: s.totalPlays,
    totalListenSec: s.totalListenSec,
    uniqueTracks: trackVals.filter((t) => t.playCount > 0).length,
    uniqueArtists: artistVals.filter((a) => a.playCount > 0).length,
    topTracks,
    topArtists,
  };
}

function buildPlayLookupMap(stats) {
  const s = normalizeStats(stats);
  const byVideoId = Object.create(null);
  const byTitleArtist = Object.create(null);
  for (const t of Object.values(s.tracks)) {
    const rec = { playCount: t.playCount || 0, lastPlayedAt: t.lastPlayedAt || 0, totalSec: t.totalSec || 0 };
    if (t.videoId && isSafeMapKey(t.videoId)) byVideoId[t.videoId] = rec;
    if (t.title) {
      const ta = `${t.title.toLowerCase()}::${(t.artist || "").toLowerCase()}`;
      if (isSafeMapKey(ta)) {
        const existing = ownGet(byTitleArtist, ta);
        if (!existing || rec.playCount > existing.playCount) {
          byTitleArtist[ta] = rec;
        }
      }
    }
  }
  return { byVideoId, byTitleArtist };
}

function formatListenDuration(totalSec) {
  const sec = Math.max(0, Math.floor(Number(totalSec) || 0));
  if (sec < 60) return sec > 0 ? "< 1m" : "0m";
  const mins = Math.floor(sec / 60);
  const hrs = Math.floor(mins / 60);
  const remMins = mins % 60;
  if (hrs >= 24) {
    const days = Math.floor(hrs / 24);
    const remHrs = hrs % 24;
    return `${days}d ${remHrs}h`;
  }
  return hrs > 0 ? `${hrs}h ${remMins}m` : `${remMins}m`;
}

module.exports = {
  createEmptyStats,
  makeTrackStatKey,
  normalizeStats,
  recordTrackPlay,
  summarizeStats,
  buildPlayLookupMap,
  formatListenDuration,
};
