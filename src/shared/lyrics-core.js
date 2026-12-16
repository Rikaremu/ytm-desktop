"use strict";

const LRC_TAG_RE = /\[(\d{1,3}):(\d{2})(?:\.(\d{1,3}))?\]/g;

function parseLrc(raw) {
  if (!raw || typeof raw !== "string") return [];
  const out = [];
  const rows = raw.split(/\r?\n/);
  for (const row of rows) {
    const timestamps = [];
    LRC_TAG_RE.lastIndex = 0;
    let m;
    while ((m = LRC_TAG_RE.exec(row)) !== null) {
      const mins = parseInt(m[1], 10);
      const secs = parseInt(m[2], 10);
      const fracStr = m[3] || "0";
      const frac = parseInt(fracStr, 10) / Math.pow(10, fracStr.length);
      timestamps.push(Math.round((mins * 60 + secs + frac) * 1000) / 1000);
    }
    if (timestamps.length === 0) continue;
    const text = row.replace(LRC_TAG_RE, "").trim();
    if (!text) continue;
    for (const timeSec of timestamps) {
      out.push({ timeSec, text });
    }
  }
  out.sort((a, b) => a.timeSec - b.timeSec);
  return out;
}

function findActiveLineIndex(lines, currentTimeSec) {
  if (!Array.isArray(lines) || lines.length === 0 || !Number.isFinite(currentTimeSec)) return -1;
  let lo = 0;
  let hi = lines.length - 1;
  let best = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (lines[mid].timeSec <= currentTimeSec) {
      best = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  return best;
}

function cleanTrackTitle(raw) {
  if (!raw || typeof raw !== "string") return "";
  return raw
    .replace(
      /\s*[\(\[]\s*(?:official\s*(?:music\s*)?(?:video|audio|lyric\s*video|visualizer)|lyric\s*video|lyrics?|audio|mv|hd|4k|visualizer|live\s*performance)\s*[\)\]]/gi,
      ""
    )
    .replace(/\s*[\(\[]\s*(?:feat\.?|ft\.?)\s+[^\)\]]+[\)\]]/gi, "")
    .replace(/\s{2,}/g, " ")
    .trim();
}

module.exports = {
  parseLrc,
  findActiveLineIndex,
  cleanTrackTitle,
};
