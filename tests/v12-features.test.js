"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const {
  applyVolumeCurve,
  invertVolumeCurve,
  stepLinearVolume,
} = require("../src/shared/volume-core");
const { clampPlaybackRate } = require("../src/shared/speed-core");
const {
  parseDurationText,
  matchesPlaylistFilter,
  sortPlaylistEntries,
} = require("../src/shared/playlist-tools-core");
const {
  parseCsvRows,
  parseTrackList,
  buildWatchVideosUrl,
} = require("../src/shared/playlist-importer-core");
const { createPlaylistImporter } = require("../src/main/playlist-importer");
const {
  extractPaletteFromBitmap,
  buildDynamicThemeCss,
} = require("../src/shared/theme-color-core");
const {
  shouldSubmitListenBrainz,
  buildListenPayload,
} = require("../src/shared/listenbrainz-core");
const { createListenBrainzClient } = require("../src/main/listenbrainz");
const {
  clampCompanionPort,
  serializeNowPlaying,
  buildOverlayScript,
  buildOverlayHtml,
} = require("../src/shared/companion-api-core");
const { createCompanionApiServer } = require("../src/main/companion-api");
const { extractDeepLinkFromArgv, parseDeepLinkUrl } = require("../src/shared/deep-link-core");
const { isValidAccelerator, normalizeHotkeys, DEFAULT_HOTKEYS } = require("../src/shared/hotkeys-core");
const { pickYtmSettings, normalizeSettings } = require("../src/shared/settings-schema");

test("volume-core applies perceptual exponential curve, inverts cleanly, and steps accurately", () => {
  assert.equal(applyVolumeCurve(0.5, false), 0.5);
  const expHalf = applyVolumeCurve(0.5, true);
  assert.ok(expHalf > 0.15 && expHalf < 0.3, `expected quiet perceptual midpoint, got ${expHalf}`);
  assert.ok(Math.abs(invertVolumeCurve(expHalf, true) - 0.5) < 0.001);
  assert.equal(stepLinearVolume(0.5, 1, 2), 0.52);
  assert.equal(stepLinearVolume(0.5, -1, 5), 0.45);
  assert.equal(stepLinearVolume(0.01, -1, 5), 0);
  assert.equal(stepLinearVolume(0.99, 1, 5), 1);
});

test("speed-core clamps playback rate to [0.0625, 16] with millisecond precision", () => {
  assert.equal(clampPlaybackRate(1), 1);
  assert.equal(clampPlaybackRate(0.01), 0.063);
  assert.equal(clampPlaybackRate(25.45), 16);
  assert.equal(clampPlaybackRate(1.23), 1.23);
  assert.equal(clampPlaybackRate(2.5), 2.5);
  assert.equal(clampPlaybackRate("bad"), 1);
});

test("playlist-tools-core parses durations, filters multi-word queries, and sorts reversibly", () => {
  assert.equal(parseDurationText("3:42"), 222);
  assert.equal(parseDurationText("1:02:10"), 3730);
  assert.equal(parseDurationText("LIVE"), 0);

  const items = [
    { origIndex: 0, title: "Zebra", artist: "Beta", album: "One", durationSec: 210 },
    { origIndex: 1, title: "Alpha", artist: "Gamma", album: "Two", durationSec: 120 },
    { origIndex: 2, title: "Middle", artist: "Alpha Band", album: "Three", durationSec: 300 },
  ];
  assert.equal(matchesPlaylistFilter(items[2], "alpha middle"), true);
  assert.equal(matchesPlaylistFilter(items[0], "alpha"), false);

  assert.deepEqual(
    sortPlaylistEntries(items, "title_asc").map((x) => x.title),
    ["Alpha", "Middle", "Zebra"]
  );
  assert.deepEqual(
    sortPlaylistEntries(items, "dur_desc").map((x) => x.durationSec),
    [300, 210, 120]
  );
  assert.deepEqual(
    sortPlaylistEntries(sortPlaylistEntries(items, "title_asc"), "original").map((x) => x.origIndex),
    [0, 1, 2]
  );
});

test("playlist-importer parses Exportify CSV, M3U, and plain text, and resolves tracks", async () => {
  const csv = [
    'Track URI,Track Name,Artist Name(s),Album Name',
    'spotify:track:1,"Lover Girl, Live",Laufey,"A Matter of Time"',
    'spotify:track:2,Night Dancer,imase,Single',
  ].join("\n");
  assert.equal(parseCsvRows(csv).length, 3);
  const parsed = parseTrackList(csv);
  assert.equal(parsed.format, "csv");
  assert.equal(parsed.tracks.length, 2);
  assert.equal(parsed.tracks[0].title, "Lover Girl, Live");
  assert.equal(parsed.tracks[0].artist, "Laufey");

  const m3u = "#EXTM3U\n#EXTINF:180,Daft Punk - Digital Love\n/music/dl.mp3\nS3RL - MTC";
  const parsedM3u = parseTrackList(m3u);
  assert.equal(parsedM3u.tracks.length, 3);
  assert.equal(parsedM3u.tracks[0].artist, "Daft Punk");
  assert.equal(parsedM3u.tracks[0].title, "Digital Love");

  assert.equal(
    buildWatchVideosUrl(["obLSGG-oEyw", "bad", "dQw4w9WgXcQ"]),
    "https://www.youtube.com/watch_videos?video_ids=obLSGG-oEyw,dQw4w9WgXcQ"
  );

  const importer = createPlaylistImporter({
    fetchFn: async () => ({
      ok: true,
      json: async () => ({ contents: { nested: { videoId: "obLSGG-oEyw" } } }),
    }),
  });
  const res = await importer.resolveTracks(parsed.tracks);
  assert.equal(res.matched, 2);
  assert.equal(res.queueUrl, "https://www.youtube.com/watch_videos?video_ids=obLSGG-oEyw,obLSGG-oEyw");
});

test("theme-color-core extracts vibrant palette from BGRA bitmap and builds CSS", () => {
  // 2 pixels: pure black + vibrant emerald green in BGRA (B=84, G=185, R=29, A=255)
  const buf = Buffer.from([0, 0, 0, 255, 84, 185, 29, 255]);
  const pal = extractPaletteFromBitmap(buf, { isBgra: true });
  assert.ok(pal && /^#[0-9a-f]{6}$/.test(pal.accent));
  assert.ok(/^#[0-9a-f]{6}$/.test(pal.bg));
  const css = buildDynamicThemeCss(pal);
  assert.ok(css.includes(pal.accent));
  assert.ok(css.includes(pal.bg));
});

test("listenbrainz-core and client validate tokens, send playing_now, and submit once at threshold", async () => {
  const track = {
    type: "STATE",
    videoId: "obLSGG-oEyw",
    title: "Lover Girl",
    artist: "Laufey",
    duration: 170,
    paused: false,
    isLive: false,
    songUrl: "https://music.youtube.com/watch?v=obLSGG-oEyw",
  };
  assert.equal(shouldSubmitListenBrainz(track, 50), false);
  assert.equal(shouldSubmitListenBrainz(track, 85), true);
  assert.equal(buildListenPayload(track, "playing_now").listen_type, "playing_now");

  const calls = [];
  let clock = 1000_000;
  const client = createListenBrainzClient({
    getConfig: () => ({ enabled: true, token: "lb-tok-123" }),
    now: () => clock,
    fetchFn: async (url, opts) => {
      calls.push({ url, method: opts.method, body: opts.body ? JSON.parse(opts.body) : null });
      if (url.endsWith("/validate-token")) {
        return { ok: true, json: async () => ({ valid: true, user_name: "rika_lb" }) };
      }
      return { ok: true, json: async () => ({ status: "ok" }) };
    },
  });

  const auth = await client.validateToken("lb-tok-123");
  assert.equal(auth.username, "rika_lb");

  await client.onPlaybackState(track);
  clock += 90_000;
  await client.onPlaybackState(track);
  clock += 30_000;
  await client.onPlaybackState(track);

  const submits = calls.filter((c) => c.url.endsWith("/submit-listens"));
  assert.equal(submits.length, 2, "must send 1 playing_now + 1 single listen");
  assert.equal(submits[0].body.listen_type, "playing_now");
  assert.equal(submits[1].body.listen_type, "single");
});

test("companion-api-server binds strictly to 127.0.0.1 and serves now-playing JSON and OBS overlay", async () => {
  assert.equal(clampCompanionPort(80), 28454);
  assert.equal(clampCompanionPort(31000), 31000);
  assert.ok(buildOverlayHtml().includes('src="/overlay.js"'));
  assert.ok(buildOverlayScript().includes("/api/now-playing"));
  assert.equal(serializeNowPlaying(null).playing, false);

  const srv = createCompanionApiServer();
  // Use ephemeral-like high test port
  const port = 28900 + Math.floor(Math.random() * 500);
  const st = await srv.start(port);
  try {
    assert.equal(st.running, true);
    assert.equal(st.apiUrl, `http://127.0.0.1:${port}/api/now-playing`);
    srv.updateState({
      type: "STATE",
      title: "Lover Girl",
      artist: "Laufey",
      paused: false,
      isLive: false,
      currentTime: 12,
      duration: 170,
    });
    const resJson = await fetch(st.apiUrl);
    assert.equal(resJson.status, 200);
    const data = await resJson.json();
    assert.equal(data.playing, true);
    assert.equal(data.title, "Lover Girl");

    const resOverlay = await fetch(st.overlayUrl);
    assert.equal(resOverlay.status, 200);
    const html = await resOverlay.text();
    assert.ok(html.includes("YTM Desktop OBS Overlay"));
  } finally {
    await srv.stop();
  }
});

test("deep-link-core parses ytmd:// URLs safely and rejects unsafe schemes", () => {
  assert.equal(
    extractDeepLinkFromArgv(["app.exe", "--flag", "ytmd://watch?v=obLSGG-oEyw"]),
    "ytmd://watch?v=obLSGG-oEyw"
  );
  assert.deepEqual(parseDeepLinkUrl("ytmd://watch?v=obLSGG-oEyw"), {
    mode: "ytm_video",
    videoId: "obLSGG-oEyw",
    url: "https://music.youtube.com/watch?v=obLSGG-oEyw",
  });
  assert.deepEqual(parseDeepLinkUrl("ytmd://play/obLSGG-oEyw"), {
    mode: "ytm_video",
    videoId: "obLSGG-oEyw",
    url: "https://music.youtube.com/watch?v=obLSGG-oEyw",
  });
  assert.deepEqual(parseDeepLinkUrl("ytmd://playlist?list=PL1234567890abcdef"), {
    mode: "ytm_playlist",
    videoId: null,
    listId: "PL1234567890abcdef",
    url: "https://music.youtube.com/playlist?list=PL1234567890abcdef",
  });
  assert.deepEqual(
    parseDeepLinkUrl("ytmd://open?url=" + encodeURIComponent("https://youtu.be/obLSGG-oEyw")),
    {
      mode: "ytm_video",
      videoId: "obLSGG-oEyw",
      url: "https://music.youtube.com/watch?v=obLSGG-oEyw",
    }
  );
  assert.equal(parseDeepLinkUrl("javascript:alert(1)"), null);
});

test("hotkeys-core validates accelerators and settings-schema strips sensitive tokens from YTM preload", () => {
  assert.equal(isValidAccelerator("CommandOrControl+Shift+P"), true);
  assert.equal(isValidAccelerator("MediaPlayPause"), true);
  assert.equal(isValidAccelerator("A"), false);
  assert.equal(isValidAccelerator("Ctrl+Ctrl+A"), false);
  assert.deepEqual(normalizeHotkeys({ playPause: "invalid", next: "Alt+N", volUp: "CommandOrControl+Alt+Up" }), {
    ...DEFAULT_HOTKEYS,
    playPause: DEFAULT_HOTKEYS.playPause,
    next: "Alt+N",
    prev: DEFAULT_HOTKEYS.prev,
    volUp: "CommandOrControl+Alt+Up",
  });

  const full = normalizeSettings({
    listenbrainz: { enabled: true, token: "super-secret-lb-token", username: "rika" },
    companionApi: { enabled: true, port: 28454 },
    playbackRate: 1.25,
    exponentialVolume: true,
    skipDisliked: true,
  });
  const ytmSafe = pickYtmSettings(full);
  assert.equal(ytmSafe.playbackRate, 1.25);
  assert.equal(ytmSafe.exponentialVolume, true);
  assert.equal(ytmSafe.skipDisliked, true);
  assert.equal("listenbrainz" in ytmSafe, false);
  assert.equal("companionApi" in ytmSafe, false);
  assert.equal("lastfm" in ytmSafe, false);
});

test("all getElementById references in popover.js and shell.js exist in their HTML templates", () => {
  const root = path.resolve(__dirname, "..");
  for (const [htmlRel, jsRel] of [
    ["src/renderer/popover/index.html", "src/renderer/popover/popover.js"],
    ["src/renderer/shell/index.html", "src/renderer/shell/shell.js"],
  ]) {
    const html = fs.readFileSync(path.join(root, htmlRel), "utf8");
    const js = fs.readFileSync(path.join(root, jsRel), "utf8");
    const ids = [...js.matchAll(/getElementById\("([^"]+)"\)/g)].map((m) => m[1]);
    const missing = ids.filter((id) => !html.includes(`id="${id}"`));
    assert.deepEqual(missing, [], `Missing DOM IDs in ${htmlRel}`);
  }
  const shellJs = fs.readFileSync(path.join(root, "src/renderer/shell/shell.js"), "utf8");
  assert.ok(shellJs.includes("res.found && res.synced && Array.isArray(res.lines)"), "Mini-player must match lyricsClient response shape");
  assert.ok(!shellJs.includes('res.status === "synced"'), "Mini-player must not check nonexistent res.status");
});
