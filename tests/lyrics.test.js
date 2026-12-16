"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const { parseLrc, findActiveLineIndex, cleanTrackTitle } = require("../src/shared/lyrics-core");
const { createLyricsClient } = require("../src/main/lyrics");

test("parseLrc parses standard and multi-timestamp LRC lines sorted by time", () => {
  const lrc = [
    "[ar:Daft Punk]",
    "[00:12.50]Around the world",
    "[00:05.00][00:20.25]Intro hook",
    "[01:02.100]Chorus line",
    "[00:15.00]   ",
  ].join("\n");

  const lines = parseLrc(lrc);
  assert.deepEqual(lines, [
    { timeSec: 5, text: "Intro hook" },
    { timeSec: 12.5, text: "Around the world" },
    { timeSec: 20.25, text: "Intro hook" },
    { timeSec: 62.1, text: "Chorus line" },
  ]);
  assert.deepEqual(parseLrc(""), []);
  assert.deepEqual(parseLrc(null), []);
});

test("findActiveLineIndex returns the latest line at or before currentTime", () => {
  const lines = [
    { timeSec: 5, text: "A" },
    { timeSec: 12.5, text: "B" },
    { timeSec: 25, text: "C" },
  ];
  assert.equal(findActiveLineIndex(lines, 0), -1);
  assert.equal(findActiveLineIndex(lines, 5), 0);
  assert.equal(findActiveLineIndex(lines, 12.4), 0);
  assert.equal(findActiveLineIndex(lines, 12.5), 1);
  assert.equal(findActiveLineIndex(lines, 99), 2);
});

test("cleanTrackTitle removes YouTube video suffixes without mangling real titles", () => {
  assert.equal(cleanTrackTitle("Nightcall (Official Music Video)"), "Nightcall");
  assert.equal(cleanTrackTitle("Gimme Love [Official Audio]"), "Gimme Love");
  assert.equal(cleanTrackTitle("Shelter (feat. Madeon) (Lyric Video)"), "Shelter");
  assert.equal(cleanTrackTitle("Track (Remix)"), "Track (Remix)");
});

test("createLyricsClient fetches exact LRCLIB match, falls back to search, caches, and fails silently", async () => {
  const urls = [];
  const client = createLyricsClient({
    appVersion: "1.1.0",
    fetchFn: async (url, opts) => {
      urls.push(url);
      assert.ok(opts && opts.signal instanceof AbortSignal);
      assert.match(opts.headers["User-Agent"], /YTM-Desktop-by-Rika\/1\.1\.0/);
      if (url.includes("/api/get?") && url.includes("Exact")) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            syncedLyrics: "[00:01.00]Hello\n[00:05.00]World",
            plainLyrics: "Hello\nWorld",
            instrumental: false,
          }),
        };
      }
      if (url.includes("/api/get?")) {
        return { ok: false, status: 404, json: async () => ({}) };
      }
      if (url.includes("/api/search?")) {
        return {
          ok: true,
          status: 200,
          json: async () => [
            { duration: 240, syncedLyrics: null, plainLyrics: "Wrong length" },
            { duration: 182, syncedLyrics: "[00:02.00]Matched line", plainLyrics: "Matched line" },
          ],
        };
      }
      return { ok: false, status: 500, json: async () => ({}) };
    },
  });

  const exact = await client.getLyrics({ title: "Exact Song", artist: "Artist", duration: 180 });
  assert.equal(exact.found, true);
  assert.equal(exact.synced, true);
  assert.equal(exact.lines.length, 2);

  // Second call hits cache
  const cached = await client.getLyrics({ title: "Exact Song", artist: "Artist", duration: 180 });
  assert.equal(cached.lines.length, 2);
  assert.equal(urls.length, 1);

  // Missing exact match falls back to /api/search with cleaned title and picks closest duration
  const fallback = await client.getLyrics({
    title: "Fallback Song (Official Video)",
    artist: "Artist",
    duration: 180,
  });
  assert.equal(fallback.found, true);
  assert.equal(fallback.lines[0].text, "Matched line");
  assert.equal(urls.length, 3);

  // Network error returns clean not-found without throwing
  const offline = createLyricsClient({
    fetchFn: async () => {
      throw new Error("ENOTFOUND");
    },
  });
  const res = await offline.getLyrics({ title: "Any", artist: "Any", duration: 180 });
  assert.equal(res.found, false);
});
