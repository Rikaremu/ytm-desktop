"use strict";

const MAX_IMPORT_TRACKS = 200;

function parseCsvRows(text) {
  const rows = [];
  let row = [];
  let field = "";
  let inQuotes = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ",") {
      row.push(field.trim());
      field = "";
    } else if (ch === "\r" || ch === "\n") {
      if (ch === "\r" && text[i + 1] === "\n") i++;
      row.push(field.trim());
      if (row.some((cell) => cell.length > 0)) rows.push(row);
      row = [];
      field = "";
    } else {
      field += ch;
    }
  }
  if (field.length > 0 || row.length > 0) {
    row.push(field.trim());
    if (row.some((cell) => cell.length > 0)) rows.push(row);
  }
  return rows;
}

function findHeaderIndex(headers, patterns) {
  for (const pat of patterns) {
    const idx = headers.findIndex((h) => pat.test(h));
    if (idx !== -1) return idx;
  }
  return -1;
}

function parseTrackList(rawText) {
  if (typeof rawText !== "string") return { format: "empty", tracks: [] };
  const cleaned = rawText.replace(/^\uFEFF/, "").trim();
  if (!cleaned) return { format: "empty", tracks: [] };

  const lines = cleaned.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  if (lines.length === 0) return { format: "empty", tracks: [] };

  // Detect CSV (Exportify / Spotify / generic CSV with header row)
  const firstRow = parseCsvRows(lines[0])[0] || [];
  if (firstRow.length >= 2) {
    const lowerHeaders = firstRow.map((h) => h.toLowerCase().trim());
    const titleIdx = findHeaderIndex(lowerHeaders, [
      /^track\s*name$/,
      /^song(\s*name)?$/,
      /^title$/,
      /^name$/,
    ]);
    const artistIdx = findHeaderIndex(lowerHeaders, [
      /^artist\s*name(\(s\)|s)?$/,
      /^artists?$/,
      /^author$/,
    ]);
    const albumIdx = findHeaderIndex(lowerHeaders, [/^album(\s*name)?$/]);

    if (titleIdx !== -1) {
      const allRows = parseCsvRows(cleaned);
      const tracks = [];
      for (let i = 1; i < allRows.length && tracks.length < MAX_IMPORT_TRACKS; i++) {
        const r = allRows[i];
        const title = (r[titleIdx] || "").trim();
        if (!title) continue;
        const artist = artistIdx !== -1 ? (r[artistIdx] || "").replace(/;/g, ", ").trim() : "";
        const album = albumIdx !== -1 ? (r[albumIdx] || "").trim() : "";
        const query = artist ? `${artist} - ${title}` : title;
        tracks.push({ title, artist, album, query });
      }
      return { format: "csv", tracks };
    }
  }

  // Fallback: M3U (#EXTINF:123,Artist - Title) or plain text ("Artist - Title" or song title)
  const tracks = [];
  for (const line of lines) {
    if (tracks.length >= MAX_IMPORT_TRACKS) break;
    if (/^#EXTM3U/i.test(line)) continue;
    let entry = line;
    if (/^#EXTINF:/i.test(line)) {
      const comma = line.indexOf(",");
      if (comma === -1) continue;
      entry = line.slice(comma + 1).trim();
    } else if (line.startsWith("#")) {
      continue;
    }
    if (!entry) continue;
    const sep = entry.match(/^(.+?)\s+[-–—]\s+(.+)$/);
    if (sep) {
      const artist = sep[1].trim();
      const title = sep[2].trim();
      tracks.push({ title, artist, album: "", query: `${artist} - ${title}` });
    } else {
      tracks.push({ title: entry, artist: "", album: "", query: entry });
    }
  }
  return { format: "text", tracks };
}

function buildWatchVideosUrl(videoIds) {
  if (!Array.isArray(videoIds)) return null;
  const clean = videoIds
    .filter((id) => typeof id === "string" && /^[a-zA-Z0-9_-]{11}$/.test(id))
    .slice(0, 50);
  if (clean.length === 0) return null;
  return `https://www.youtube.com/watch_videos?video_ids=${clean.join(",")}`;
}

module.exports = {
  MAX_IMPORT_TRACKS,
  parseCsvRows,
  parseTrackList,
  buildWatchVideosUrl,
};
