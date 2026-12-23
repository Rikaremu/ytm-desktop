"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const { normalizeAbLoop, shouldLoopBack } = require("../src/shared/ab-loop-core");
const {
  extractYoutubeVideoId,
  parseExplicitYoutubeUrl,
  buildYoutubeNavTarget,
} = require("../src/shared/youtube-url-core");
const {
  classifyYtmPlayerResponse,
  extractYoutubeSearchVideos,
  buildExternalYoutubeWatchUrl,
  createYtLinkResolver,
} = require("../src/main/yt-link-resolver");

test("normalizeAbLoop and shouldLoopBack validate points and trigger at point B", () => {
  assert.deepEqual(normalizeAbLoop(null), { a: null, b: null, active: false });
  assert.deepEqual(normalizeAbLoop({ a: 10, b: 10 }), { a: 10, b: null, active: false });
  assert.deepEqual(normalizeAbLoop({ a: 25, b: 12 }), { a: 12, b: 25, active: true });
  assert.deepEqual(normalizeAbLoop({ a: 12.345, b: 30.678 }), { a: 12.345, b: 30.678, active: true });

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
    startSec: 90,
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

test("buildYoutubeNavTarget routes video IDs directly to YTM and search terms to YouTube Music search", () => {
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
    mode: "ytm_search",
    videoId: null,
    url: "https://music.youtube.com/search?q=niche+vocaloid+cover",
  });
  assert.equal(buildYoutubeNavTarget("   "), null);
});

test("classifyYtmPlayerResponse distinguishes playable Music tracks, non-music uploads, and missing videos", () => {
  const nonMusic = classifyYtmPlayerResponse(
    {
      playabilityStatus: { status: "UNPLAYABLE", reason: "Video unavailable" },
      videoDetails: {
        title: "S3RL One More best part loop",
        author: "Maxwellthecat",
        thumbnail: { thumbnails: [{ url: "https://i.ytimg.com/vi/85HZmVu-Nao/hqdefault.jpg", width: 480 }] },
      },
      microformat: { microformatDataRenderer: { category: "People & Blogs" } },
    },
    "85HZmVu-Nao"
  );
  assert.equal(nonMusic.found, true);
  assert.equal(nonMusic.availableOnYtm, false);
  assert.equal(nonMusic.canPlayInYtm, true);
  assert.equal(nonMusic.playableViaWebFallback, true);
  assert.equal(nonMusic.title, "S3RL One More best part loop");
  assert.equal(nonMusic.author, "Maxwellthecat");
  assert.match(nonMusic.reason, /People & Blogs/);

  const playable = classifyYtmPlayerResponse(
    {
      playabilityStatus: { status: "UNPLAYABLE", reason: "The page needs to be reloaded." },
      videoDetails: { title: "Lover Girl", author: "Laufey" },
      microformat: { microformatDataRenderer: { category: "Music" } },
    },
    "obLSGG-oEyw"
  );
  assert.equal(playable.found, true);
  assert.equal(playable.availableOnYtm, true);
  assert.equal(playable.canPlayInYtm, true);
  assert.equal(playable.playableViaWebFallback, false);
  assert.equal(playable.title, "Lover Girl");

  const missing = classifyYtmPlayerResponse(
    { playabilityStatus: { status: "ERROR", reason: "Video unavailable" } },
    "zzzzzzzzzzz"
  );
  assert.equal(missing.found, false);
  assert.equal(missing.availableOnYtm, false);
  assert.equal(missing.canPlayInYtm, false);
});

test("buildExternalYoutubeWatchUrl validates video IDs strictly and preserves start timestamps", () => {
  assert.equal(
    buildExternalYoutubeWatchUrl("85HZmVu-Nao", 42),
    "https://www.youtube.com/watch?v=85HZmVu-Nao&t=42"
  );
  assert.equal(buildExternalYoutubeWatchUrl("javascript:alert(1)"), null);
  assert.equal(buildExternalYoutubeWatchUrl("short"), null);
});

test("createYtLinkResolver caches results, marks unavailable overrides, and handles playlists", async () => {
  let calls = 0;
  const resolver = createYtLinkResolver({
    fetchFn: async () => {
      calls += 1;
      return {
        ok: true,
        json: async () => ({
          playabilityStatus: { status: "UNPLAYABLE", reason: "Video unavailable" },
          videoDetails: { title: "S3RL One More best part loop", author: "Maxwellthecat" },
          microformat: { microformatDataRenderer: { category: "People & Blogs" } },
        }),
      };
    },
  });

  const first = await resolver.resolveInput("https://www.youtube.com/watch?v=85HZmVu-Nao&t=15s");
  assert.equal(first.kind, "video");
  assert.equal(first.found, true);
  assert.equal(first.availableOnYtm, false);
  assert.equal(first.canPlayInYtm, true);
  assert.equal(first.playableViaWebFallback, true);
  assert.equal(first.youtubeUrl, "https://www.youtube.com/watch?v=85HZmVu-Nao&t=15");
  assert.equal(calls, 1);

  const second = await resolver.resolveInput("https://youtu.be/85HZmVu-Nao");
  assert.equal(second.title, "S3RL One More best part loop");
  assert.equal(calls, 1, "should serve from cache");

  resolver.markUnavailable("85HZmVu-Nao");
  const afterFail = await resolver.resolveInput("https://youtu.be/85HZmVu-Nao");
  assert.equal(afterFail.canPlayInYtm, false);
  assert.equal(afterFail.playableViaWebFallback, false);

  const pl = await resolver.resolveInput("https://www.youtube.com/playlist?list=PL1234567890abcdef");
  assert.equal(pl.kind, "playlist");
  assert.equal(pl.availableOnYtm, true);
  assert.equal(pl.canPlayInYtm, true);
});

test("extractYoutubeSearchVideos parses runs/simpleText, deduplicates, validates IDs & thumbnails, and respects limit", () => {
  const sample = {
    contents: {
      twoColumnSearchResultsRenderer: {
        primaryContents: {
          sectionListRenderer: {
            contents: [
              {
                itemSectionRenderer: {
                  contents: [
                    {
                      videoRenderer: {
                        videoId: "85HZmVu-Nao",
                        title: { runs: [{ text: "S3RL One More best part loop" }] },
                        ownerText: { runs: [{ text: "Maxwellthecat" }] },
                        lengthText: { simpleText: "3:12" },
                        thumbnail: {
                          thumbnails: [
                            { url: "https://evil.example/a.jpg", width: 999 },
                            { url: "https://i.ytimg.com/vi/85HZmVu-Nao/hqdefault.jpg", width: 480 },
                          ],
                        },
                      },
                    },
                    {
                      videoRenderer: {
                        videoId: "85HZmVu-Nao",
                        title: { simpleText: "Duplicate should be skipped" },
                      },
                    },
                    {
                      videoRenderer: {
                        videoId: "bad_id",
                        title: { simpleText: "Invalid ID should be skipped" },
                      },
                    },
                    {
                      videoRenderer: {
                        videoId: "dyizP5qrJP0",
                        title: { simpleText: "Raiponce - Fleur aux pétales d'or" },
                        longBylineText: { runs: [{ text: "Disney FR Fan" }] },
                        lengthText: { simpleText: "1:04" },
                        thumbnail: { thumbnails: [{ url: "javascript:alert(1)", width: 100 }] },
                      },
                    },
                    {
                      videoRenderer: {
                        videoId: "obLSGG-oEyw",
                        title: { simpleText: "Third video beyond limit" },
                      },
                    },
                  ],
                },
              },
            ],
          },
        },
      },
    },
  };

  const out = extractYoutubeSearchVideos(sample, 2);
  assert.equal(out.length, 2);
  assert.deepEqual(out[0], {
    videoId: "85HZmVu-Nao",
    title: "S3RL One More best part loop",
    author: "Maxwellthecat",
    duration: "3:12",
    thumbnailUrl: "https://i.ytimg.com/vi/85HZmVu-Nao/hqdefault.jpg",
    ytmUrl: "https://music.youtube.com/watch?v=85HZmVu-Nao",
  });
  assert.equal(out[1].videoId, "dyizP5qrJP0");
  assert.equal(out[1].author, "Disney FR Fan");
  assert.equal(
    out[1].thumbnailUrl,
    "https://i.ytimg.com/vi/dyizP5qrJP0/hqdefault.jpg",
    "unsafe thumbnail URL must fall back to ytimg.com"
  );
});

test("createYtLinkResolver.searchVideos queries WEB videos-only endpoint, caches results, and handles short/error queries", async () => {
  let calls = 0;
  let lastBody = null;
  const resolver = createYtLinkResolver({
    fetchFn: async (_url, opts) => {
      calls += 1;
      lastBody = JSON.parse(opts.body);
      return {
        ok: true,
        json: async () => ({
          contents: [
            {
              videoRenderer: {
                videoId: "85HZmVu-Nao",
                title: { runs: [{ text: "S3RL One More best part loop" }] },
                ownerText: { runs: [{ text: "Maxwellthecat" }] },
                lengthText: { simpleText: "3:12" },
              },
            },
          ],
        }),
      };
    },
  });

  assert.deepEqual(await resolver.searchVideos("a", 5), []);
  assert.equal(calls, 0);

  const first = await resolver.searchVideos("S3RL One More best part loop", 5);
  assert.equal(first.length, 1);
  assert.equal(first[0].videoId, "85HZmVu-Nao");
  assert.equal(lastBody.params, "EgIQAQ%3D%3D");
  assert.equal(lastBody.context.client.clientName, "WEB");
  assert.equal(calls, 1);

  const cached = await resolver.searchVideos("  s3rl one more best part loop ", 5);
  assert.equal(cached.length, 1);
  assert.equal(calls, 1, "case-insensitive trimmed query should hit searchCache");

  const failingResolver = createYtLinkResolver({
    fetchFn: async () => {
      throw new Error("offline");
    },
  });
  assert.deepEqual(await failingResolver.searchVideos("offline query", 5), []);
});

test("YTM preload overlays never assign innerHTML (required by music.youtube.com Trusted Types CSP)", () => {
  const fs = require("node:fs");
  const path = require("node:path");
  for (const rel of [
    "../src/preload/ytm-preload.js",
    "../src/preload/ytm-link-card.js",
    "../src/preload/ytm-playlist-tools.js",
  ]) {
    const src = fs.readFileSync(path.join(__dirname, rel), "utf8");
    assert.doesNotMatch(src, /\.innerHTML\s*=/, `${rel} must not assign .innerHTML under Trusted Types CSP`);
  }
  const linkCardSrc = fs.readFileSync(path.join(__dirname, "../src/preload/ytm-link-card.js"), "utf8");
  assert.match(linkCardSrc, /ytm-desktop-yt-dropdown/, "dropdown YouTube search container must exist");
  assert.match(linkCardSrc, /ytm-desktop-yt-search-shelf/, "search results page YouTube shelf must exist");
});
