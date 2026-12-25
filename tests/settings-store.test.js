"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const {
  DEFAULT_SETTINGS,
  normalizeSettings,
  pickYtmSettings,
  didBridgeSettingsChange,
} = require("../src/shared/settings-schema");
const { THEME_PRESETS, POPOVER_EXTERNAL_LINKS } = require("../src/shared/constants");
const { createSettingsStore } = require("../src/main/settings-store");

test("defaults match spec values (EQ off, close-to-tray on, start-with-Windows off)", () => {
  assert.equal(DEFAULT_SETTINGS.eq.enabled, false);
  assert.equal(DEFAULT_SETTINGS.eq.bands.length, 10);
  assert.equal(DEFAULT_SETTINGS.closeToTray, true);
  assert.equal(DEFAULT_SETTINGS.startWithWindows, false);
  assert.equal(DEFAULT_SETTINGS.adblock, true);
  assert.equal(DEFAULT_SETTINGS.sponsorBlock, true);
  assert.equal(DEFAULT_SETTINGS.rpcEnabled, true);
  assert.equal(DEFAULT_SETTINGS.listenAlong, false);
  assert.deepEqual(DEFAULT_SETTINGS.sponsorBlockCategories, [
    "sponsor",
    "selfpromo",
    "interaction",
    "intro",
    "outro",
    "music_offtopic",
  ]);
});

test("recovers cleanly to defaults when settings.json contains corrupt/truncated JSON", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ytm-settings-"));
  const filePath = path.join(dir, "settings.json");
  fs.writeFileSync(filePath, '{"rpcEnabled": true, "eq": { broken', "utf8");
  try {
    const store = createSettingsStore(filePath);
    const current = store.get();
    assert.equal(current.rpcEnabled, true);
    assert.equal(current.eq.enabled, false);
    assert.equal(current.closeToTray, true);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("persists updates atomically without leftover .tmp and clamps EQ band gains to [-12, 12]", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ytm-settings-"));
  const filePath = path.join(dir, "settings.json");
  try {
    const store = createSettingsStore(filePath);
    const updated = store.update({
      listenAlong: true,
      theme: "oled",
      eq: {
        enabled: true,
        preset: "custom",
        preamp: 25,
        bands: [18, -20, 3.5, 0, 0, 0, 0, 0, 0, 12.5],
      },
    });
    assert.equal(updated.listenAlong, true);
    assert.equal(updated.theme, "oled");
    assert.equal(updated.eq.preamp, 12);
    assert.deepEqual(updated.eq.bands, [12, -12, 3.5, 0, 0, 0, 0, 0, 0, 12]);
    assert.equal(fs.existsSync(filePath + ".tmp"), false);

    // Reload from disk to confirm persistence
    const reloaded = createSettingsStore(filePath).get();
    assert.equal(reloaded.theme, "oled");
    assert.deepEqual(reloaded.eq.bands, [12, -12, 3.5, 0, 0, 0, 0, 0, 0, 12]);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("normalizeSettings falls back invalid theme IDs and empty category lists safely", () => {
  const norm = normalizeSettings({ theme: "nonexistent", sponsorBlockCategories: "bad" });
  assert.equal(norm.theme, "default");
  assert.deepEqual(norm.sponsorBlockCategories, DEFAULT_SETTINGS.sponsorBlockCategories);
});

test("pickYtmSettings strips sensitive bridge secrets and non-YTM fields", () => {
  const full = normalizeSettings({
    roomPasswordEnabled: true,
    roomPassword: "super-secret-password",
    listenAlong: true,
    customCss: "body { color: red; }",
    adblock: false,
    sponsorBlock: true,
    lastfm: { enabled: true, apiKey: "KEY", apiSecret: "SECRET", sessionKey: "SESS", username: "rika" },
  });
  const ytmOnly = pickYtmSettings(full);
  assert.deepEqual(Object.keys(ytmOnly).sort(), [
    "adblock",
    "addToTopOfPlaylist",
    "addonPrefs",
    "audioFx",
    "audioOutputDeviceId",
    "blocklist",
    "disableAutoplayOnLaunch",
    "eq",
    "exponentialVolume",
    "fadeDurationSec",
    "fadeTransitions",
    "hotCues",
    "hotCuesEnabled",
    "nonStop",
    "playbackRate",
    "preservesPitch",
    "returnDislike",
    "rtcBitrate",
    "skipDisliked",
    "sponsorBlock",
    "sponsorBlockCategories",
    "volumeStep",
  ]);
  assert.equal(ytmOnly.roomPassword, undefined);
  assert.equal(ytmOnly.lastfm, undefined);
  assert.equal(ytmOnly.customCss, undefined);
  assert.equal(ytmOnly.adblock, false);
});

test("didBridgeSettingsChange ignores EQ/theme/adblock edits and detects RPC/tunnel/password changes", () => {
  const base = normalizeSettings({});
  assert.equal(didBridgeSettingsChange(base, { ...base, theme: "oled", adblock: false }), false);
  assert.equal(
    didBridgeSettingsChange(base, { ...base, eq: { ...base.eq, enabled: true, preamp: 3 } }),
    false
  );
  assert.equal(didBridgeSettingsChange(base, { ...base, rpcEnabled: false }), true);
  assert.equal(didBridgeSettingsChange(base, { ...base, listenAlong: true }), true);
  assert.equal(didBridgeSettingsChange(base, { ...base, roomPassword: "abc" }), true);
});

test("theme presets avoid third-party brand names and migrate legacy spotify theme to emerald", () => {
  assert.ok(THEME_PRESETS.emerald, "Expected emerald theme preset");
  for (const preset of Object.values(THEME_PRESETS)) {
    assert.doesNotMatch(preset.label, /spotify/i);
  }
  assert.equal(normalizeSettings({ theme: "spotify" }).theme, "emerald");
  assert.equal(normalizeSettings({ theme: "emerald" }).theme, "emerald");
});

test("POPOVER_EXTERNAL_LINKS pins only allowlisted external URLs", () => {
  assert.deepEqual(POPOVER_EXTERNAL_LINKS, {
    github: "https://github.com/Rikaremu/ytm-desktop",
    coffee: "https://buymeacoffee.com/rikarem",
    lastfmApi: "https://www.last.fm/api/account/create",
    listenbrainzToken: "https://listenbrainz.org/settings/",
  });
});
