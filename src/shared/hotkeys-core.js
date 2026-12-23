"use strict";

const DEFAULT_HOTKEYS = Object.freeze({
  playPause: "CommandOrControl+Alt+Space",
  next: "CommandOrControl+Alt+Right",
  prev: "CommandOrControl+Alt+Left",
  volUp: "",
  volDown: "",
  mute: "",
  like: "",
  dislike: "",
  seekBack: "",
  seekForward: "",
  toggleMini: "",
  toggleLyrics: "",
  abSetA: "",
  abSetB: "",
});

const OPTIONAL_HOTKEY_FIELDS = Object.freeze([
  "volUp",
  "volDown",
  "mute",
  "like",
  "dislike",
  "seekBack",
  "seekForward",
  "toggleMini",
  "toggleLyrics",
  "abSetA",
  "abSetB",
]);

const MODIFIERS = new Set([
  "CommandOrControl",
  "CmdOrCtrl",
  "Control",
  "Ctrl",
  "Alt",
  "Shift",
  "Super",
  "Meta",
]);

const VALID_KEYS = new Set([
  "Space",
  "Tab",
  "Return",
  "Enter",
  "Backspace",
  "Delete",
  "Insert",
  "Home",
  "End",
  "PageUp",
  "PageDown",
  "Up",
  "Down",
  "Left",
  "Right",
  "Plus",
  "Minus",
  "MediaPlayPause",
  "MediaNextTrack",
  "MediaPreviousTrack",
  "MediaStop",
  "VolumeUp",
  "VolumeDown",
  "VolumeMute",
]);

function isValidKeyToken(tok) {
  if (VALID_KEYS.has(tok)) return true;
  if (/^[A-Z0-9]$/.test(tok)) return true;
  if (/^F([1-9]|1[0-9]|2[0-4])$/.test(tok)) return true;
  if (/^num[0-9]$/.test(tok)) return true;
  return false;
}

function isValidAccelerator(acc) {
  if (typeof acc !== "string") return false;
  const trimmed = acc.trim();
  if (!trimmed || trimmed.length > 64) return false;
  const parts = trimmed.split("+").map((p) => p.trim()).filter(Boolean);
  if (parts.length === 0 || parts.length > 4) return false;

  const key = parts[parts.length - 1];
  if (!isValidKeyToken(key)) return false;

  // Media keys are allowed standalone; regular keys require at least one modifier
  const isMediaKey = key.startsWith("Media") || key.startsWith("Volume");
  if (!isMediaKey && parts.length < 2) return false;

  const seenMods = new Set();
  for (let i = 0; i < parts.length - 1; i++) {
    if (!MODIFIERS.has(parts[i]) || seenMods.has(parts[i])) return false;
    seenMods.add(parts[i]);
  }
  return true;
}

function normalizeHotkeys(raw) {
  const src = raw && typeof raw === "object" ? raw : {};
  const out = {
    playPause: isValidAccelerator(src.playPause) ? src.playPause.trim() : DEFAULT_HOTKEYS.playPause,
    next: isValidAccelerator(src.next) ? src.next.trim() : DEFAULT_HOTKEYS.next,
    prev: isValidAccelerator(src.prev) ? src.prev.trim() : DEFAULT_HOTKEYS.prev,
  };
  for (const field of OPTIONAL_HOTKEY_FIELDS) {
    out[field] = isValidAccelerator(src[field]) ? src[field].trim() : "";
  }
  return out;
}

module.exports = {
  DEFAULT_HOTKEYS,
  OPTIONAL_HOTKEY_FIELDS,
  isValidAccelerator,
  normalizeHotkeys,
};
