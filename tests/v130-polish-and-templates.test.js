"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const { createProgressSmoother } = require("../src/shared/progress-smoother");
const { serializeNowPlaying, buildOverlayScript, buildOverlayHtml } = require("../src/shared/companion-api-core");
const {
  buildMainWorldScript,
  patchEditPlaylistBodyForTopInsert,
} = require("../src/preload/ytm-main-world");
const {
  getBuiltInCssTemplates,
  buildCapturedSongCssTemplate,
  upsertCssTemplate,
  deleteCssTemplate,
  serializeTemplatesExport,
  parseTemplatesImport,
} = require("../src/shared/css-templates-core");
const { normalizeSettings, pickYtmSettings } = require("../src/shared/settings-schema");
const { shouldSendStateUpdate } = require("../src/shared/tracker-core");
const { extractYoutubeSearchVideos } = require("../src/main/yt-link-resolver");

test("progress-smoother stays strictly monotonic across OBS polls and snaps on seeks/track changes", () => {
  const sm = createProgressSmoother();
  const baseWall = 1_700_000_000_000;

  // Initial sync at t=10.0s, sampled 0ms ago
  sm.sync(
    {
      videoId: "abc12345678",
      title: "Song A",
      artist: "Artist",
      currentTime: 10,
      duration: 200,
      paused: false,
      isLive: false,
      playbackRate: 1,
      updatedAt: baseWall,
      serverTime: baseWall,
    },
    1000,
    baseWall
  );

  // Simulate 10 OBS polls every 1.2s while YTM hasn't sent a new heartbeat yet
  // (currentTime stays 10, updatedAt stays baseWall, serverTime advances by 1200ms each poll)
  let prev = sm.getTime(1000);
  for (let i = 1; i <= 10; i++) {
    const dt = i * 1200;
    const before = sm.getTime(1000 + dt);
    assert.ok(before >= prev, `progress must not step backward before poll ${i}`);
    sm.sync(
      {
        videoId: "abc12345678",
        title: "Song A",
        artist: "Artist",
        currentTime: 10,
        duration: 200,
        paused: false,
        isLive: false,
        playbackRate: 1,
        updatedAt: baseWall,
        serverTime: baseWall + dt,
      },
      1000 + dt,
      baseWall + dt
    );
    const after = sm.getTime(1000 + dt);
    assert.ok(after >= before, `progress must not jump backward after poll ${i}`);
    assert.ok(Math.abs(after - (10 + dt / 1000)) < 0.05);
    prev = after;
  }

  // Heartbeat with slight -0.35s skew must NOT step backward
  const curBeforeSkew = sm.getTime(15000);
  sm.sync(
    {
      videoId: "abc12345678",
      title: "Song A",
      artist: "Artist",
      currentTime: curBeforeSkew - 0.35,
      duration: 200,
      paused: false,
      isLive: false,
      playbackRate: 1,
      updatedAt: baseWall + 14000,
      serverTime: baseWall + 14000,
    },
    15000,
    baseWall + 14000
  );
  assert.ok(sm.getTime(15000) >= curBeforeSkew, "small negative drift must not step backward");

  // Real user seek (+40s) must snap immediately
  sm.sync(
    {
      videoId: "abc12345678",
      title: "Song A",
      artist: "Artist",
      currentTime: 65,
      duration: 200,
      paused: false,
      isLive: false,
      playbackRate: 1,
      updatedAt: baseWall + 16000,
      serverTime: baseWall + 16000,
    },
    17000,
    baseWall + 16000
  );
  assert.equal(sm.getTime(17000), 65);
  assert.ok(Math.abs(sm.getProgress(17000) - 65 / 200) < 0.001);

  // Track change snaps cleanly back to 0
  sm.sync(
    {
      videoId: "xyz98765432",
      title: "Song B",
      artist: "Artist",
      currentTime: 0.5,
      duration: 180,
      paused: false,
      isLive: false,
      playbackRate: 1,
      updatedAt: baseWall + 20000,
      serverTime: baseWall + 20000,
    },
    21000,
    baseWall + 20000
  );
  assert.equal(sm.getTime(21000), 0.5);
});

test("companion API serializeNowPlaying includes serverTime and OBS overlay uses requestAnimationFrame smoother", () => {
  const payload = serializeNowPlaying(
    { type: "STATE", title: "Track", artist: "Art", paused: false, currentTime: 12, duration: 100 },
    1000,
    5000
  );
  assert.equal(payload.updatedAt, 1000);
  assert.equal(payload.serverTime, 5000);
  assert.equal(payload.playing, true);

  const html = buildOverlayHtml();
  const js = buildOverlayScript();
  assert.match(html, /src="\/overlay\.js"/);
  assert.match(js, /createProgressSmoother/);
  assert.match(js, /requestAnimationFrame/);
  assert.match(js, /scaleX\(/);
  assert.doesNotMatch(js, /lastAt\s*=\s*Date\.now\(\)/, "must not reset elapsed clock on every poll");
});

test("patchEditPlaylistBodyForTopInsert prepends ACTION_SET_ADD_TO_TOP only when enabled for add actions", () => {
  const addReq = {
    playlistId: "PL123",
    actions: [{ action: "ACTION_ADD_VIDEO", addedVideoId: "dQw4w9WgXcQ" }],
  };
  const off = patchEditPlaylistBodyForTopInsert(addReq, false);
  assert.equal(off.changed, false);

  const on = patchEditPlaylistBodyForTopInsert(addReq, true);
  assert.equal(on.changed, true);
  assert.equal(on.body.actions.length, 2);
  assert.deepEqual(on.body.actions[0], { action: "ACTION_SET_ADD_TO_TOP", addToTop: "true" });
  assert.equal(on.body.actions[1].action, "ACTION_ADD_VIDEO");
  assert.equal(addReq.actions.length, 1, "must not mutate input actions array");

  const alreadyHasTop = patchEditPlaylistBodyForTopInsert(on.body, true);
  assert.equal(alreadyHasTop.changed, false);

  const removeReq = {
    playlistId: "PL123",
    actions: [{ action: "ACTION_REMOVE_VIDEO", setVideoId: "abc" }],
  };
  assert.equal(patchEditPlaylistBodyForTopInsert(removeReq, true).changed, false);

  // Special system playlists (Watch Later / Liked Music) must stay untouched
  const wlReq = {
    playlistId: "WL",
    actions: [{ action: "ACTION_ADD_VIDEO", addedVideoId: "dQw4w9WgXcQ" }],
  };
  assert.equal(patchEditPlaylistBodyForTopInsert(wlReq, true).changed, false);

  const script = buildMainWorldScript("nonce123", true);
  assert.doesNotThrow(() => new Function(script), "main-world script must compile cleanly");
  assert.doesNotMatch(script, /\.innerHTML\s*=/);
});

test("css-templates-core provides built-in preset starters, saves/deletes templates, and round-trips export/import", () => {
  const builtIns = getBuiltInCssTemplates();
  assert.ok(builtIns.length >= 4, "must include starter + OLED + Emerald + Midnight presets");
  assert.ok(builtIns.some((t) => /Pure OLED/i.test(t.name) && t.css.includes("#000000")));
  assert.ok(builtIns.some((t) => /Emerald Dark/i.test(t.name) && t.css.includes("#1db954")));

  let list = [];
  const r1 = upsertCssTemplate(list, { name: "Neon", css: "body { background: #100; }" }, 1000);
  assert.equal(r1.list.length, 1);
  assert.equal(r1.saved.name, "Neon");
  list = r1.list;

  // Case-insensitive name update replaces in place
  const r2 = upsertCssTemplate(list, { name: "neon", css: "body { background: #200; }" }, 2000);
  assert.equal(r2.list.length, 1);
  assert.equal(r2.list[0].css, "body { background: #200; }");
  list = r2.list;

  const json = serializeTemplatesExport(list);
  const parsed = parseTemplatesImport(json);
  assert.equal(parsed.ok, true);
  assert.equal(parsed.templates.length, 1);
  assert.equal(parsed.templates[0].name, "neon");

  // Raw .css import also works
  const rawCss = parseTemplatesImport("ytmusic-app { background: #111; }");
  assert.equal(rawCss.ok, true);
  assert.equal(rawCss.templates[0].css, "ytmusic-app { background: #111; }");

  const afterDel = deleteCssTemplate(list, r2.saved.id);
  assert.equal(afterDel.length, 0);

  // Settings schema preserves cssTemplates & addToTopOfPlaylist, strips cssTemplates from YTM preload
  const norm = normalizeSettings({ addToTopOfPlaylist: true, cssTemplates: list });
  assert.equal(norm.addToTopOfPlaylist, true);
  assert.equal(norm.cssTemplates.length, 1);
  const ytm = pickYtmSettings(norm);
  assert.equal(ytm.addToTopOfPlaylist, true);
  assert.equal("cssTemplates" in ytm, false);

  // Capturing Dynamic Album colors into a reusable CSS template
  const captured = buildCapturedSongCssTemplate(
    { accent: "#e066ff", bg: "#120a16", surface: "#1c1022", border: "#352040" },
    { title: "BUTCHER VANITY */ Test", artist: "Vane Lily" }
  );
  assert.ok(captured);
  assert.equal(captured.name, "BUTCHER VANITY */ Test");
  assert.match(captured.css, /#e066ff/);
  assert.match(captured.css, /#120a16/);
  assert.doesNotMatch(captured.css.split("\n")[0], /VANITY \*\//, "comment must sanitize closing */");
  assert.equal(buildCapturedSongCssTemplate(null, {}), null);
});

test("scrollable YouTube search supports up to 20 results, clean shelf copy, OBS Browser hint, and shuffle/repeat diffing", () => {
  const fakeItems = Array.from({ length: 22 }, (_, i) => ({
    videoRenderer: {
      videoId: `vid${String(i).padStart(8, "0")}`,
      title: { simpleText: `Result ${i + 1}` },
      ownerText: { runs: [{ text: "Channel" }] },
      lengthText: { simpleText: "3:00" },
    },
  }));
  const extracted = extractYoutubeSearchVideos({ contents: fakeItems }, 20);
  assert.equal(extracted.length, 20);

  const linkCardSrc = fs.readFileSync(
    path.resolve(__dirname, "..", "src/preload/ytm-link-card.js"),
    "utf8"
  );
  assert.doesNotMatch(linkCardSrc, /Niche & non-music uploads playable right here/);
  assert.match(linkCardSrc, /overflow-y:\s*auto/);
  assert.match(linkCardSrc, /max-height:/);

  const popHtml = fs.readFileSync(
    path.resolve(__dirname, "..", "src/renderer/popover/index.html"),
    "utf8"
  );
  assert.match(popHtml, /Sources → \+ → Browser/);
  assert.match(popHtml, /420.*110/);

  const base = {
    type: "STATE",
    title: "Song",
    artist: "Artist",
    videoId: "abc12345678",
    duration: 200,
    currentTime: 20,
    paused: false,
    isLive: false,
    playbackRate: 1,
    shuffle: false,
    repeatMode: "OFF",
    timestamp: 1000,
  };
  assert.equal(shouldSendStateUpdate(base, { ...base, shuffle: true }, 1500), true);
  assert.equal(shouldSendStateUpdate(base, { ...base, repeatMode: "ONE" }, 1500), true);
  assert.equal(shouldSendStateUpdate(base, { ...base, currentTime: 20.5 }, 1500), false);
});

test("v1.3.1 polish: HTTP/2 tunnel env, Esc close, settings search, lyrics copy/idle-pause, and drag-scrub", () => {
  const bridgeSrc = fs.readFileSync(
    path.resolve(__dirname, "..", "src/main/bridge-manager.js"),
    "utf8"
  );
  assert.match(bridgeSrc, /TUNNEL_TRANSPORT_PROTOCOL/);
  assert.match(bridgeSrc, /status\.tunnelStatus === "error"/);

  const popJs = fs.readFileSync(
    path.resolve(__dirname, "..", "src/renderer/popover/popover.js"),
    "utf8"
  );
  assert.match(popJs, /ev\.key !== "Escape"/);
  assert.match(popJs, /applySettingsFilter/);

  const lyricsJs = fs.readFileSync(
    path.resolve(__dirname, "..", "src/renderer/lyrics/lyrics.js"),
    "utf8"
  );
  assert.match(lyricsJs, /syncTickLifecycle/);
  assert.match(lyricsJs, /btnCopyLyrics/);
  assert.match(lyricsJs, /ev\.key === "Escape"/);

  const shellJs = fs.readFileSync(
    path.resolve(__dirname, "..", "src/renderer/shell/shell.js"),
    "utf8"
  );
  assert.match(shellJs, /pointerdown/);
  assert.match(shellJs, /pointermove/);
  assert.match(shellJs, /setPointerCapture/);
});
