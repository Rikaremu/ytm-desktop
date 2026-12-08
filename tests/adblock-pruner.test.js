"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const { prunePlayerAds, isPlayerEndpoint, findSkipSegment } = require("../src/shared/ad-pruner-core");
const { hashVideoIdPrefix, createSponsorBlockClient } = require("../src/main/sponsorblock");

test("prunePlayerAds removes ad fields while preserving videoDetails and streamingData", () => {
  const payload = {
    videoDetails: { videoId: "dQw4w9WgXcQ", title: "Track" },
    streamingData: { formats: [{ itag: 251 }] },
    playabilityStatus: { status: "OK" },
    adPlacements: [{ adPlacementRenderer: {} }],
    playerAds: [{ playerLegacyDesktopWatchAdsRenderer: {} }],
    adSlots: [{ adSlotRenderer: {} }],
    adBreakHeartbeatParams: "abc123",
  };
  const out = prunePlayerAds(payload);
  assert.equal(out.adPlacements, undefined);
  assert.equal(out.playerAds, undefined);
  assert.equal(out.adSlots, undefined);
  assert.equal(out.adBreakHeartbeatParams, undefined);
  assert.deepEqual(out.videoDetails, { videoId: "dQw4w9WgXcQ", title: "Track" });
  assert.deepEqual(out.streamingData, { formats: [{ itag: 251 }] });
});

test("prunePlayerAds passes through null, primitives, and non-player objects untouched", () => {
  assert.equal(prunePlayerAds(null), null);
  assert.equal(prunePlayerAds("hello"), "hello");
  const other = { items: [1, 2, 3] };
  assert.deepEqual(prunePlayerAds(other), { items: [1, 2, 3] });
});

test("isPlayerEndpoint matches /youtubei/v1/player and /youtubei/v1/next only", () => {
  assert.equal(isPlayerEndpoint("https://music.youtube.com/youtubei/v1/player?prettyPrint=false"), true);
  assert.equal(isPlayerEndpoint("/youtubei/v1/next?key=abc"), true);
  assert.equal(isPlayerEndpoint("https://music.youtube.com/youtubei/v1/browse"), false);
  assert.equal(isPlayerEndpoint(""), false);
});

test("hashVideoIdPrefix returns exact 4-char lowercase SHA-256 hex prefix", () => {
  const prefix = hashVideoIdPrefix("dQw4w9WgXcQ");
  assert.match(prefix, /^[0-9a-f]{4}$/);
  assert.equal(prefix, "5f6b");
});

test("createSponsorBlockClient fetches via k-anonymity prefix, filters video & categories, caches, and handles errors silently", async () => {
  let calls = 0;
  const client = createSponsorBlockClient({
    fetchFn: async (url) => {
      calls += 1;
      assert.match(url, /^https:\/\/sponsor\.ajay\.app\/api\/skipSegments\/5f6b/);
      return {
        ok: true,
        status: 200,
        json: async () => [
          {
            videoID: "otherVideo1",
            segments: [{ UUID: "u0", category: "sponsor", segment: [0, 10] }],
          },
          {
            videoID: "dQw4w9WgXcQ",
            segments: [
              { UUID: "u1", category: "sponsor", segment: [10, 25] },
              { UUID: "u2", category: "filler", segment: [30, 40] },
              { UUID: "u3", category: "music_offtopic", segment: [180, 210] },
            ],
          },
        ],
      };
    },
  });

  const segs1 = await client.getSegments("dQw4w9WgXcQ", ["sponsor", "music_offtopic"]);
  assert.equal(calls, 1);
  assert.deepEqual(
    segs1.map((s) => s.UUID),
    ["u1", "u3"]
  );

  // Second lookup hits LRU cache without fetching again
  const segs2 = await client.getSegments("dQw4w9WgXcQ", ["sponsor", "music_offtopic"]);
  assert.equal(calls, 1);
  assert.equal(segs2.length, 2);

  // Error responses (404, 500, throw) fail silently with []
  const errClient = createSponsorBlockClient({
    fetchFn: async () => ({ ok: false, status: 500, json: async () => ({}) }),
  });
  assert.deepEqual(await errClient.getSegments("dQw4w9WgXcQ", ["sponsor"]), []);

  const throwClient = createSponsorBlockClient({
    fetchFn: async () => {
      throw new Error("network down");
    },
  });
  assert.deepEqual(await throwClient.getSegments("dQw4w9WgXcQ", ["sponsor"]), []);
});

test("findSkipSegment triggers once per UUID and avoids repeat-skip loop", () => {
  const segs = [{ UUID: "u1", category: "sponsor", segment: [10, 25] }];
  const skipped = new Set();

  const hit = findSkipSegment(segs, 10.2, skipped);
  assert.equal(hit.UUID, "u1");
  skipped.add(hit.UUID);

  // Even if timeupdate fires again inside the segment, skipped UUID prevents looping
  assert.equal(findSkipSegment(segs, 10.5, skipped), null);
  // Near end within 0.35s guard does not trigger
  assert.equal(findSkipSegment(segs, 24.8, new Set()), null);
});

test("createSponsorBlockClient rejects empty UUID segments and passes AbortSignal timeout", async () => {
  let seenSignal = null;
  const client = createSponsorBlockClient({
    fetchFn: async (_url, opts) => {
      seenSignal = opts && opts.signal;
      return {
        ok: true,
        status: 200,
        json: async () => [
          {
            videoID: "dQw4w9WgXcQ",
            segments: [
              { UUID: "", category: "sponsor", segment: [5, 15] },
              { UUID: "valid-uuid", category: "sponsor", segment: [20, 30] },
            ],
          },
        ],
      };
    },
  });
  const segs = await client.getSegments("dQw4w9WgXcQ", ["sponsor"]);
  assert.ok(seenSignal instanceof AbortSignal);
  assert.deepEqual(segs.map((s) => s.UUID), ["valid-uuid"]);
});
