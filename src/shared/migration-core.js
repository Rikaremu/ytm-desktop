"use strict";

const { normalizeSettings } = require("./settings-schema");
const { SPONSORBLOCK_CATEGORIES } = require("./constants");

const SENSITIVE_TOP_KEYS = new Set(["roomPassword", "customTunnelToken"]);
const UNSAFE_IMPORT_KEYS = new Set([
  "roomPassword",
  "roomPasswordEnabled",
  "customTunnelToken",
  "customTunnelEnabled",
  "customTunnelUrl",
  "listenAlong",
  "listenAlongMode",
  "companionApi",
  "startWithWindows",
  "startMinimized",
  "globalShortcuts",
  "globalShortcutKeys",
  "customCss",
  "lastfm",
  "listenbrainz",
]);

function serializeSettingsBackup(settings) {
  const norm = normalizeSettings(settings);
  const safe = { ...norm };
  for (const k of SENSITIVE_TOP_KEYS) safe[k] = "";
  safe.lastfm = { ...norm.lastfm, apiKey: "", apiSecret: "", sessionKey: "", enabled: false };
  safe.listenbrainz = { ...norm.listenbrainz, token: "", enabled: false };
  return JSON.stringify(
    {
      format: "ytm-desktop-settings-backup",
      version: 1,
      exportedAt: new Date().toISOString(),
      settings: safe,
    },
    null,
    2
  );
}

function parseSettingsBackup(rawText) {
  if (typeof rawText !== "string" || !rawText.trim()) {
    return { ok: false, error: "Empty backup file" };
  }
  try {
    const parsed = JSON.parse(rawText);
    const body =
      parsed && parsed.format === "ytm-desktop-settings-backup" && parsed.settings
        ? parsed.settings
        : parsed && typeof parsed === "object" && !Array.isArray(parsed)
          ? parsed
          : null;
    if (!body) return { ok: false, error: "Invalid settings backup format" };
    // Strip credentials AND operational/persistence/CSS keys so untrusted JSON backups
    // cannot silently start public tunnels, drop room passwords, enable startup, or inject CSS.
    const sanitized = { ...body };
    for (const k of UNSAFE_IMPORT_KEYS) delete sanitized[k];
    const norm = normalizeSettings(sanitized);
    for (const k of UNSAFE_IMPORT_KEYS) delete norm[k];
    return { ok: true, patch: norm };
  } catch (_) {
    return { ok: false, error: "Could not parse JSON file" };
  }
}

// Safely imports non-sensitive preferences from Pear Desktop (th-ch/youtube-music) config.json
function parsePearDesktopConfig(rawText) {
  if (typeof rawText !== "string" || !rawText.trim()) {
    return { ok: false, error: "Empty config file" };
  }
  try {
    const raw = JSON.parse(rawText);
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
      return { ok: false, error: "Invalid Pear Desktop config.json" };
    }
    const plugins = raw.plugins && typeof raw.plugins === "object" ? raw.plugins : {};
    const options = raw.options && typeof raw.options === "object" ? raw.options : {};
    const patch = {};
    const imported = [];

    if (plugins.adblocker && typeof plugins.adblocker.enabled === "boolean") {
      patch.adblock = plugins.adblocker.enabled;
      imported.push("Adblocker");
    }
    if (plugins.sponsorblock && typeof plugins.sponsorblock === "object") {
      if (typeof plugins.sponsorblock.enabled === "boolean") patch.sponsorBlock = plugins.sponsorblock.enabled;
      if (Array.isArray(plugins.sponsorblock.categories)) {
        const valid = plugins.sponsorblock.categories.filter((c) => SPONSORBLOCK_CATEGORIES.includes(c));
        if (valid.length > 0) patch.sponsorBlockCategories = valid;
      }
      imported.push("SponsorBlock");
    }
    if (plugins.discord && typeof plugins.discord.enabled === "boolean") {
      patch.rpcEnabled = plugins.discord.enabled;
      imported.push("Discord RPC");
    }
    if (plugins["skip-disliked-songs"] && typeof plugins["skip-disliked-songs"].enabled === "boolean") {
      patch.skipDisliked = plugins["skip-disliked-songs"].enabled;
      imported.push("Skip Disliked");
    }
    if (plugins["disable-autoplay"] && typeof plugins["disable-autoplay"].enabled === "boolean") {
      patch.disableAutoplayOnLaunch = plugins["disable-autoplay"].enabled;
      imported.push("Disable Autoplay");
    }
    if (plugins["exponential-volume"] && typeof plugins["exponential-volume"].enabled === "boolean") {
      patch.exponentialVolume = plugins["exponential-volume"].enabled;
      imported.push("Exponential Volume");
    }
    if (plugins["precise-volume"] && typeof plugins["precise-volume"].steps === "number") {
      patch.volumeStep = plugins["precise-volume"].steps;
      imported.push("Volume Step");
    }
    if (plugins["album-color-theme"] && plugins["album-color-theme"].enabled) {
      patch.theme = "dynamic";
      imported.push("Dynamic Album Theme");
    }
    if (plugins.notifications && typeof plugins.notifications.enabled === "boolean") {
      patch.trackNotifications = plugins.notifications.enabled;
      imported.push("Notifications");
    }
    if (plugins["blur-nav-bar"] && typeof plugins["blur-nav-bar"].enabled === "boolean") {
      patch.uiTweaks = { ...(patch.uiTweaks || {}), blurNavBar: plugins["blur-nav-bar"].enabled };
      imported.push("Blur Navbar");
    }
    if (plugins["ambient-mode"] && typeof plugins["ambient-mode"].enabled === "boolean") {
      patch.uiTweaks = { ...(patch.uiTweaks || {}), ambientMode: plugins["ambient-mode"].enabled };
      imported.push("Ambient Mode");
    }
    if (plugins["video-toggle"] && plugins["video-toggle"].enabled) {
      patch.uiTweaks = { ...(patch.uiTweaks || {}), hideVideo: Boolean(plugins["video-toggle"].hideVideo) };
      imported.push("Video Toggle");
    }
    if (plugins["skip-silences"] && typeof plugins["skip-silences"].enabled === "boolean") {
      patch.audioFx = { ...(patch.audioFx || {}), skipSilence: plugins["skip-silences"].enabled };
      imported.push("Skip Silence");
    }
    if (plugins["audio-compressor"] && typeof plugins["audio-compressor"].enabled === "boolean") {
      patch.audioFx = { ...(patch.audioFx || {}), compressor: plugins["audio-compressor"].enabled };
      imported.push("Audio Compressor");
    }
    if (plugins["performance-improvement"] && typeof plugins["performance-improvement"].enabled === "boolean") {
      patch.uiTweaks = { ...(patch.uiTweaks || {}), performanceMode: plugins["performance-improvement"].enabled };
      imported.push("Performance Mode");
    }
    if (plugins["unobtrusive-player"] && typeof plugins["unobtrusive-player"].enabled === "boolean") {
      patch.uiTweaks = { ...(patch.uiTweaks || {}), unobtrusivePlayer: plugins["unobtrusive-player"].enabled };
      imported.push("Unobtrusive Player");
    }
    if (typeof options.tray === "boolean") {
      patch.closeToTray = options.tray;
      imported.push("Tray");
    }
    if (typeof options.startAtLogin === "boolean") {
      patch.startWithWindows = options.startAtLogin;
      imported.push("Start with Windows");
    }

    if (imported.length === 0) {
      return { ok: false, error: "No recognizable Pear Desktop settings found in this file" };
    }
    return { ok: true, patch, imported, importedKeys: imported };
  } catch (_) {
    return { ok: false, error: "Could not parse Pear Desktop config.json" };
  }
}

module.exports = {
  serializeSettingsBackup,
  parseSettingsBackup,
  parsePearDesktopConfig,
};
