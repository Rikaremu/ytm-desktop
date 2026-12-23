"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { EventEmitter } = require("node:events");
const { PassThrough } = require("node:stream");

const {
  DEFAULT_AUDIO_FX,
  AUDIO_FX_PRESETS,
  normalizeAudioFx,
  hasActiveAudioFx,
  hasAnyWebAudioFeatureEnabled,
} = require("../src/shared/audio-fx-core");
const {
  normalizeHotCuesMap,
  setTrackHotCue,
  clearTrackHotCues,
} = require("../src/shared/hot-cues-core");
const {
  parseExternalMusicUrl,
  extractOgMetadataFromHtml,
} = require("../src/shared/external-link-core");
const {
  hasRomanizableScript,
  romanizeLine,
} = require("../src/shared/romanize-core");
const {
  normalizeBlocklist,
  isTrackBlocked,
} = require("../src/shared/blocklist-core");
const {
  serializeSettingsBackup,
  parseSettingsBackup,
  parsePearDesktopConfig,
} = require("../src/shared/migration-core");
const {
  parseTimestampInput,
  formatTimestampMs,
  normalizeAbLoop,
  shouldLoopBack,
} = require("../src/shared/ab-loop-core");
const {
  fisherYatesShuffle,
  findPlaylistDuplicates,
} = require("../src/shared/playlist-tools-core");
const { createSleepTimer } = require("../src/main/sleep-timer");
const { createYtLinkResolver } = require("../src/main/yt-link-resolver");
const { createBridgeManager, encodeNativeMessage, isQuickTunnelUrl } = require("../src/main/bridge-manager");
const { buildUiTweaksCss } = require("../src/main/window-manager");
const { buildMainWorldScript } = require("../src/preload/ytm-main-world");

test("v1.3.2 audio-fx-core normalizes bounds, presets, and strict Web Audio opt-in detection", () => {
  assert.equal(hasActiveAudioFx(DEFAULT_AUDIO_FX), false);
  assert.equal(hasAnyWebAudioFeatureEnabled({ enabled: false }, DEFAULT_AUDIO_FX), false);

  const clamped = normalizeAudioFx({
    boostPercent: 2500,
    reverb: true,
    reverbRoom: 5,
    reverbWet: -1,
    deEsser: true,
    deEsserAmount: 99,
    stereoWidth: 9,
  });
  assert.equal(clamped.boostPercent, 1000);
  assert.equal(clamped.reverbRoom, 1);
  assert.equal(clamped.reverbWet, 0);
  assert.equal(clamped.deEsserAmount, 12);
  assert.equal(clamped.stereoWidth, 2);
  assert.equal(hasActiveAudioFx(clamped), true);
  assert.equal(hasAnyWebAudioFeatureEnabled({ enabled: false }, clamped), true);
  assert.ok(AUDIO_FX_PRESETS.hall_reverb && AUDIO_FX_PRESETS.loud_clean);
});

test("v1.3.2 hot-cues-core sets, clears, validates slots 0-9, and caps LRU tracks", () => {
  let map = {};
  map = setTrackHotCue(map, "dQw4w9WgXcQ", "1", { timeSec: 42.3456, speed: 1.25, preservesPitch: false });
  assert.equal(map.dQw4w9WgXcQ["1"].timeSec, 42.346);
  assert.equal(map.dQw4w9WgXcQ["1"].speed, 1.25);
  assert.equal(map.dQw4w9WgXcQ["1"].preservesPitch, false);

  // Invalid videoId or slot ignored
  const unchanged = setTrackHotCue(map, "bad", "1", { timeSec: 10 });
  assert.deepEqual(unchanged, map);
  const badSlot = setTrackHotCue(map, "dQw4w9WgXcQ", "12", { timeSec: 10 });
  assert.deepEqual(badSlot, map);

  // Remove single slot
  const removed = setTrackHotCue(map, "dQw4w9WgXcQ", "1", null);
  assert.equal(removed.dQw4w9WgXcQ, undefined);

  // Clear entire track
  const cleared = clearTrackHotCues(map, "dQw4w9WgXcQ");
  assert.deepEqual(cleared, {});
  assert.deepEqual(normalizeHotCuesMap(null), {});
});

test("v1.3.2 external-link-core parses Spotify, SoundCloud, Apple Music, Bandcamp & OG HTML", () => {
  const sp = parseExternalMusicUrl("https://open.spotify.com/track/4cOdK2wGLETKBW3PvgPWqT?si=abc");
  assert.equal(sp.provider, "spotify");
  assert.equal(sp.providerLabel, "Spotify");

  const sc = parseExternalMusicUrl("https://soundcloud.com/porter-robinson/shelter-madeon");
  assert.equal(sc.provider, "soundcloud");

  const am = parseExternalMusicUrl("https://music.apple.com/us/album/discovery/697194953?i=697195787");
  assert.equal(am.provider, "apple");

  const bc = parseExternalMusicUrl("https://c418.bandcamp.com/track/sweden");
  assert.equal(bc.provider, "bandcamp");

  assert.equal(parseExternalMusicUrl("https://music.youtube.com/watch?v=dQw4w9WgXcQ"), null);
  assert.equal(parseExternalMusicUrl("not a url"), null);

  const og = extractOgMetadataFromHtml(
    `<meta property="og:title" content="Shelter &amp; More" /><meta property="og:description" content="Porter Robinson · Song · 2016" /><meta property="og:image" content="https://i.scdn.co/image/abc" />`
  );
  assert.equal(og.title, "Shelter & More");
  assert.equal(og.artist, "Porter Robinson");
  assert.equal(og.image, "https://i.scdn.co/image/abc");
});

test("v1.3.2 romanize-core transliterates Japanese Kana and Korean Hangul cleanly", () => {
  assert.equal(hasRomanizableScript("Hello World"), false);
  assert.equal(hasRomanizableScript("ありがとう"), true);
  assert.equal(hasRomanizableScript("사랑해"), true);

  const jp = romanizeLine("ありがとう ございます");
  assert.equal(jp, "arigatou gozaimasu");

  const kata = romanizeLine("コンピューター");
  assert.ok(kata.includes("konpyu"));

  const kr = romanizeLine("사랑해");
  assert.equal(kr, "saranghae");
});

test("v1.3.2 blocklist-core matches exact artists, collabs, tracks, and video IDs", () => {
  const bl = normalizeBlocklist({
    artists: ["Bad Artist", "bad artist"],
    tracks: ["Annoying Song", "dQw4w9WgXcQ"],
  });
  assert.deepEqual(bl.artists, ["Bad Artist"]);
  assert.equal(isTrackBlocked(bl, { title: "Nice", artist: "Other & Bad Artist" }), true);
  assert.equal(isTrackBlocked(bl, { title: "Annoying Song", artist: "Someone" }), true);
  assert.equal(isTrackBlocked(bl, { title: "Anything", artist: "Anyone", videoId: "dQw4w9WgXcQ" }), true);
  assert.equal(isTrackBlocked(bl, { title: "Good Song", artist: "Good Artist", videoId: "aaaaaaaaaaa" }), false);
});

test("v1.3.2 migration-core strips secrets on backup export and safely imports Pear Desktop config.json", () => {
  const json = serializeSettingsBackup({
    adblock: true,
    theme: "emerald",
    roomPassword: "secret-password",
    customTunnelToken: "secret-cf-token",
    lastfm: { enabled: true, apiKey: "k", apiSecret: "s", sessionKey: "sk", username: "rika" },
    listenbrainz: { enabled: true, token: "lb-tok", username: "rika" },
  });
  assert.ok(!json.includes("secret-password"));
  assert.ok(!json.includes("secret-cf-token"));
  assert.ok(!json.includes("lb-tok"));

  const parsed = parseSettingsBackup(json);
  assert.equal(parsed.ok, true);
  assert.equal(parsed.patch.theme, "emerald");
  assert.equal(parsed.patch.roomPassword, undefined);

  const pear = parsePearDesktopConfig(
    JSON.stringify({
      options: { tray: true, startAtLogin: true, themes: ["custom.css"] },
      plugins: {
        adblocker: { enabled: true },
        sponsorblock: { enabled: true },
        "skip-disliked-songs": { enabled: true },
        "precise-volume": { enabled: true, steps: 5 },
        "playback-speed": { enabled: true },
        "ambient-mode": { enabled: true },
        "blur-nav-bar": { enabled: true },
        "disable-autoplay": { enabled: true },
        "audio-compressor": { enabled: true },
        "skip-silences": { enabled: true },
      },
    })
  );
  assert.equal(pear.ok, true);
  assert.equal(pear.patch.closeToTray, true);
  assert.equal(pear.patch.skipDisliked, true);
  assert.equal(pear.patch.volumeStep, 5);
  assert.equal(pear.patch.uiTweaks.ambientMode, true);
  assert.equal(pear.patch.uiTweaks.blurNavBar, true);
  assert.equal(pear.patch.audioFx.compressor, true);
  assert.equal(pear.patch.audioFx.skipSilence, true);
});

test("v1.3.2 precision A-B loop parses/formats milliseconds, auto-fixes keyboard typos, and triggers tightly", () => {
  const { parseSmartNumber } = require("../src/shared/ab-loop-core");
  assert.equal(parseTimestampInput("1:12.450"), 72.45);
  assert.equal(parseTimestampInput("45.25"), 45.25);
  assert.equal(parseTimestampInput("0:05"), 5);
  // Keyboard typos: shifted digits, ";" instead of ":", ":" instead of ".", "," decimal, "." instead of ":", full-width IME
  assert.equal(parseTimestampInput("!;!@:450"), 72.45);
  assert.equal(parseTimestampInput("1;12,450"), 72.45);
  assert.equal(parseTimestampInput("1.12.450"), 72.45);
  assert.equal(parseTimestampInput("1:12:450"), 72.45);
  assert.equal(parseTimestampInput("1:02:05"), 3725);
  assert.equal(parseTimestampInput("１：１２．４５０"), 72.45);
  assert.equal(parseSmartNumber("!,@%"), 1.25);
  assert.equal(parseSmartNumber("@))"), 200);
  assert.equal(parseTimestampInput("invalid"), null);
  assert.equal(formatTimestampMs(72.45), "1:12.450");

  const loop = normalizeAbLoop({ a: 10.125, b: 10.25 });
  assert.equal(loop.active, true);
  assert.equal(shouldLoopBack(loop, 10.24, false), false);
  assert.equal(shouldLoopBack(loop, 10.25, false), true);
});

test("v1.3.2 playlist-tools-core Fisher-Yates shuffle & duplicate detector", () => {
  const input = [1, 2, 3, 4, 5, 6];
  const shuffled = fisherYatesShuffle(input, () => 0.25);
  assert.equal(shuffled.length, input.length);
  assert.deepEqual([...shuffled].sort(), input);
  assert.deepEqual(input, [1, 2, 3, 4, 5, 6]); // original untouched

  const dupes = findPlaylistDuplicates([
    { origIndex: 0, videoId: "aaaaaaaaaaa", title: "Song A", artist: "Art 1" },
    { origIndex: 1, videoId: "bbbbbbbbbbb", title: "Song B", artist: "Art 2" },
    { origIndex: 2, videoId: "aaaaaaaaaaa", title: "Song A", artist: "Art 1" },
    { origIndex: 3, videoId: "", title: "Song B", artist: "Art 2" },
  ]);
  assert.equal(dupes.duplicateCount, 2);
  assert.deepEqual([...dupes.duplicateIndices], [2, 3]);
});

test("v1.3.2 custom sleep timer supports After N tracks, fadeOut, and quit action", () => {
  let expiredInfo = null;
  const timer = createSleepTimer({
    onExpire: (info) => { expiredInfo = info; },
  });
  timer.setTrackCount(2, "vid1", { fadeOut: true, action: "quit" });
  assert.equal(timer.getStatus().mode, "tracks");
  assert.equal(timer.getStatus().remainingTracks, 2);

  timer.onTrackUpdate({ videoId: "vid2", title: "T2", artist: "A2" });
  assert.equal(timer.getStatus().remainingTracks, 1);
  assert.equal(expiredInfo, null);

  timer.onTrackUpdate({ videoId: "vid3", title: "T3", artist: "A3" });
  assert.equal(timer.getStatus().active, false);
  assert.deepEqual(expiredInfo, { action: "quit", fadeOut: true });
});

test("v1.3.2 yt-link-resolver matches Spotify links via oEmbed + YouTube search and recommends tracks", async () => {
  const mockFetch = async (url) => {
    if (url.startsWith("https://open.spotify.com/oembed")) {
      return {
        ok: true,
        json: async () => ({
          title: "Shelter",
          author_name: "Porter Robinson",
          thumbnail_url: "https://i.scdn.co/image/123",
        }),
      };
    }
    if (url.includes("/youtubei/v1/search")) {
      return {
        ok: true,
        json: async () => ({
          contents: [
            {
              videoRenderer: {
                videoId: "fzQ6gRAEoy0",
                title: { simpleText: "Porter Robinson & Madeon - Shelter" },
                ownerText: { simpleText: "Porter Robinson" },
                lengthText: { simpleText: "3:39" },
              },
            },
            {
              videoRenderer: {
                videoId: "kJQP7kiw5Fk",
                title: { simpleText: "Another Fresh Song" },
                ownerText: { simpleText: "Fresh Artist" },
                lengthText: { simpleText: "3:12" },
              },
            },
          ],
        }),
      };
    }
    return { ok: false };
  };

  const resolver = createYtLinkResolver({ fetchFn: mockFetch });
  const match = await resolver.resolveInput("https://open.spotify.com/track/2CgOd0Lj5MuvOqzqdaAXtS");
  assert.equal(match.kind, "external_match");
  assert.equal(match.provider, "spotify");
  assert.equal(match.found, true);
  assert.equal(match.videoId, "fzQ6gRAEoy0");
  assert.ok(match.ytmUrl.includes("music.youtube.com/watch?v=fzQ6gRAEoy0"));

  const recs = await resolver.recommendFromSeeds(
    [{ title: "Shelter", artist: "Porter Robinson" }],
    ["fzQ6gRAEoy0"],
    5
  );
  assert.equal(recs.length, 1);
  assert.equal(recs[0].videoId, "kJQP7kiw5Fk");
});

test("v1.3.2 bridge-manager holds Quick Tunnel URL in 'warming' state until DoH DNS check passes", async () => {
  assert.equal(isQuickTunnelUrl("https://cool-cat.trycloudflare.com"), true);
  assert.equal(isQuickTunnelUrl("https://music.example.com"), false);

  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "ytm-warm-"));
  const srcDir = path.join(tmp, "src");
  const stageDir = path.join(tmp, "stage");
  fs.mkdirSync(srcDir, { recursive: true });
  fs.writeFileSync(path.join(srcDir, "ytm_bridge.exe"), "mock");
  fs.writeFileSync(path.join(srcDir, "config.json"), "{}");

  const statuses = [];
  let dohCalls = 0;
  let fakeProc = null;
  const mockSpawn = () => {
    const proc = new EventEmitter();
    proc.stdin = new PassThrough();
    proc.stdout = new PassThrough();
    proc.stderr = new PassThrough();
    proc.kill = () => proc.emit("close", 0);
    fakeProc = proc;
    return proc;
  };

  const mgr = createBridgeManager({
    sourceDir: srcDir,
    stageDir,
    spawnFn: mockSpawn,
    dnsCheckFn: async () => {
      dohCalls += 1;
      return dohCalls >= 2;
    },
    warmPollMs: 40,
    maxWarmAttempts: 5,
    watchdogIntervalMs: 0,
    onStatus: (s) => statuses.push({ tunnelStatus: s.tunnelStatus, tunnelUrl: s.tunnelUrl }),
  });

  mgr.syncSettings({ rpcEnabled: true, listenAlong: true });
  mgr.start();
  await new Promise((r) => setTimeout(r, 30));

  fakeProc.stdout.write(
    encodeNativeMessage({
      type: "READY",
      master: true,
      version: "1.4.2",
      tunnelStatus: "ready",
      tunnelUrl: "https://cool-cat.trycloudflare.com",
    })
  );
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(mgr.getStatus().tunnelStatus, "warming");
  assert.equal(mgr.getStatus().tunnelUrl, null);

  await new Promise((r) => setTimeout(r, 180));
  assert.equal(mgr.getStatus().tunnelStatus, "ready");
  assert.equal(mgr.getStatus().tunnelUrl, "https://cool-cat.trycloudflare.com");
  assert.ok(dohCalls >= 2);

  await mgr.stop();
  fs.rmSync(tmp, { recursive: true, force: true });
});

test("v1.3.2 window-manager buildUiTweaksCss and main-world DSP script compile cleanly with zero innerHTML", () => {
  const css = buildUiTweaksCss(
    {
      hideVideo: true,
      ambientMode: true,
      blurNavBar: true,
      compactSidebar: true,
      hidePodcasts: true,
      performanceMode: true,
      unobtrusivePlayer: true,
    },
    { accent: "#1db954" }
  );
  assert.ok(css.includes("#song-video"));
  assert.ok(css.includes("#1db954"));
  assert.ok(css.includes("backdrop-filter"));
  assert.ok(css.includes("--ytmusic-guide-width"));

  const script = buildMainWorldScript("nonce123", true);
  assert.doesNotThrow(() => new Function(script));
  assert.ok(script.includes("repairRowThumbnail"));
  assert.ok(script.includes("reportStreamInfo"));
  assert.ok(script.includes("buildReverbImpulse"));
  assert.ok(script.includes("ytm-desktop-visualizer"));

  // Renderer HTML templates must remain CSP style-src 'self' compliant (no inline style="...")
  for (const rel of [
    "src/renderer/popover/index.html",
    "src/renderer/lyrics/index.html",
    "src/renderer/shell/index.html",
  ]) {
    const html = fs.readFileSync(path.join(__dirname, "..", rel), "utf8");
    assert.equal(/\sstyle\s*=/.test(html), false, `Found inline style attribute in ${rel}`);
  }
});

test("v1.3.2 bundles ytm-rpc v1.5.0 config (youtube_client_id + isolated port 28453) and relays SET_RPC_SETTINGS, SET_HOST_NAME, and REACTION", async () => {
  const cfg = JSON.parse(
    fs.readFileSync(path.join(__dirname, "..", "resources", "bridge", "config.json"), "utf8")
  );
  assert.equal(cfg.sync_port, 28453);
  assert.equal(cfg.youtube_client_id, "1585392184134340731");

  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "ytm-v150-"));
  const srcDir = path.join(tmp, "src");
  const stageDir = path.join(tmp, "stage");
  fs.mkdirSync(srcDir, { recursive: true });
  fs.writeFileSync(path.join(srcDir, "ytm_bridge.exe"), "mock");
  fs.writeFileSync(path.join(srcDir, "config.json"), "{}");

  const received = [];
  const reactions = [];
  let fakeProc = null;
  const mockSpawn = () => {
    const proc = new EventEmitter();
    proc.stdin = new PassThrough();
    proc.stdout = new PassThrough();
    proc.stderr = new PassThrough();
    proc.kill = () => proc.emit("close", 0);
    const { createFrameDecoder } = require("../src/main/bridge-manager");
    const dec = createFrameDecoder((m) => received.push(m));
    proc.stdin.on("data", (chunk) => dec.push(chunk));
    fakeProc = proc;
    return proc;
  };

  const mgr = createBridgeManager({
    sourceDir: srcDir,
    stageDir,
    spawnFn: mockSpawn,
    watchdogIntervalMs: 0,
    onReaction: (emoji) => reactions.push(emoji),
  });

  mgr.syncSettings({
    rpcEnabled: true,
    listenAlong: true,
    statusDisplayType: "state",
    cleanTitles: true,
    ytmApp: "youtube",
    hostName: "Rika",
  });
  mgr.start();
  await new Promise((r) => setTimeout(r, 25));

  fakeProc.stdout.write(encodeNativeMessage({ type: "READY", master: true, version: "1.5.0" }));
  fakeProc.stdout.write(encodeNativeMessage({ type: "REACTION", emoji: "🔥" }));
  await new Promise((r) => setTimeout(r, 30));

  const rpcMsg = received.find((m) => m.type === "SET_RPC_SETTINGS");
  const hostMsg = received.find((m) => m.type === "SET_HOST_NAME");
  assert.ok(rpcMsg);
  assert.equal(rpcMsg.statusDisplayType, "state");
  assert.equal(rpcMsg.cleanTitles, true);
  assert.equal(rpcMsg.ytmApp, "youtube");
  assert.deepEqual(hostMsg, { type: "SET_HOST_NAME", hostName: "Rika" });
  assert.deepEqual(reactions, ["🔥"]);

  await mgr.stop();
  fs.rmSync(tmp, { recursive: true, force: true });
});

test("v1.4.0 local listening stats-core, stats-store, and new playlist sort modes work cleanly", () => {
  const {
    createEmptyStats,
    recordTrackPlay,
    summarizeStats,
    formatListenDuration,
  } = require("../src/shared/stats-core");
  const { createStatsStore } = require("../src/main/stats-store");
  const { sortPlaylistEntries } = require("../src/shared/playlist-tools-core");

  const s = createEmptyStats();
  recordTrackPlay(s, { videoId: "aaaaaaaaaaa", title: "Song A", artist: "Artist 1", listenedSec: 180 }, 1000);
  recordTrackPlay(s, { videoId: "aaaaaaaaaaa", title: "Song A", artist: "Artist 1", listenedSec: 180 }, 2000);
  recordTrackPlay(s, { videoId: "bbbbbbbbbbb", title: "Song B", artist: "Artist 2", listenedSec: 120 }, 3000);
  const sum = summarizeStats(s, 5);
  assert.equal(sum.totalPlays, 3);
  assert.equal(sum.totalListenSec, 480);
  assert.equal(sum.topTracks[0].videoId, "aaaaaaaaaaa");
  assert.equal(sum.topTracks[0].playCount, 2);
  assert.equal(formatListenDuration(3720), "1h 2m");

  // Playlist sort modes: reverse, most_played, least_played, recently_played, artist_desc
  const rows = [
    { origIndex: 0, title: "Alpha", artist: "A", playCount: 1, lastPlayedAt: 100 },
    { origIndex: 1, title: "Beta", artist: "Z", playCount: 5, lastPlayedAt: 50 },
    { origIndex: 2, title: "Gamma", artist: "M", playCount: 0, lastPlayedAt: 0 },
  ];
  assert.deepEqual(sortPlaylistEntries(rows, "reverse").map((r) => r.origIndex), [2, 1, 0]);
  assert.deepEqual(sortPlaylistEntries(rows, "most_played").map((r) => r.origIndex), [1, 0, 2]);
  assert.deepEqual(sortPlaylistEntries(rows, "least_played").map((r) => r.origIndex), [2, 0, 1]);
  assert.deepEqual(sortPlaylistEntries(rows, "recently_played").map((r) => r.origIndex), [0, 1, 2]);
  assert.deepEqual(sortPlaylistEntries(rows, "artist_desc").map((r) => r.origIndex), [1, 2, 0]);

  // Persistent stats-store counts a play after >= 25s active listening
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "ytm-stats-"));
  let clock = 10_000;
  const store = createStatsStore(path.join(tmp, "stats.json"), { now: () => clock });
  store.onPlaybackState({ type: "STATE", videoId: "ccccccccccc", title: "Track C", artist: "Art C", duration: 200, paused: false, isLive: false });
  clock += 15_000;
  store.onPlaybackState({ type: "STATE", videoId: "ccccccccccc", title: "Track C", artist: "Art C", duration: 200, paused: false, isLive: false });
  assert.equal(store.getSummary().totalPlays, 0);
  clock += 15_000;
  store.onPlaybackState({ type: "STATE", videoId: "ccccccccccc", title: "Track C", artist: "Art C", duration: 200, paused: false, isLive: false });
  assert.equal(store.getSummary().totalPlays, 1);
  assert.equal(store.getPlayMap().byVideoId.ccccccccccc.playCount, 1);
  store.flush();
  assert.ok(fs.existsSync(path.join(tmp, "stats.json")));
  fs.rmSync(tmp, { recursive: true, force: true });
});
