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
      const res = await fetchFn(artworkUrl, { signal: AbortSignal.timeout(6000) });
      if (!res.ok) return null;
      const arr = await res.arrayBuffer();
      const buf = Buffer.from(arr);
      if (buf.length === 0 || buf.length > 2 * 1024 * 1024) return null;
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
