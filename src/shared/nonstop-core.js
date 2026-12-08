"use strict";

const CONTINUE_PATTERNS = [
  /video\s+paused.*continue\s+watching/i,
  /audio\s+paused.*continue\s+listening/i,
  /continue\s+watching\s*\?/i,
  /continue\s+listening\s*\?/i,
  /still\s+(?:watching|listening)\s*\?/i,
];

function isContinueWatchingPrompt(text) {
  if (!text || typeof text !== "string") return false;
  const normalized = text.replace(/\s+/g, " ").trim();
  if (!normalized || normalized.length > 400) return false;
  return CONTINUE_PATTERNS.some((re) => re.test(normalized));
}

module.exports = { isContinueWatchingPrompt };
