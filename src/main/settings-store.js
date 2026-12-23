"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { DEFAULT_SETTINGS, normalizeSettings } = require("../shared/settings-schema");

function readSafeJson(filePath) {
  try {
    const raw = fs.readFileSync(filePath, "utf8");
    return JSON.parse(raw);
  } catch (_) {
    return null;
  }
}

function writeAtomicJson(filePath, data) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tmpPath = filePath + ".tmp";
  fs.writeFileSync(tmpPath, JSON.stringify(data, null, 2), "utf8");
  fs.renameSync(tmpPath, filePath);
}

function createSettingsStore(filePath) {
  let state = normalizeSettings(readSafeJson(filePath));

  function get() {
    return normalizeSettings(state);
  }

  function update(patch) {
    const safePatch = patch && typeof patch === "object" ? patch : {};
    const merged = {
      ...state,
      ...safePatch,
      eq: safePatch.eq ? { ...state.eq, ...safePatch.eq } : state.eq,
      audioFx: safePatch.audioFx ? { ...state.audioFx, ...safePatch.audioFx } : state.audioFx,
      addonPrefs: safePatch.addonPrefs ? { ...state.addonPrefs, ...safePatch.addonPrefs } : state.addonPrefs,
      uiTweaks: safePatch.uiTweaks ? { ...state.uiTweaks, ...safePatch.uiTweaks } : state.uiTweaks,
      blocklist: safePatch.blocklist ? { ...state.blocklist, ...safePatch.blocklist } : state.blocklist,
      lastfm: safePatch.lastfm ? { ...state.lastfm, ...safePatch.lastfm } : state.lastfm,
      listenbrainz: safePatch.listenbrainz
        ? { ...state.listenbrainz, ...safePatch.listenbrainz }
        : state.listenbrainz,
      companionApi: safePatch.companionApi
        ? { ...state.companionApi, ...safePatch.companionApi }
        : state.companionApi,
      globalShortcutKeys: safePatch.globalShortcutKeys
        ? { ...state.globalShortcutKeys, ...safePatch.globalShortcutKeys }
        : state.globalShortcutKeys,
    };
    state = normalizeSettings(merged);
    writeAtomicJson(filePath, state);
    return get();
  }

  function reset() {
    state = normalizeSettings(DEFAULT_SETTINGS);
    writeAtomicJson(filePath, state);
    return get();
  }

  return { get, update, reset };
}

module.exports = { createSettingsStore };
