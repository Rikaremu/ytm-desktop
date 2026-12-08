"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const { shouldSendStateUpdate, cleanArtistName } = require("../src/shared/tracker-core");

function makeState(overrides = {}) {
  return {
    type: "STATE",
    title: "Scapegoat",
    artist: "Azari",
    artworkUrl: "https://lh3.googleusercontent.com/art",
    currentTime: 10,
    duration: 120,
    paused: false,
    isLive: false,
    explicitBehindLive: null,
    playbackRate: 1,
    source: "ytmusic",
    videoId: "abc12345678",
    songUrl: "https://music.youtube.com/watch?v=abc12345678",
    timestamp: 100_000,
    ...overrides,
  };
}

test("shouldSendStateUpdate suppresses normal playback ticks and duplicate seeks, triggers on 16s heartbeat", () => {
  const prev = makeState({ currentTime: 10, timestamp: 100_000 });
  const t4 = makeState({ currentTime: 14.1, timestamp: 104_000 });
  const t12 = makeState({ currentTime: 22.0, timestamp: 112_000 });
  const dupSeek = makeState({ currentTime: 10.5, timestamp: 100_800 });
  assert.equal(shouldSendStateUpdate(prev, t4, 104_000), false);
  assert.equal(shouldSendStateUpdate(prev, t12, 112_000), false);
  assert.equal(shouldSendStateUpdate(prev, dupSeek, 100_800), false);
});

test("shouldSendStateUpdate triggers on track change, duration resolution, pause toggle, real seek, and 16s heartbeat", () => {
  const prev = makeState({ currentTime: 10, duration: 0, timestamp: 100_000 });

  // Duration resolves from 0 -> 120
  assert.equal(shouldSendStateUpdate(prev, makeState({ currentTime: 10.5, duration: 120 }), 100_500), true);

  const playing = makeState({ currentTime: 10, duration: 120, timestamp: 100_000 });
  // Track change
  assert.equal(shouldSendStateUpdate(playing, makeState({ title: "New Song", currentTime: 0 }), 105_000), true);
  // Real seek (> 3.5s off projected time)
  assert.equal(shouldSendStateUpdate(playing, makeState({ currentTime: 45 }), 102_000), true);
  // Pause change
  assert.equal(shouldSendStateUpdate(playing, makeState({ currentTime: 12, paused: true }), 102_000), true);
  // 16s heartbeat while playing (aligned just above Discord's 15s SET_ACTIVITY window)
  assert.equal(shouldSendStateUpdate(playing, makeState({ currentTime: 26 }), 116_000), true);
});

test("cleanArtistName strips trailing ' - Topic' case-insensitively without mangling normal artists", () => {
  assert.equal(cleanArtistName("S3RL - Topic"), "S3RL");
  assert.equal(cleanArtistName("Daft Punk - topic"), "Daft Punk");
  assert.equal(cleanArtistName("Porter Robinson-Topic"), "Porter Robinson");
  assert.equal(cleanArtistName("Topic"), "Topic");
  assert.equal(cleanArtistName("Ado"), "Ado");
  assert.equal(cleanArtistName(""), "");
});
