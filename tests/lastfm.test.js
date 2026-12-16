"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");

const { buildApiSig, shouldScrobble, scrobbleThresholdSec } = require("../src/shared/lastfm-core");
const { createLastFmClient } = require("../src/main/lastfm");

test("buildApiSig sorts parameters alphabetically, excludes format, and appends secret before MD5", () => {
  const sig = buildApiSig(
    { method: "track.scrobble", api_key: "KEY123", artist: "Ado", track: "Usseewa", format: "json" },
    "SECRET999"
  );
  const expected = crypto
    .createHash("md5")
    .update("api_keyKEY123artistAdomethodtrack.scrobbletrackUsseewaSECRET999", "utf8")
    .digest("hex");
  assert.equal(sig, expected);
});

test("shouldScrobble enforces Last.fm official rules (>=30s, 50% or 4min, not live)", () => {
  assert.equal(scrobbleThresholdSec(200), 100);
  assert.equal(scrobbleThresholdSec(600), 240);

  // Under 30s never scrobbles
  assert.equal(shouldScrobble({ duration: 25, playedSec: 25, isLive: false }), false);
  // Livestreams never scrobble
  assert.equal(shouldScrobble({ duration: 300, playedSec: 200, isLive: true }), false);
  // 200s track needs 100s
  assert.equal(shouldScrobble({ duration: 200, playedSec: 99, isLive: false }), false);
  assert.equal(shouldScrobble({ duration: 200, playedSec: 100, isLive: false }), true);
  // 600s track caps at 240s (4 minutes)
  assert.equal(shouldScrobble({ duration: 600, playedSec: 240, isLive: false }), true);
});

test("createLastFmClient sends Now Playing and scrobbles once per track when threshold is reached", async () => {
  const calls = [];
  let nowMs = 1_700_000_000_000;
  const client = createLastFmClient({
    now: () => nowMs,
    getConfig: () => ({
      enabled: true,
      apiKey: "KEY123",
      apiSecret: "SECRET999",
      sessionKey: "SESS456",
      username: "rikaremu",
    }),
    fetchFn: async (_url, opts) => {
      const body = new URLSearchParams(opts.body);
      calls.push({ method: body.get("method"), artist: body.get("artist"), track: body.get("track") });
      return { ok: true, status: 200, json: async () => ({}) };
    },
  });

  // Track starts
  await client.onPlaybackState({
    type: "STATE",
    videoId: "vid12345678",
    title: "Nightcall",
    artist: "Kavinsky",
    duration: 200,
    currentTime: 2,
    paused: false,
    isLive: false,
  });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].method, "track.updateNowPlaying");

  // 60s elapsed -> still below 100s threshold
  nowMs += 60_000;
  await client.onPlaybackState({
    type: "STATE",
    videoId: "vid12345678",
    title: "Nightcall",
    artist: "Kavinsky",
    duration: 200,
    currentTime: 62,
    paused: false,
    isLive: false,
  });
  assert.equal(calls.length, 1);

  // Another 45s elapsed (105s total >= 100s) -> scrobbles once
  nowMs += 45_000;
  await client.onPlaybackState({
    type: "STATE",
    videoId: "vid12345678",
    title: "Nightcall",
    artist: "Kavinsky",
    duration: 200,
    currentTime: 107,
    paused: false,
    isLive: false,
  });
  assert.equal(calls.length, 2);
  assert.equal(calls[1].method, "track.scrobble");

  // Further updates on same play do not double-scrobble
  nowMs += 30_000;
  await client.onPlaybackState({
    type: "STATE",
    videoId: "vid12345678",
    title: "Nightcall",
    artist: "Kavinsky",
    duration: 200,
    currentTime: 137,
    paused: false,
    isLive: false,
  });
  assert.equal(calls.length, 2);
});
