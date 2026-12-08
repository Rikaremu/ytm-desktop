"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const { DEFAULT_SETTINGS, normalizeSettings, pickYtmSettings } = require("../src/shared/settings-schema");
const { formatCompactCount } = require("../src/shared/ryd-core");
const { createRydClient } = require("../src/main/ryd");
const { isContinueWatchingPrompt } = require("../src/shared/nonstop-core");

test("settings defaults enable nonStop and returnDislike and expose both to YTM preload", () => {
  assert.equal(DEFAULT_SETTINGS.nonStop, true);
  assert.equal(DEFAULT_SETTINGS.returnDislike, true);

  const custom = normalizeSettings({ nonStop: false, returnDislike: false });
  assert.equal(custom.nonStop, false);
  assert.equal(custom.returnDislike, false);

  const ytm = pickYtmSettings(custom);
  assert.equal(ytm.nonStop, false);
  assert.equal(ytm.returnDislike, false);
});

test("formatCompactCount formats dislike numbers cleanly like YouTube", () => {
  assert.equal(formatCompactCount(0), "0");
  assert.equal(formatCompactCount(42), "42");
  assert.equal(formatCompactCount(999), "999");
  assert.equal(formatCompactCount(1250), "1.2K");
  assert.equal(formatCompactCount(15400), "15K");
  assert.equal(formatCompactCount(1_250_000), "1.2M");
  assert.equal(formatCompactCount(12_400_000), "12M");
  assert.equal(formatCompactCount(-5), "");
  assert.equal(formatCompactCount(NaN), "");
});

test("createRydClient fetches votes with AbortSignal, caches in LRU, validates videoId, and fails silently", async () => {
  let calls = 0;
  let seenSignal = null;
  const client = createRydClient({
    fetchFn: async (url, opts) => {
      calls += 1;
      seenSignal = opts && opts.signal;
      assert.equal(url, "https://returnyoutubedislikeapi.com/votes?videoId=dQw4w9WgXcQ");
      return {
        ok: true,
        status: 200,
        json: async () => ({
          id: "dQw4w9WgXcQ",
          likes: 18_500_000,
          dislikes: 452_100,
          rating: 4.9,
          viewCount: 1_600_000_000,
        }),
      };
    },
  });

  const first = await client.getVotes("dQw4w9WgXcQ");
  assert.equal(calls, 1);
  assert.ok(seenSignal instanceof AbortSignal);
  assert.deepEqual(first, {
    videoId: "dQw4w9WgXcQ",
    likes: 18_500_000,
    dislikes: 452_100,
    rating: 4.9,
    viewCount: 1_600_000_000,
  });

  // Second call hits cache
  const second = await client.getVotes("dQw4w9WgXcQ");
  assert.equal(calls, 1);
  assert.equal(second.dislikes, 452_100);

  // Invalid video ID skips network
  assert.equal(await client.getVotes("bad/id"), null);
  assert.equal(calls, 1);

  // 500 or network throw returns null silently
  const errClient = createRydClient({
    fetchFn: async () => ({ ok: false, status: 500, json: async () => ({}) }),
  });
  assert.equal(await errClient.getVotes("dQw4w9WgXcQ"), null);

  const throwClient = createRydClient({
    fetchFn: async () => {
      throw new Error("timeout");
    },
  });
  assert.equal(await throwClient.getVotes("dQw4w9WgXcQ"), null);
});

test("isContinueWatchingPrompt matches YouTube idle-pause prompts and rejects destructive dialogs", () => {
  assert.equal(isContinueWatchingPrompt("Video paused. Continue watching? Yes"), true);
  assert.equal(isContinueWatchingPrompt("Audio paused. Continue listening? Yes"), true);
  assert.equal(isContinueWatchingPrompt("Still listening?"), true);
  assert.equal(isContinueWatchingPrompt("Delete playlist? This action cannot be undone."), false);
  assert.equal(isContinueWatchingPrompt("Remove from library?"), false);
  assert.equal(isContinueWatchingPrompt(""), false);
});

test("ytm-preload does not import from src/main", () => {
  const preloadSrc = fs.readFileSync(
    path.join(__dirname, "../src/preload/ytm-preload.js"),
    "utf8"
  );
  assert.doesNotMatch(preloadSrc, /require\(["']\.\.\/main\//);
});
