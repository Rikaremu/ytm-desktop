"use strict";

const MAX_BLOCKLIST_ITEMS = 200;

function normalizeBlocklist(raw) {
  const src = raw && typeof raw === "object" ? raw : {};
  const cleanArr = (arr) => {
    if (!Array.isArray(arr)) return [];
    const seen = new Set();
    const out = [];
    for (const item of arr) {
      const s = typeof item === "string" ? item.trim().slice(0, 120) : "";
      if (!s) continue;
      const key = s.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(s);
      if (out.length >= MAX_BLOCKLIST_ITEMS) break;
    }
    return out;
  };
  return {
    artists: cleanArr(src.artists),
    tracks: cleanArr(src.tracks),
  };
}

function isTrackBlocked(blocklist, { title = "", artist = "", videoId = "" } = {}) {
  if (!blocklist || typeof blocklist !== "object") return false;
  const artists = Array.isArray(blocklist.artists) ? blocklist.artists : [];
  const tracks = Array.isArray(blocklist.tracks) ? blocklist.tracks : [];
  if (artists.length === 0 && tracks.length === 0) return false;

  const cleanArtist = String(artist || "").trim().toLowerCase();
  const cleanTitle = String(title || "").trim().toLowerCase();
  const cleanVid = String(videoId || "").trim();

  if (cleanArtist) {
    // Match exact artist or artist part in collaborations ("Artist A, Artist B" / "Artist A & Artist B")
    const parts = cleanArtist.split(/\s*(?:,|&|feat\.?|ft\.?|×|x)\s*/i).filter(Boolean);
    for (const blocked of artists) {
      const b = blocked.toLowerCase();
      if (cleanArtist === b || parts.includes(b)) return true;
    }
  }

  for (const blocked of tracks) {
    const b = blocked.toLowerCase();
    if (cleanVid && blocked === cleanVid) return true;
    if (cleanTitle && cleanTitle === b) return true;
  }

  return false;
}

module.exports = {
  MAX_BLOCKLIST_ITEMS,
  normalizeBlocklist,
  isTrackBlocked,
};
