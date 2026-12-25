"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { DEFAULT_SETTINGS, normalizeSettings } = require("../shared/settings-schema");

const ENC_PREFIX = "enc:v1:";

function canUseCrypto(cryptoBackend) {
  try {
    return Boolean(
      cryptoBackend &&
        typeof cryptoBackend.isEncryptionAvailable === "function" &&
        cryptoBackend.isEncryptionAvailable() &&
        typeof cryptoBackend.encryptString === "function" &&
        typeof cryptoBackend.decryptString === "function"
    );
  } catch (_) {
    return false;
  }
}

function encryptSecret(val, cryptoBackend) {
  if (typeof val !== "string" || !val || val.startsWith(ENC_PREFIX)) return val || "";
  if (!canUseCrypto(cryptoBackend)) return val;
  try {
    const buf = cryptoBackend.encryptString(val);
    return ENC_PREFIX + Buffer.from(buf).toString("base64");
  } catch (_) {
    return val;
  }
}

function decryptSecret(val, cryptoBackend) {
  if (typeof val !== "string" || !val) return "";
  if (!val.startsWith(ENC_PREFIX)) return val;
  if (!canUseCrypto(cryptoBackend)) return "";
  try {
    const buf = Buffer.from(val.slice(ENC_PREFIX.length), "base64");
    return String(cryptoBackend.decryptString(buf) || "");
  } catch (_) {
    return "";
  }
}

function encryptForDisk(state, cryptoBackend) {
  if (!canUseCrypto(cryptoBackend)) return state;
  return {
    ...state,
    roomPassword: encryptSecret(state.roomPassword, cryptoBackend),
    customTunnelToken: encryptSecret(state.customTunnelToken, cryptoBackend),
    lastfm: {
      ...state.lastfm,
      apiSecret: encryptSecret(state.lastfm.apiSecret, cryptoBackend),
      sessionKey: encryptSecret(state.lastfm.sessionKey, cryptoBackend),
    },
    listenbrainz: {
      ...state.listenbrainz,
      token: encryptSecret(state.listenbrainz.token, cryptoBackend),
    },
  };
}

function decryptFromDisk(raw, cryptoBackend) {
  if (!raw || typeof raw !== "object") return raw;
  const out = { ...raw };
  if (typeof out.roomPassword === "string") {
    out.roomPassword = decryptSecret(out.roomPassword, cryptoBackend);
  }
  if (typeof out.customTunnelToken === "string") {
    out.customTunnelToken = decryptSecret(out.customTunnelToken, cryptoBackend);
  }
  if (out.lastfm && typeof out.lastfm === "object") {
    out.lastfm = {
      ...out.lastfm,
      apiSecret: decryptSecret(out.lastfm.apiSecret, cryptoBackend),
      sessionKey: decryptSecret(out.lastfm.sessionKey, cryptoBackend),
    };
  }
  if (out.listenbrainz && typeof out.listenbrainz === "object") {
    out.listenbrainz = {
      ...out.listenbrainz,
      token: decryptSecret(out.listenbrainz.token, cryptoBackend),
    };
  }
  return out;
}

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

function createSettingsStore(filePath, { cryptoBackend = null } = {}) {
  const rawDisk = readSafeJson(filePath);
  let state = normalizeSettings(decryptFromDisk(rawDisk, cryptoBackend));

  // Transparently migrate plaintext secrets on disk to OS DPAPI encryption when available
  if (rawDisk && canUseCrypto(cryptoBackend)) {
    const hasPlaintextSecret =
      (typeof rawDisk.roomPassword === "string" && rawDisk.roomPassword && !rawDisk.roomPassword.startsWith(ENC_PREFIX)) ||
      (typeof rawDisk.customTunnelToken === "string" && rawDisk.customTunnelToken && !rawDisk.customTunnelToken.startsWith(ENC_PREFIX)) ||
      (rawDisk.lastfm && typeof rawDisk.lastfm.apiSecret === "string" && rawDisk.lastfm.apiSecret && !rawDisk.lastfm.apiSecret.startsWith(ENC_PREFIX)) ||
      (rawDisk.lastfm && typeof rawDisk.lastfm.sessionKey === "string" && rawDisk.lastfm.sessionKey && !rawDisk.lastfm.sessionKey.startsWith(ENC_PREFIX)) ||
      (rawDisk.listenbrainz && typeof rawDisk.listenbrainz.token === "string" && rawDisk.listenbrainz.token && !rawDisk.listenbrainz.token.startsWith(ENC_PREFIX));
    if (hasPlaintextSecret) {
      try {
        writeAtomicJson(filePath, encryptForDisk(state, cryptoBackend));
      } catch (_) {}
    }
  }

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
    writeAtomicJson(filePath, encryptForDisk(state, cryptoBackend));
    return get();
  }

  function reset() {
    state = normalizeSettings(DEFAULT_SETTINGS);
    writeAtomicJson(filePath, encryptForDisk(state, cryptoBackend));
    return get();
  }

  return { get, update, reset };
}

module.exports = { createSettingsStore, ENC_PREFIX };
