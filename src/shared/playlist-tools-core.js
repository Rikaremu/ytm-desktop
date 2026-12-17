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
    case "title_asc":
      copy.sort((a, b) => cmpStr(a.title, b.title) || a.origIndex - b.origIndex);
      break;
    case "title_desc":
      copy.sort((a, b) => cmpStr(b.title, a.title) || a.origIndex - b.origIndex);
      break;
    case "artist_asc":
      copy.sort((a, b) => cmpStr(a.artist, b.artist) || cmpStr(a.title, b.title) || a.origIndex - b.origIndex);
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

module.exports = {
  parseDurationText,
  matchesPlaylistFilter,
  sortPlaylistEntries,
};
