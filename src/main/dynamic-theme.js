"use strict";

const { nativeImage } = require("electron");
const { extractPaletteFromBitmap } = require("../shared/theme-color-core");

const SAFE_ARTWORK_HOSTS = ["ytimg.com", "googleusercontent.com", "ggpht.com", "gstatic.com"];
const MAX_CACHE = 40;

function isAllowedArtworkUrl(rawUrl) {
  if (!rawUrl || typeof rawUrl !== "string" || rawUrl.length > 512) return false;
  try {
    const u = new URL(rawUrl);
    if (u.protocol !== "https:") return false;
    const h = u.hostname.toLowerCase();
    return SAFE_ARTWORK_HOSTS.some((d) => h === d || h.endsWith("." + d));
  } catch (_) {
    return false;
  }
}

function createDynamicThemeExtractor({ fetchFn = globalThis.fetch } = {}) {
  const cache = new Map();
  let lastUrl = null;
  let lastPalette = null;

  async function extractForUrl(artworkUrl) {
    if (!isAllowedArtworkUrl(artworkUrl)) return null;
    if (cache.has(artworkUrl)) {
      const pal = cache.get(artworkUrl);
      lastUrl = artworkUrl;
      lastPalette = pal;
      return pal;
    }
    try {
      let currentUrl = artworkUrl;
      let res = null;
      for (let hop = 0; hop <= 3; hop++) {
        if (!isAllowedArtworkUrl(currentUrl)) return null;
        res = await fetchFn(currentUrl, { redirect: "manual", signal: AbortSignal.timeout(6000) });
        if (!res) return null;
        if (res.status >= 300 && res.status < 400) {
          const loc = res.headers && typeof res.headers.get === "function" ? res.headers.get("location") : null;
          if (!loc || hop === 3) return null;
          currentUrl = new URL(loc, currentUrl).toString();
          continue;
        }
        break;
      }
      if (!res || !res.ok) return null;
      const MAX_ART_BYTES = 2 * 1024 * 1024;
      let buf;
      if (res.body && typeof res.body.getReader === "function") {
        const reader = res.body.getReader();
        const chunks = [];
        let total = 0;
        try {
          while (true) {
            const { done, value } = await reader.read();
            if (done) break;
            const part = Buffer.from(value);
            total += part.length;
            if (total > MAX_ART_BYTES) {
              reader.cancel().catch(() => {});
              return null;
            }
            chunks.push(part);
          }
        } finally {
          reader.cancel().catch(() => {});
        }
        buf = Buffer.concat(chunks);
      } else {
        const arr = await res.arrayBuffer();
        buf = Buffer.from(arr);
      }
      if (buf.length === 0 || buf.length > MAX_ART_BYTES) return null;
      const img = nativeImage.createFromBuffer(buf);
      if (img.isEmpty()) return null;
      const tiny = img.resize({ width: 24, height: 24, quality: "good" });
      const bitmap = tiny.toBitmap();
      const palette = extractPaletteFromBitmap(bitmap, { isBgra: process.platform !== "darwin" });
      if (!palette) return null;
      if (cache.size >= MAX_CACHE) {
        const firstKey = cache.keys().next().value;
        cache.delete(firstKey);
      }
      cache.set(artworkUrl, palette);
      lastUrl = artworkUrl;
      lastPalette = palette;
      return palette;
    } catch (_) {
      return null;
    }
  }

  return {
    extractForUrl,
    getLastPalette: () => lastPalette,
    getLastUrl: () => lastUrl,
  };
}

module.exports = {
  isAllowedArtworkUrl,
  createDynamicThemeExtractor,
};
