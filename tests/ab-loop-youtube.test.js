"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const { normalizeAbLoop, shouldLoopBack } = require("../src/shared/ab-loop-core");
const {
  extractYoutubeVideoId,
  parseExplicitYoutubeUrl,
  buildYoutubeNavTarget,
} = require("../src/shared/youtube-url-core");

test("normalizeAbLoop and shouldLoopBack validate points and trigger at point B", () => {
  assert.deepEqual(normalizeAbLoop(null), { a: null, b: null, active: false });
  assert.deepEqual(normalizeAbLoop({ a: 10, b: 10 }), { a: 10, b: null, active: false });
  assert.deepEqual(normalizeAbLoop({ a: 25, b: 12 }), { a: 12, b: 25, active: true });
  assert.deepEqual(normalizeAbLoop({ a: 12.345, b: 30.678 }), { a: 12.35, b: 30.68, active: true });

  const loop = normalizeAbLoop({ a: 15, b: 45 });
  assert.equal(shouldLoopBack(loop, 14.9, false), false);
  assert.equal(shouldLoopBack(loop, 30, false), false);
  assert.equal(shouldLoopBack(loop, 45, false), true);
  assert.equal(shouldLoopBack(loop, 45.4, false), true);
  assert.equal(shouldLoopBack(loop, 45.4, true), false, "must not seek while paused");
  assert.equal(shouldLoopBack({ a: 15, b: null, active: false }, 45, false), false);
});

test("extractYoutubeVideoId parses standard, short, protocol-less, wrapped, and share-text URLs safely", () => {
  assert.equal(extractYoutubeVideoId("https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=42s"), "dQw4w9WgXcQ");
  assert.equal(extractYoutubeVideoId("https://youtu.be/obLSGG-oEyw"), "obLSGG-oEyw");
  assert.equal(extractYoutubeVideoId("https://youtu.be/obLSGG-oEyw?si=abc123"), "obLSGG-oEyw");
  assert.equal(extractYoutubeVideoId("youtu.be/obLSGG-oEyw"), "obLSGG-oEyw");
  assert.equal(extractYoutubeVideoId("www.youtu.be/obLSGG-oEyw"), "obLSGG-oEyw");
  assert.equal(extractYoutubeVideoId('"https://youtu.be/obLSGG-oEyw"'), "obLSGG-oEyw");
  assert.equal(extractYoutubeVideoId("<https://youtu.be/obLSGG-oEyw>"), "obLSGG-oEyw");
  assert.equal(extractYoutubeVideoId("https://youtu.be/obLSGG-oEyw\u200B"), "obLSGG-oEyw");
  assert.equal(extractYoutubeVideoId("Laufey - Lover Girl https://youtu.be/obLSGG-oEyw?si=xyz"), "obLSGG-oEyw");
  assert.equal(extractYoutubeVideoId("https://youtu.be/shorts/obLSGG-oEyw"), "obLSGG-oEyw");
  assert.equal(extractYoutubeVideoId("https://www.youtube.com/shorts/dQw4w9WgXcQ"), "dQw4w9WgXcQ");
  assert.equal(extractYoutubeVideoId("https://music.youtube.com/watch?v=dQw4w9WgXcQ"), "dQw4w9WgXcQ");
  assert.equal(extractYoutubeVideoId("music.youtube.com/watch?v=dQw4w9WgXcQ"), "dQw4w9WgXcQ");
  assert.equal(extractYoutubeVideoId("https://www.youtube.com/v/obLSGG-oEyw"), "obLSGG-oEyw");
  assert.equal(
    extractYoutubeVideoId("https://www.youtube.com/attribution_link?u=%2Fwatch%3Fv%3DobLSGG-oEyw"),
    "obLSGG-oEyw"
  );
  assert.equal(extractYoutubeVideoId("dQw4w9WgXcQ"), "dQw4w9WgXcQ");
  assert.equal(extractYoutubeVideoId("javascript:alert(1)"), null);
  assert.equal(extractYoutubeVideoId("https://evil.example.com/watch?v=dQw4w9WgXcQ"), null);
  assert.equal(extractYoutubeVideoId("niche touhou eurobeat mix"), null);
});

test("parseExplicitYoutubeUrl ignores plain 11-char words and preserves timestamps/playlists", () => {
  assert.equal(parseExplicitYoutubeUrl("instruments"), null);
  assert.deepEqual(parseExplicitYoutubeUrl("https://youtu.be/obLSGG-oEyw?t=1m30s"), {
    mode: "ytm_video",
    videoId: "obLSGG-oEyw",
    url: "https://music.youtube.com/watch?v=obLSGG-oEyw&t=90",
  });
  assert.deepEqual(
    parseExplicitYoutubeUrl("https://www.youtube.com/playlist?list=PL1234567890abcdef"),
    {
      mode: "ytm_playlist",
      videoId: null,
      listId: "PL1234567890abcdef",
      url: "https://music.youtube.com/playlist?list=PL1234567890abcdef",
    }
  );
});

test("buildYoutubeNavTarget routes video IDs directly to YTM and search terms to YouTube results", () => {
  assert.deepEqual(buildYoutubeNavTarget("https://youtu.be/dQw4w9WgXcQ"), {
    mode: "ytm_video",
    videoId: "dQw4w9WgXcQ",
    url: "https://music.youtube.com/watch?v=dQw4w9WgXcQ",
  });
  assert.deepEqual(buildYoutubeNavTarget("youtu.be/obLSGG-oEyw"), {
    mode: "ytm_video",
    videoId: "obLSGG-oEyw",
    url: "https://music.youtube.com/watch?v=obLSGG-oEyw",
  });
  assert.deepEqual(buildYoutubeNavTarget("niche vocaloid cover"), {
    mode: "yt_search",
    videoId: null,
    url: "https://www.youtube.com/results?search_query=niche+vocaloid+cover",
  });
  assert.equal(buildYoutubeNavTarget("   "), null);
});
