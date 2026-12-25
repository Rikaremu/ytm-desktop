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

const YTM_LYRICS_BROWSE_ID_RE = /^MPLYt[a-zA-Z0-9_-]{4,120}$/;

function joinRunsText(field) {
  if (!field || typeof field !== "object") return "";
  if (Array.isArray(field.runs)) {
    return field.runs
      .map((r) => (r && typeof r.text === "string" ? r.text : ""))
      .join("");
  }
  return typeof field.simpleText === "string" ? field.simpleText : "";
}

function extractYtmLyricsBrowseId(nextJson) {
  const tabs =
    nextJson &&
    nextJson.contents &&
    nextJson.contents.singleColumnMusicWatchNextResultsRenderer &&
    nextJson.contents.singleColumnMusicWatchNextResultsRenderer.tabbedRenderer &&
    nextJson.contents.singleColumnMusicWatchNextResultsRenderer.tabbedRenderer
      .watchNextTabbedResultsRenderer &&
    nextJson.contents.singleColumnMusicWatchNextResultsRenderer.tabbedRenderer
      .watchNextTabbedResultsRenderer.tabs;
  if (!Array.isArray(tabs)) return null;
  for (const tab of tabs) {
    const tr = tab && tab.tabRenderer;
    if (!tr || tr.unselectable) continue;
    const bid = tr.endpoint && tr.endpoint.browseEndpoint && tr.endpoint.browseEndpoint.browseId;
    if (typeof bid === "string" && YTM_LYRICS_BROWSE_ID_RE.test(bid)) {
      return bid;
    }
  }
  return null;
}

function extractYtmLyricsFromBrowse(browseJson) {
  const sections =
    browseJson &&
    browseJson.contents &&
    browseJson.contents.sectionListRenderer &&
    browseJson.contents.sectionListRenderer.contents;
  if (!Array.isArray(sections)) return null;

  for (const item of sections) {
    if (!item || typeof item !== "object") continue;

    // 1. Timed / synced lyrics if YTM returns timedLyricsRenderer
    const timed = item.timedLyricsRenderer && item.timedLyricsRenderer.timedLyricsContent;
    if (Array.isArray(timed) && timed.length > 0) {
      const lines = [];
      for (const row of timed) {
        const text = typeof (row && row.lyricLine) === "string" ? row.lyricLine.trim() : "";
        const rawMs = row && row.cueRange && row.cueRange.startTimeMilliseconds;
        if (rawMs === null || rawMs === undefined || rawMs === "") continue;
        const ms = Number(rawMs);
        if (text && Number.isFinite(ms) && ms >= 0) {
          lines.push({ timeSec: Math.round(ms) / 1000, text });
        }
      }
      if (lines.length > 0) {
        lines.sort((a, b) => a.timeSec - b.timeSec);
        const credit = joinRunsText(item.timedLyricsRenderer.footer).trim();
        return {
          found: true,
          instrumental: false,
          synced: true,
          lines,
          plain: lines.map((l) => l.text).join("\n"),
          source: "YouTube Music",
          credit,
        };
      }
    }

    // 2. Standard YouTube Music plain lyrics shelf (musicDescriptionShelfRenderer)
    const shelf = item.musicDescriptionShelfRenderer;
    if (shelf) {
      const plain = joinRunsText(shelf.description).replace(/\r\n?/g, "\n").trim();
      if (plain) {
        const credit = joinRunsText(shelf.footer).trim();
        return {
          found: true,
          instrumental: false,
          synced: false,
          lines: [],
          plain,
          source: "YouTube Music",
          credit,
        };
      }
    }
  }
  return null;
}

module.exports = {
  parseLrc,
  findActiveLineIndex,
  cleanTrackTitle,
  extractYtmLyricsBrowseId,
  extractYtmLyricsFromBrowse,
};
