"use strict";

const { THEME_PRESETS } = require("./constants");
const { buildDynamicThemeCss } = require("./theme-color-core");

const MAX_TEMPLATES = 30;
const MAX_NAME_LEN = 48;
const MAX_CSS_LEN = 65536;

// Strips @import rules and remote url(https://...) / url(//...) references to prevent
// untrusted Custom CSS from exfiltrating authenticated YouTube Music DOM data.
function sanitizeCustomCss(raw) {
  if (typeof raw !== "string") return "";
  return raw
    .slice(0, MAX_CSS_LEN)
    .replace(/@import\b[^;{}]*(?:;|$)/gi, "/* blocked @import */")
    .replace(/url\s*\(\s*(?:['"]\s*)?(?:https?:|\/\/)[^)]*\)/gi, "none /* blocked external url */");
}

const YTM_STARTER_CSS = `/* Starter template — customize YouTube Music colors & layout */
html, body, ytmusic-app, ytmusic-app-layout, #browse-page, ytmusic-player-page {
  background: #0d0d10 !important;
  background-color: #0d0d10 !important;
}

ytmusic-nav-bar, #nav-bar-background, #guide-wrapper, ytmusic-guide-renderer {
  background: #09090c !important;
  background-color: #09090c !important;
}

ytmusic-player-bar, #player-bar-background {
  background: #141418 !important;
  background-color: #141418 !important;
  border-top: 1px solid #24242b !important;
}

/* Progress bar & slider knob accent */
#progress-bar #primaryProgress,
tp-yt-paper-slider #primaryProgress.tp-yt-paper-progress,
#progress-bar #sliderKnobInner,
tp-yt-paper-slider #sliderKnobInner {
  background-color: #ff2a2a !important;
  border-color: #ff2a2a !important;
}`;

function dedentCss(raw) {
  const lines = String(raw || "").replace(/^\r?\n/, "").replace(/\s+$/, "").split(/\r?\n/);
  let minIndent = Infinity;
  for (const line of lines) {
    if (!line.trim()) continue;
    const m = line.match(/^(\s*)/);
    if (m && m[1].length < minIndent) minIndent = m[1].length;
  }
  if (!Number.isFinite(minIndent) || minIndent === 0) return lines.join("\n");
  return lines.map((l) => l.slice(minIndent)).join("\n");
}

function getBuiltInCssTemplates() {
  const list = [
    {
      id: "builtin:starter",
      name: "YTM Starter (Blank Accent)",
      css: YTM_STARTER_CSS,
      builtIn: true,
    },
  ];
  for (const [id, preset] of Object.entries(THEME_PRESETS)) {
    if (!preset || typeof preset.css !== "string" || !preset.css.trim()) continue;
    list.push({
      id: `builtin:${id}`,
      name: `${preset.label} (Preset)`,
      css: dedentCss(preset.css),
      builtIn: true,
    });
  }
  return list;
}

function normalizeCssTemplates(raw) {
  if (!Array.isArray(raw)) return [];
  const out = [];
  const seenIds = new Set();
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const name = typeof item.name === "string" ? item.name.trim().slice(0, MAX_NAME_LEN) : "";
    const css = typeof item.css === "string" ? sanitizeCustomCss(item.css) : "";
    if (!name || !css.trim()) continue;
    const rawId = typeof item.id === "string" ? item.id.trim().slice(0, 64) : "";
    const id = rawId && !rawId.startsWith("builtin:") ? rawId : `tpl_${out.length + 1}_${name.toLowerCase().replace(/[^a-z0-9]+/g, "_").slice(0, 24)}`;
    if (seenIds.has(id)) continue;
    seenIds.add(id);
    out.push({
      id,
      name,
      css,
      updatedAt: Number.isFinite(Number(item.updatedAt)) ? Number(item.updatedAt) : Date.now(),
    });
    if (out.length >= MAX_TEMPLATES) break;
  }
  return out;
}

function upsertCssTemplate(list, { name, css }, nowMs = Date.now()) {
  const cleanName = typeof name === "string" ? name.trim().slice(0, MAX_NAME_LEN) : "";
  const cleanCss = typeof css === "string" ? sanitizeCustomCss(css) : "";
  const current = normalizeCssTemplates(list);
  if (!cleanName || !cleanCss.trim()) return { list: current, saved: null };

  const existingIdx = current.findIndex((t) => t.name.toLowerCase() === cleanName.toLowerCase());
  if (existingIdx >= 0) {
    const updated = { ...current[existingIdx], name: cleanName, css: cleanCss, updatedAt: nowMs };
    const next = [...current];
    next[existingIdx] = updated;
    return { list: next, saved: updated };
  }

  const slug = cleanName.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 24) || "custom";
  const id = `tpl_${slug}_${nowMs.toString(36)}`;
  const created = { id, name: cleanName, css: cleanCss, updatedAt: nowMs };
  const next = [...current, created].slice(-MAX_TEMPLATES);
  return { list: next, saved: created };
}

function deleteCssTemplate(list, id) {
  const current = normalizeCssTemplates(list);
  if (!id || typeof id !== "string") return current;
  return current.filter((t) => t.id !== id);
}

function serializeTemplatesExport(list) {
  const templates = normalizeCssTemplates(list).map(({ name, css }) => ({ name, css }));
  return JSON.stringify(
    {
      format: "ytm-desktop-css-templates",
      version: 1,
      templates,
    },
    null,
    2
  );
}

function parseTemplatesImport(rawText) {
  if (typeof rawText !== "string" || !rawText.trim()) return { ok: false, error: "Empty file", templates: [] };
  const trimmed = rawText.trim();
  // Also allow importing a raw .css file directly
  if (!trimmed.startsWith("{") && !trimmed.startsWith("[")) {
    return {
      ok: true,
      templates: [{ name: "Imported CSS", css: sanitizeCustomCss(rawText) }],
    };
  }
  try {
    const parsed = JSON.parse(trimmed);
    const arr = Array.isArray(parsed)
      ? parsed
      : parsed && Array.isArray(parsed.templates)
        ? parsed.templates
        : parsed && typeof parsed.css === "string"
          ? [parsed]
          : null;
    if (!arr) return { ok: false, error: "Invalid template JSON format", templates: [] };
    const valid = arr
      .filter((x) => x && typeof x === "object" && typeof x.name === "string" && x.name.trim() && typeof x.css === "string" && x.css.trim())
      .map((x) => ({
        name: x.name.trim().slice(0, MAX_NAME_LEN),
        css: sanitizeCustomCss(x.css),
      }))
      .slice(0, MAX_TEMPLATES);
    if (valid.length === 0) return { ok: false, error: "No valid CSS templates found in file", templates: [] };
    return { ok: true, templates: valid };
  } catch (_) {
    return { ok: false, error: "Could not parse JSON file", templates: [] };
  }
}

function buildCapturedSongCssTemplate(palette, trackInfo = {}) {
  const rawCss = buildDynamicThemeCss(palette);
  if (!rawCss || !rawCss.trim()) return null;
  const title = typeof trackInfo.title === "string" ? trackInfo.title.trim() : "";
  const artist = typeof trackInfo.artist === "string" ? trackInfo.artist.trim() : "";
  const safeComment = (str) => str.replace(/\*\//g, "* /").replace(/[\r\n]+/g, " ").trim();
  const label = title ? (artist ? `${safeComment(title)} — ${safeComment(artist)}` : safeComment(title)) : "Current Song";
  const name = (title || "Dynamic Album Palette").slice(0, MAX_NAME_LEN);
  const css = `/* Captured from ${label} (accent ${palette.accent}) */\n${dedentCss(rawCss)}`;
  return { name, css };
}

module.exports = {
  MAX_TEMPLATES,
  sanitizeCustomCss,
  getBuiltInCssTemplates,
  buildCapturedSongCssTemplate,
  normalizeCssTemplates,
  upsertCssTemplate,
  deleteCssTemplate,
  serializeTemplatesExport,
  parseTemplatesImport,
};
