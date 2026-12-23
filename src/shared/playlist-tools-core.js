"use strict";

function parseDurationText(raw) {
  if (typeof raw !== "string") return 0;
  const m = raw.trim().match(/^(\d+):(\d{2})(?::(\d{2}))?$/);
  if (!m) return 0;
  if (m[3] !== undefined) {
    return parseInt(m[1], 10) * 3600 + parseInt(m[2], 10) * 60 + parseInt(m[3], 10);
  }
  return parseInt(m[1], 10) * 60 + parseInt(m[2], 10);
}

function matchesPlaylistFilter(item, rawQuery) {
  if (!rawQuery || typeof rawQuery !== "string") return true;
  const q = rawQuery.trim().toLowerCase();
  if (!q) return true;
  const hay = `${(item && item.title) || ""} ${(item && item.artist) || ""} ${(item && item.album) || ""}`.toLowerCase();
  const terms = q.split(/\s+/).filter(Boolean);
  return terms.every((t) => hay.includes(t));
}

function sortPlaylistEntries(items, mode) {
  if (!Array.isArray(items)) return [];
  const copy = [...items];
  const cmpStr = (a, b) =>
    String(a || "").localeCompare(String(b || ""), undefined, { sensitivity: "base" });

  switch (mode) {
    case "reverse":
      copy.sort((a, b) => (b.origIndex || 0) - (a.origIndex || 0));
      break;
    case "most_played":
      copy.sort(
        (a, b) =>
          (b.playCount || 0) - (a.playCount || 0) ||
          (b.lastPlayedAt || 0) - (a.lastPlayedAt || 0) ||
          (a.origIndex || 0) - (b.origIndex || 0)
      );
      break;
    case "least_played":
      copy.sort(
        (a, b) =>
          (a.playCount || 0) - (b.playCount || 0) ||
          (a.lastPlayedAt || 0) - (b.lastPlayedAt || 0) ||
          (a.origIndex || 0) - (b.origIndex || 0)
      );
      break;
    case "recently_played":
      copy.sort(
        (a, b) =>
          (b.lastPlayedAt || 0) - (a.lastPlayedAt || 0) ||
          (b.playCount || 0) - (a.playCount || 0) ||
          (a.origIndex || 0) - (b.origIndex || 0)
      );
      break;
    case "title_asc":
      copy.sort((a, b) => cmpStr(a.title, b.title) || a.origIndex - b.origIndex);
      break;
    case "title_desc":
      copy.sort((a, b) => cmpStr(b.title, a.title) || a.origIndex - b.origIndex);
      break;
    case "artist_asc":
      copy.sort((a, b) => cmpStr(a.artist, b.artist) || cmpStr(a.title, b.title) || a.origIndex - b.origIndex);
      break;
    case "artist_desc":
      copy.sort((a, b) => cmpStr(b.artist, a.artist) || cmpStr(a.title, b.title) || a.origIndex - b.origIndex);
      break;
    case "dur_asc":
      copy.sort((a, b) => (a.durationSec || 0) - (b.durationSec || 0) || a.origIndex - b.origIndex);
      break;
    case "dur_desc":
      copy.sort((a, b) => (b.durationSec || 0) - (a.durationSec || 0) || a.origIndex - b.origIndex);
      break;
    default:
      copy.sort((a, b) => (a.origIndex || 0) - (b.origIndex || 0));
      break;
  }
  return copy;
}

// True unbiased Fisher-Yates shuffle
function fisherYatesShuffle(items, rng = Math.random) {
  if (!Array.isArray(items)) return [];
  const out = [...items];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    const tmp = out[i];
    out[i] = out[j];
    out[j] = tmp;
  }
  return out;
}

// Identifies duplicate playlist rows by videoId (preferred) or normalized title+artist
function findPlaylistDuplicates(items) {
  const seenVid = new Set();
  const seenTa = new Set();
  const duplicateIndices = new Set();
  if (!Array.isArray(items)) return { duplicateIndices, duplicateCount: 0 };

  for (let i = 0; i < items.length; i++) {
    const it = items[i];
    if (!it) continue;
    const vid = typeof it.videoId === "string" && /^[a-zA-Z0-9_-]{11}$/.test(it.videoId) ? it.videoId : "";
    const normTitle = String(it.title || "").trim().toLowerCase();
    const normArtist = String(it.artist || "").trim().toLowerCase();
    const taKey = normTitle ? `${normTitle}::${normArtist}` : "";
    if (!vid && !taKey) continue;

    const dupByVid = Boolean(vid && seenVid.has(vid));
    const dupByTa = Boolean(taKey && seenTa.has(taKey));
    if (dupByVid || dupByTa) {
      duplicateIndices.add(i);
    }
    if (vid) seenVid.add(vid);
    if (taKey) seenTa.add(taKey);
  }
  return { duplicateIndices, duplicateCount: duplicateIndices.size };
}

module.exports = {
  parseDurationText,
  matchesPlaylistFilter,
  sortPlaylistEntries,
  fisherYatesShuffle,
  findPlaylistDuplicates,
};
