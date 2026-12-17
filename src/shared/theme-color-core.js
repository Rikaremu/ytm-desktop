"use strict";

function rgbToHsl(r, g, b) {
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const l = (max + min) / 2;
  let h = 0;
  let s = 0;
  if (max !== min) {
    const d = max - min;
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    switch (max) {
      case rn:
        h = (gn - bn) / d + (gn < bn ? 6 : 0);
        break;
      case gn:
        h = (bn - rn) / d + 2;
        break;
      default:
        h = (rn - gn) / d + 4;
        break;
    }
    h *= 60;
  }
  return { h, s, l };
}

function hslToHex(h, s, l) {
  const hn = ((h % 360) + 360) % 360;
  const c = (1 - Math.abs(2 * l - 1)) * s;
  const x = c * (1 - Math.abs(((hn / 60) % 2) - 1));
  const m = l - c / 2;
  let r = 0;
  let g = 0;
  let b = 0;
  if (hn < 60) [r, g, b] = [c, x, 0];
  else if (hn < 120) [r, g, b] = [x, c, 0];
  else if (hn < 180) [r, g, b] = [0, c, x];
  else if (hn < 240) [r, g, b] = [0, x, c];
  else if (hn < 300) [r, g, b] = [x, 0, c];
  else [r, g, b] = [c, 0, x];

  const hex = (v) =>
    Math.round(Math.max(0, Math.min(255, (v + m) * 255)))
      .toString(16)
      .padStart(2, "0");
  return `#${hex(r)}${hex(g)}${hex(b)}`;
}

// Electron nativeImage.toBitmap() returns BGRA bytes on Windows/Linux (RGBA on macOS).
// Pass isBgra = true for nativeImage.toBitmap() on Windows.
function extractPaletteFromBitmap(buffer, { isBgra = true } = {}) {
  if (!buffer || buffer.length < 4) return null;
  let bestScore = -1;
  let bestH = 0;
  let bestS = 0.65;

  let sumR = 0;
  let sumG = 0;
  let sumB = 0;
  let count = 0;

  for (let i = 0; i + 3 < buffer.length; i += 4) {
    const a = buffer[i + 3];
    if (a < 128) continue;
    const r = isBgra ? buffer[i + 2] : buffer[i];
    const g = buffer[i + 1];
    const b = isBgra ? buffer[i] : buffer[i + 2];
    sumR += r;
    sumG += g;
    sumB += b;
    count++;

    const { h, s, l } = rgbToHsl(r, g, b);
    // Favor vibrant mid-tone pixels over near-black or near-white background pixels
    if (l < 0.12 || l > 0.88) continue;
    const score = s * (1 - Math.abs(l - 0.52) * 1.4);
    if (score > bestScore) {
      bestScore = score;
      bestH = h;
      bestS = s;
    }
  }

  if (count === 0) return null;
  if (bestScore < 0.08) {
    const avg = rgbToHsl(sumR / count, sumG / count, sumB / count);
    bestH = avg.h;
    bestS = Math.max(0.25, avg.s);
  }

  const accentS = Math.max(0.45, Math.min(0.85, bestS));
  const bgS = Math.min(0.42, bestS * 0.65);

  return {
    accent: hslToHex(bestH, accentS, 0.58),
    bg: hslToHex(bestH, bgS, 0.06),
    surface: hslToHex(bestH, bgS, 0.095),
    border: hslToHex(bestH, bgS, 0.17),
  };
}

function buildDynamicThemeCss(palette) {
  if (!palette || !palette.accent || !palette.bg) return "";
  return `
    html, body, ytmusic-app, ytmusic-app-layout, #browse-page, ytmusic-player-page {
      background: ${palette.bg} !important;
      background-color: ${palette.bg} !important;
    }
    ytmusic-nav-bar, #nav-bar-background, #guide-wrapper, ytmusic-guide-renderer {
      background: ${palette.bg} !important;
      background-color: ${palette.bg} !important;
    }
    ytmusic-player-bar, #player-bar-background {
      background: ${palette.surface} !important;
      background-color: ${palette.surface} !important;
      border-top: 1px solid ${palette.border} !important;
    }
    #progress-bar #primaryProgress,
    tp-yt-paper-slider #primaryProgress.tp-yt-paper-progress {
      background-color: ${palette.accent} !important;
    }
    #progress-bar #sliderKnobInner,
    tp-yt-paper-slider #sliderKnobInner {
      background-color: ${palette.accent} !important;
      border-color: ${palette.accent} !important;
    }
  `;
}

module.exports = {
  rgbToHsl,
  hslToHex,
  extractPaletteFromBitmap,
  buildDynamicThemeCss,
};
