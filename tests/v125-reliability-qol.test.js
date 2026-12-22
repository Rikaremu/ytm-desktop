"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawn } = require("node:child_process");

const { createBridgeManager, cleanupOrphanBridges } = require("../src/main/bridge-manager");
const { createListenBrainzClient } = require("../src/main/listenbrainz");
const { createAdblocker } = require("../src/main/adblocker");
const {
  createPlaylistImporter,
  resolveWatchVideosToYtmUrl,
} = require("../src/main/playlist-importer");
const { createUpdateChecker } = require("../src/main/updater");
const { RELEASES_API_URL } = require("../src/shared/updater-core");
const {
  clampZoomFactor,
  normalizeWindowBounds,
  fitBoundsToWorkArea,
  formatWindowTitle,
  buildCleanSongUrl,
} = require("../src/shared/window-bounds-core");
const { normalizeSettings, pickYtmSettings } = require("../src/shared/settings-schema");

async function waitFor(predicate, timeoutMs = 2000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (predicate()) return;
    await new Promise((r) => setTimeout(r, 20));
  }
}

test("ListenBrainz does not count paused time, skips livestreams, rolls back failed scrobbles, and sends dynamic version UA", async () => {
  const calls = [];
  let clock = 1_000_000;
  let failNextSingle = true;

  const client = createListenBrainzClient({
    getConfig: () => ({ enabled: true, token: "lb-tok" }),
    now: () => clock,
    appVersion: "1.2.5",
    fetchFn: async (url, opts) => {
      const body = opts.body ? JSON.parse(opts.body) : null;
      calls.push({ url, ua: opts.headers["User-Agent"], body });
      if (body && body.listen_type === "single" && failNextSingle) {
        failNextSingle = false;
        return { ok: false, status: 503, json: async () => ({ error: "busy" }) };
      }
      return { ok: true, status: 200, json: async () => ({ status: "ok" }) };
    },
  });

  const baseTrack = {
    type: "STATE",
    videoId: "obLSGG-oEyw",
    title: "Lover Girl",
    artist: "Laufey",
    duration: 160,
    paused: false,
    isLive: false,
    songUrl: "https://music.youtube.com/watch?v=obLSGG-oEyw",
  };

  // Livestreams must be ignored
  await client.onPlaybackState({ ...baseTrack, isLive: true });
  assert.equal(calls.length, 0);

  // Start playing (0s)
  await client.onPlaybackState(baseTrack);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].body.listen_type, "playing_now");
  assert.match(calls[0].ua, /YTM-Desktop-by-Rika\/1\.2\.5/);

  // Play 5s then pause
  clock += 5_000;
  await client.onPlaybackState({ ...baseTrack, paused: true });

  // Stay paused for 5 full minutes, then resume — paused duration must NOT count toward scrobble
  clock += 300_000;
  await client.onPlaybackState({ ...baseTrack, paused: false });
  assert.equal(
    calls.filter((c) => c.body.listen_type === "single").length,
    0,
    "must not falsely scrobble after long pause"
  );

  // Play 80s more -> crosses 50% threshold (85s/160s); first attempt fails (503) and must retry on next tick
  clock += 80_000;
  await client.onPlaybackState({ ...baseTrack, paused: false });
  assert.equal(calls.filter((c) => c.body.listen_type === "single").length, 1);

  clock += 5_000;
  await client.onPlaybackState({ ...baseTrack, paused: false });
  assert.equal(
    calls.filter((c) => c.body.listen_type === "single").length,
    2,
    "failed scrobble should roll back and retry on next tick"
  );

  // Further ticks must NOT double-scrobble after success
  clock += 10_000;
  await client.onPlaybackState({ ...baseTrack, paused: false });
  assert.equal(calls.filter((c) => c.body.listen_type === "single").length, 2);
});

test("bridge manager cleans orphans strictly by stageDir path, runs idle/stale watchdog, and resets cleanly", async () => {
  if (process.platform === "win32") {
    const execCalls = [];
    const stageDirWin = "C:\\Users\\Test\\AppData\\ytm-desktop\\bridge";
    const res = await cleanupOrphanBridges(stageDirWin, {
      excludePid: 2222,
      execFn: async (cmd, args, opts) => {
        execCalls.push({ cmd, args, targets: opts && opts.env && opts.env.YTM_BRIDGE_TARGETS });
        if (cmd === "powershell.exe") return { err: null, stdout: "1111\r\n2222\r\n3333\r\n", stderr: "" };
        return { err: null, stdout: "", stderr: "" };
      },
    });
    assert.deepEqual(res.killed, [1111, 3333]);
    // Both the bundled bridge AND the cloudflared tunnel it spawns are matched by exact stageDir path
    assert.deepEqual(execCalls[0].targets.split("|"), [
      path.resolve(stageDirWin, "ytm_bridge.exe").toLowerCase(),
      path.resolve(stageDirWin, "cloudflared.exe").toLowerCase(),
    ]);
    assert.match(execCalls[0].args.join(" "), /cloudflared\.exe/);
    assert.equal(execCalls.filter((c) => c.cmd === "taskkill").length, 2);
  }

  const root = fs.mkdtempSync(path.join(os.tmpdir(), "ytm-bridge-wd-"));
  const src = path.join(root, "src");
  const stage = path.join(root, "stage");
  fs.mkdirSync(src, { recursive: true });
  fs.writeFileSync(path.join(src, "ytm_bridge.exe"), "placeholder");
  fs.writeFileSync(path.join(src, "config.json"), '{"client_id":"123"}');

  const mockScript = path.join(root, "mock-wd.js");
  fs.writeFileSync(
    mockScript,
    `
    function writeMsg(obj) {
      const body = Buffer.from(JSON.stringify(obj), "utf8");
      const hdr = Buffer.alloc(4);
      hdr.writeUInt32LE(body.length, 0);
      process.stdout.write(Buffer.concat([hdr, body]));
    }
    writeMsg({ type: "READY", version: "1.4.0", tunnelUrl: null, master: true });
    let buf = Buffer.alloc(0);
    process.stdin.on("data", (chunk) => {
      buf = Buffer.concat([buf, chunk]);
      while (buf.length >= 4) {
        const len = buf.readUInt32LE(0);
        if (buf.length < 4 + len) break;
        const msg = JSON.parse(buf.subarray(4, 4 + len).toString("utf8"));
        buf = buf.subarray(4 + len);
        if (msg.type === "PING") writeMsg({ type: "PONG", tunnelUrl: null });
        else writeMsg({ type: "OK" });
      }
    });
    process.stdin.on("end", () => process.exit(0));
    `,
    "utf8"
  );

  let clock = 100_000;
  let syncCalls = 0;
  let orphanSweeps = 0;
  const sentTypes = [];
  const mgr = createBridgeManager({
    sourceDir: src,
    stageDir: stage,
    now: () => clock,
    watchdogIntervalMs: 0, // driven manually in test
    pausedClearAfterMs: 15_000,
    staleSyncAfterMs: 90_000,
    staleClearAfterMs: 180_000,
    cleanupOrphansFn: async () => {
      orphanSweeps += 1;
      return { killed: [] };
    },
    onRequestSync: () => {
      syncCalls += 1;
    },
    spawnFn: (_exe, _args, opts) => {
      const p = spawn(process.execPath, [mockScript], opts);
      const origWrite = p.stdin.write.bind(p.stdin);
      p.stdin.write = (buf, ...rest) => {
        try {
          sentTypes.push(JSON.parse(buf.subarray(4).toString("utf8")).type);
        } catch (_) {}
        return origWrite(buf, ...rest);
      };
      return p;
    },
  });

  try {
    mgr.syncSettings({ rpcEnabled: true, showPaused: false, listenAlong: false });
    mgr.start();
    await waitFor(() => mgr.getStatus().connected);
    assert.equal(orphanSweeps, 1);

    // Paused track with showPaused=false should trigger CLEAR after pausedClearAfterMs
    sentTypes.length = 0;
    mgr.sendUpdate({ type: "STATE", title: "Paused Track", paused: true });
    clock += 20_000;
    mgr.runWatchdogTick();
    assert.ok(sentTypes.includes("CLEAR"), "expected watchdog CLEAR for long-paused track");

    // Stale playing track should request sync at 90s and CLEAR at 180s
    sentTypes.length = 0;
    mgr.sendUpdate({ type: "STATE", title: "Playing Track", paused: false });
    clock += 95_000;
    mgr.runWatchdogTick();
    assert.equal(syncCalls, 1, "expected FORCE_SYNC request on stale playback");
    assert.equal(sentTypes.includes("CLEAR"), false);

    clock += 90_000;
    mgr.runWatchdogTick();
    assert.ok(sentTypes.includes("CLEAR"), "expected CLEAR after prolonged stale playback");

    // onSystemResume should PING and request sync
    sentTypes.length = 0;
    mgr.onSystemResume();
    assert.ok(sentTypes.includes("PING"));
    assert.equal(syncCalls, 2);

    // reset() runs orphan sweep and reconnects fresh
    await mgr.reset();
    await waitFor(() => mgr.getStatus().connected);
    assert.equal(orphanSweeps, 2);
  } finally {
    await mgr.stop();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("stop() sweeps leftover cloudflared by exact path only when a Listen Along tunnel was requested", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "ytm-bridge-cfsweep-"));
  const src = path.join(root, "src");
  const stage = path.join(root, "stage");
  fs.mkdirSync(src, { recursive: true });
  fs.writeFileSync(path.join(src, "ytm_bridge.exe"), "placeholder");
  fs.writeFileSync(path.join(src, "config.json"), '{"client_id":"123"}');
  const mockScript = path.join(root, "mock-cf.js");
  fs.writeFileSync(
    mockScript,
    `
    function writeMsg(obj) {
      const body = Buffer.from(JSON.stringify(obj), "utf8");
      const hdr = Buffer.alloc(4);
      hdr.writeUInt32LE(body.length, 0);
      process.stdout.write(Buffer.concat([hdr, body]));
    }
    writeMsg({ type: "READY", version: "1.4.1", master: true });
    process.stdin.on("data", () => {});
    process.stdin.on("end", () => process.exit(0));
    `,
    "utf8"
  );

  let sweeps = 0;
  const make = () =>
    createBridgeManager({
      sourceDir: src,
      stageDir: stage,
      watchdogIntervalMs: 0,
      cleanupOrphansFn: async () => {
        sweeps += 1;
        return { killed: [] };
      },
      spawnFn: (_exe, _args, opts) => spawn(process.execPath, [mockScript], opts),
    });

  try {
    // No Listen Along: a normal quit must not pay for a process sweep
    const quiet = make();
    quiet.syncSettings({ rpcEnabled: true, listenAlong: false });
    quiet.start();
    await waitFor(() => quiet.getStatus().connected);
    const afterStart = sweeps; // the single startup sweep
    await quiet.stop();
    assert.equal(sweeps, afterStart, "stop() must not sweep when no tunnel was requested");

    // Listen Along on: stop() sweeps leftover cloudflared once the bridge is gone
    const live = make();
    live.syncSettings({ rpcEnabled: true, listenAlong: true });
    live.start();
    await waitFor(() => live.getStatus().connected);
    const beforeStop = sweeps;
    await live.stop();
    assert.equal(sweeps, beforeStop + 1, "stop() should sweep cloudflared after a tunnel was requested");
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("adblocker refreshes stale filter cache past TTL, falls back safely when offline, and swallows cosmetic CSP errors", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ytm-adb-"));
  const cachePath = path.join(dir, "adblocker-ads.bin");
  fs.writeFileSync(cachePath, Buffer.from("OLD_CACHE"));
  // Backdate mtime by 10 days
  const tenDaysAgo = new Date(Date.now() - 10 * 24 * 60 * 60 * 1000);
  fs.utimesSync(cachePath, tenDaysAgo, tenDaysAgo);

  let failFresh = false;
  let freshCalls = 0;
  let cachedCalls = 0;

  function makeMockBlocker(label) {
    return {
      label,
      enabled: false,
      serialize: () => Buffer.from("FRESH_CACHE"),
      onBeforeRequest: (_d, cb) => cb({}),
      onHeadersReceived: (_d, cb) => cb({}),
      onInjectCosmeticFilters: async () => {
        throw new Error("Trusted Types CSP rejected script");
      },
      enableBlockingInSession() { this.enabled = true; },
      disableBlockingInSession() { this.enabled = false; },
      isBlockingEnabled() { return this.enabled; },
    };
  }

  const MockBlocker = {
    async fromPrebuiltAdsOnly(_fetchFn, caching) {
      if (!caching) {
        freshCalls += 1;
        if (failFresh) throw new Error("ENOTFOUND");
        return makeMockBlocker("fresh");
      }
      cachedCalls += 1;
      await caching.read(caching.path);
      return makeMockBlocker("cached");
    },
  };

  try {
    // 1. Offline refresh failure falls back cleanly to old cache
    failFresh = true;
    const offlineAb = createAdblocker({ cachePath, blockerClass: MockBlocker });
    assert.equal(await offlineAb.init({}, true), true);
    assert.equal(freshCalls, 1);
    assert.equal(cachedCalls, 1);
    assert.equal(fs.readFileSync(cachePath, "utf8"), "OLD_CACHE");

    // 2. Online stale refresh replaces cache atomically
    failFresh = false;
    const onlineAb = createAdblocker({ cachePath, blockerClass: MockBlocker });
    assert.equal(await onlineAb.init({}, true), true);
    assert.equal(freshCalls, 2);
    assert.equal(fs.readFileSync(cachePath, "utf8"), "FRESH_CACHE");

    // 3. Fresh cache (< 7d) skips refresh
    const freshAb = createAdblocker({ cachePath, blockerClass: MockBlocker });
    assert.equal(await freshAb.init({}, true), true);
    assert.equal(freshCalls, 2, "fresh cache must not trigger redundant network fetch");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("playlist importer resolves watch_videos redirect into native music.youtube.com queue and times out hung searches", async () => {
  const resolved = await resolveWatchVideosToYtmUrl(
    "https://www.youtube.com/watch_videos?video_ids=obLSGG-oEyw,dQw4w9WgXcQ",
    {
      fetchFn: async () => ({
        status: 303,
        headers: new Headers({
          location: "https://www.youtube.com/watch?v=obLSGG-oEyw&list=TLGGabc123456789",
        }),
      }),
    }
  );
  assert.equal(resolved, "https://music.youtube.com/watch?v=obLSGG-oEyw&list=TLGGabc123456789");

  // Network error still falls back to music.youtube.com (never www.youtube.com)
  const fallback = await resolveWatchVideosToYtmUrl(
    "https://www.youtube.com/watch_videos?video_ids=obLSGG-oEyw,dQw4w9WgXcQ",
    {
      fetchFn: async () => {
        throw new Error("offline");
      },
    }
  );
  assert.equal(fallback, "https://music.youtube.com/watch?v=obLSGG-oEyw");

  // Single track skips network redirect completely
  const single = await resolveWatchVideosToYtmUrl(
    "https://www.youtube.com/watch_videos?video_ids=obLSGG-oEyw",
    {
      fetchFn: async () => {
        throw new Error("should not fetch");
      },
    }
  );
  assert.equal(single, "https://music.youtube.com/watch?v=obLSGG-oEyw");

  // Per-request timeout prevents hung searches from stalling import
  const importer = createPlaylistImporter({
    requestTimeoutMs: 40,
    fetchFn: async (_url, opts) =>
      new Promise((_resolve, reject) => {
        opts.signal.addEventListener("abort", () => reject(new Error("aborted")));
      }),
  });
  const res = await importer.resolveTracks([{ title: "Slow Song", artist: "Test", query: "Slow Song" }]);
  assert.equal(res.done, 1);
  assert.equal(res.matched, 0);
});

test("updater retryDownload retries a failed verified download in-app instead of requiring browser fallback", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ytm-upd-retry-"));
  const payload = Buffer.alloc(64_000, 0x77);
  const sha = crypto.createHash("sha256").update(payload).digest("hex");
  const installerUrl =
    "https://github.com/Rikaremu/ytm-desktop/releases/download/v1.2.5/YTM.Desktop.by.Rika.Setup.1.2.5.exe";
  let downloadAttempt = 0;

  try {
    const checker = createUpdateChecker({
      currentVersion: "1.2.4",
      downloadDir: dir,
      retryDelayMs: 60_000,
      fetchFn: async (url) => {
        if (url === RELEASES_API_URL) {
          return {
            ok: true,
            status: 200,
            json: async () => ({
              tag_name: "v1.2.5",
              name: "v1.2.5",
              html_url: "https://github.com/Rikaremu/ytm-desktop/releases/tag/v1.2.5",
              assets: [
                {
                  name: "YTM.Desktop.by.Rika.Setup.1.2.5.exe",
                  browser_download_url: installerUrl,
                  size: payload.length,
                  digest: `sha256:${sha}`,
                },
              ],
            }),
          };
        }
        downloadAttempt += 1;
        if (downloadAttempt === 1) {
          throw new Error("ECONNRESET");
        }
        const stream = new ReadableStream({
          start(c) {
            c.enqueue(payload);
            c.close();
          },
        });
        return {
          ok: true,
          status: 200,
          headers: new Headers({ "content-length": String(payload.length) }),
          body: stream,
        };
      },
    });

    await checker.checkNow();
    await checker.waitForDownload();
    assert.equal(checker.getStatus().ready, false);
    assert.match(checker.getStatus().error || "", /ECONNRESET/);

    // Clicking Retry starts verified in-app download and succeeds
    assert.equal(checker.retryDownload(), true);
    await checker.waitForDownload();
    assert.equal(checker.getStatus().ready, true);
    assert.equal(checker.getStatus().error, null);
    checker.stop();
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("window-bounds-core clamps bounds to monitor workArea, formats live title, validates song links, and clamps zoom", () => {
  assert.equal(clampZoomFactor(1), 1);
  assert.equal(clampZoomFactor(0.2), 0.7);
  assert.equal(clampZoomFactor(3.0), 1.5);
  assert.equal(clampZoomFactor(1.14), 1.1);

  assert.equal(normalizeWindowBounds(null), null);
  assert.deepEqual(normalizeWindowBounds({ width: 500, height: 300, x: 100, y: 50, maximized: true }), {
    width: 780,
    height: 520,
    x: 100,
    y: 50,
    maximized: true,
  });

  // Off-screen coordinates (unplugged second monitor) recenter safely into workArea
  const fitted = fitBoundsToWorkArea(
    { width: 1200, height: 800, x: 3500, y: 100, maximized: false },
    { x: 0, y: 0, width: 1920, height: 1040 }
  );
  assert.equal(fitted.x, 360);
  assert.equal(fitted.y, 120);

  // Oversized saved window shrinks to monitor workArea
  const shrunk = fitBoundsToWorkArea(
    { width: 2560, height: 1440, x: 10, y: 10, maximized: false },
    { x: 0, y: 0, width: 1366, height: 728 }
  );
  assert.equal(shrunk.width, 1366);
  assert.equal(shrunk.height, 728);

  assert.equal(formatWindowTitle(null), "YTM Desktop by Rika");
  assert.equal(
    formatWindowTitle({ type: "STATE", title: "Lover Girl", artist: "Laufey", paused: true }),
    "YTM Desktop by Rika"
  );
  assert.equal(
    formatWindowTitle({ type: "STATE", title: "Lover Girl", artist: "Laufey", paused: false }),
    "Lover Girl — Laufey · YTM Desktop by Rika"
  );

  assert.equal(buildCleanSongUrl("obLSGG-oEyw"), "https://music.youtube.com/watch?v=obLSGG-oEyw");
  assert.equal(buildCleanSongUrl("bad"), null);

  const s = normalizeSettings({ zoomFactor: 1.2, windowBounds: { width: 1100, height: 700, x: 50, y: 50 } });
  assert.equal(s.zoomFactor, 1.2);
  assert.deepEqual(s.windowBounds, { width: 1100, height: 700, x: 50, y: 50, maximized: false });
  const ytm = pickYtmSettings(s);
  assert.equal("windowBounds" in ytm, false);
  assert.equal("zoomFactor" in ytm, false);
});

test("lyrics HTML contains all getElementById references used in lyrics.js", () => {
  const root = path.resolve(__dirname, "..");
  const html = fs.readFileSync(path.join(root, "src/renderer/lyrics/index.html"), "utf8");
  const js = fs.readFileSync(path.join(root, "src/renderer/lyrics/lyrics.js"), "utf8");
  const ids = [...js.matchAll(/getElementById\("([^"]+)"\)/g)].map((m) => m[1]);
  const missing = ids.filter((id) => !html.includes(`id="${id}"`));
  assert.deepEqual(missing, [], "Missing DOM IDs in src/renderer/lyrics/index.html");
});

test("bridge manager handles ytm-rpc v1.4.1 STATUS pushes (discordConnected, listenerCount, tunnelError)", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "ytm-bridge-v141-"));
  const src = path.join(root, "src");
  const stage = path.join(root, "stage");
  fs.mkdirSync(src, { recursive: true });
  fs.writeFileSync(path.join(src, "ytm_bridge.exe"), "placeholder");
  fs.writeFileSync(path.join(src, "config.json"), '{"client_id":"123","sync_port":28453}');

  const mockScript = path.join(root, "mock-v141.js");
  fs.writeFileSync(
    mockScript,
    `
    function writeMsg(obj) {
      const body = Buffer.from(JSON.stringify(obj), "utf8");
      const hdr = Buffer.alloc(4);
      hdr.writeUInt32LE(body.length, 0);
      process.stdout.write(Buffer.concat([hdr, body]));
    }
    writeMsg({
      type: "READY",
      version: "1.4.1",
      master: true,
      discordConnected: false,
      tunnelStatus: "off",
      tunnelUrl: null,
      tunnelError: null,
      listenerCount: 0
    });
    setTimeout(() => {
      writeMsg({
        type: "STATUS",
        master: true,
        discordConnected: true,
        tunnelStatus: "ready",
        tunnelUrl: "https://v141-live.trycloudflare.com",
        tunnelError: null,
        listenerCount: 3
      });
    }, 60);
    setTimeout(() => {
      writeMsg({
        type: "STATUS",
        master: true,
        discordConnected: true,
        tunnelStatus: "error",
        tunnelUrl: null,
        tunnelError: "Cloudflare rate-limited (429)",
        listenerCount: 0
      });
    }, 150);
    process.stdin.on("data", () => {});
    process.stdin.on("end", () => process.exit(0));
    `,
    "utf8"
  );

  const mgr = createBridgeManager({
    sourceDir: src,
    stageDir: stage,
    watchdogIntervalMs: 0,
    spawnFn: (_exe, _args, opts) => spawn(process.execPath, [mockScript], opts),
  });

  try {
    mgr.start();
    await waitFor(() => mgr.getStatus().connected && mgr.getStatus().version === "1.4.1");
    assert.equal(mgr.getStatus().discordConnected, false);

    await waitFor(() => mgr.getStatus().tunnelUrl === "https://v141-live.trycloudflare.com");
    assert.equal(mgr.getStatus().discordConnected, true);
    assert.equal(mgr.getStatus().tunnelStatus, "ready");
    assert.equal(mgr.getStatus().listenerCount, 3);
    assert.equal(mgr.getStatus().tunnelError, null);

    await waitFor(() => mgr.getStatus().tunnelStatus === "error");
    assert.equal(mgr.getStatus().tunnelError, "Cloudflare rate-limited (429)");
    assert.equal(mgr.getStatus().error, "Cloudflare rate-limited (429)");
    assert.equal(mgr.getStatus().listenerCount, 0);
  } finally {
    await mgr.stop();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("bridge manager Slave mode queries live status via refreshStatus() and watchdog PING", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "ytm-bridge-slave-"));
  const src = path.join(root, "src");
  const stage = path.join(root, "stage");
  fs.mkdirSync(src, { recursive: true });
  fs.writeFileSync(path.join(src, "ytm_bridge.exe"), "placeholder");
  fs.writeFileSync(path.join(src, "config.json"), '{"client_id":"123","sync_port":28453}');

  const mockScript = path.join(root, "mock-slave.js");
  fs.writeFileSync(
    mockScript,
    `
    let pingCount = 0;
    function writeMsg(obj) {
      const body = Buffer.from(JSON.stringify(obj), "utf8");
      const hdr = Buffer.alloc(4);
      hdr.writeUInt32LE(body.length, 0);
      process.stdout.write(Buffer.concat([hdr, body]));
    }
    writeMsg({
      type: "READY",
      version: "1.4.1",
      master: false,
      discordConnected: true,
      tunnelStatus: "off",
      tunnelUrl: null,
      tunnelError: null,
      listenerCount: 0
    });
    let buf = Buffer.alloc(0);
    process.stdin.on("data", (chunk) => {
      buf = Buffer.concat([buf, chunk]);
      while (buf.length >= 4) {
        const len = buf.readUInt32LE(0);
        if (buf.length < 4 + len) break;
        const msg = JSON.parse(buf.subarray(4, 4 + len).toString("utf8"));
        buf = buf.subarray(4 + len);
        if (msg.type === "PING") {
          pingCount += 1;
          writeMsg({
            type: "PONG",
            master: false,
            discordConnected: true,
            tunnelStatus: "ready",
            tunnelUrl: "https://master-room.trycloudflare.com",
            tunnelError: null,
            listenerCount: pingCount
          });
        }
      }
    });
    process.stdin.on("end", () => process.exit(0));
    `,
    "utf8"
  );

  const mgr = createBridgeManager({
    sourceDir: src,
    stageDir: stage,
    watchdogIntervalMs: 0,
    spawnFn: (_exe, _args, opts) => spawn(process.execPath, [mockScript], opts),
  });

  try {
    mgr.start();
    await waitFor(() => mgr.getStatus().connected && mgr.getStatus().master === false);
    assert.equal(mgr.getStatus().discordConnected, true);

    assert.equal(mgr.refreshStatus(), true);
    await waitFor(() => mgr.getStatus().tunnelUrl === "https://master-room.trycloudflare.com");
    assert.equal(mgr.getStatus().listenerCount, 1);

    mgr.runWatchdogTick();
    await waitFor(() => mgr.getStatus().listenerCount === 2);
    assert.equal(mgr.getStatus().listenerCount, 2);
  } finally {
    await mgr.stop();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("playlist tools never physically reorder YTM's row nodes and prefer the visible shelf across SPA navigation", () => {
  const src = fs.readFileSync(
    path.resolve(__dirname, "..", "src/preload/ytm-playlist-tools.js"),
    "utf8"
  );
  assert.doesNotMatch(src, /contents\.prepend\(/, "must not move YTM rows via prepend");
  assert.doesNotMatch(src, /appendChild\(m\.el\)/, "must not re-append YTM rows");
  assert.match(src, /style\.order/, "sorting must be visual-only via CSS order");
  assert.match(src, /sortMode === "original"/, "Original order must leave the DOM untouched");
  assert.match(src, /querySelectorAll\("ytmusic-playlist-shelf-renderer"\)/, "must scan all shelves to avoid hidden SPA leftovers");
  assert.match(src, /isVisibleShelf/, "must prefer visible shelf");
});

test("main-world script makes greyed-out non-music playlist rows clickable without hijacking menu or links", () => {
  const src = fs.readFileSync(
    path.resolve(__dirname, "..", "src/preload/ytm-main-world.js"),
    "utf8"
  );
  assert.match(src, /installNonMusicPlaylistRows/);
  assert.match(src, /data-ytm-desktop-vid/);
  assert.match(src, /YTMUSIC-MENU-RENDERER/);
  assert.doesNotMatch(src, /\.innerHTML\s*=/, "main-world script must stay Trusted Types CSP safe");
});

test("mergeWebPlaylistIntoRemixQueue inserts missing non-music playlist items in order while preserving native YTM entries", () => {
  const { mergeWebPlaylistIntoRemixQueue, buildMainWorldScript } = require("../src/preload/ytm-main-world");

  // 1. Mixed playlist: preserves native music entry and splices missing non-music entry at exact index
  const remix = {
    contents: {
      singleColumnMusicWatchNextResultsRenderer: {
        tabbedRenderer: {
          watchNextTabbedResultsRenderer: {
            tabs: [
              {
                tabRenderer: {
                  content: {
                    musicQueueRenderer: {
                      content: {
                        playlistPanelRenderer: {
                          playlistId: "PLtest",
                          contents: [
                            {
                              playlistPanelVideoRenderer: {
                                videoId: "music111111",
                                playlistSetVideoId: "set1",
                                title: { runs: [{ text: "Native Song" }] },
                                customNativeField: "KEEP_ME",
                              },
                            },
                          ],
                        },
                      },
                    },
                  },
                },
              },
            ],
          },
        },
      },
    },
  };
  const web = {
    contents: {
      twoColumnWatchNextResults: {
        playlist: {
          playlist: {
            playlistId: "PLtest",
            contents: [
              {
                playlistPanelVideoRenderer: {
                  videoId: "music111111",
                  playlistSetVideoId: "set1",
                  title: { simpleText: "Web Copy Should Not Replace Native" },
                },
              },
              {
                playlistPanelVideoRenderer: {
                  videoId: "nonmusic222",
                  playlistSetVideoId: "set2",
                  title: { simpleText: "Non-Music Upload" },
                  shortBylineText: { runs: [{ text: "Uploader" }] },
                  lengthText: { simpleText: "1:04" },
                },
              },
            ],
          },
        },
      },
    },
  };

  const merged = mergeWebPlaylistIntoRemixQueue(remix, web, "PLtest", "nonmusic222");
  assert.equal(merged.changed, true);
  assert.equal(merged.added, 1);
  const out =
    merged.data.contents.singleColumnMusicWatchNextResultsRenderer.tabbedRenderer
      .watchNextTabbedResultsRenderer.tabs[0].tabRenderer.content.musicQueueRenderer.content
      .playlistPanelRenderer.contents;
  assert.equal(out.length, 2);
  assert.equal(out[0].playlistPanelVideoRenderer.customNativeField, "KEEP_ME");
  assert.equal(out[1].playlistPanelVideoRenderer.videoId, "nonmusic222");
  assert.equal(out[1].playlistPanelVideoRenderer.selected, true);
  assert.equal(out[1].playlistPanelVideoRenderer.title.runs[0].text, "Non-Music Upload");
  assert.equal(out[1].playlistPanelVideoRenderer.navigationEndpoint.watchEndpoint.playlistId, "PLtest");

  // 2. Empty WEB_REMIX queue (all non-music playlist) still builds playlistPanelRenderer and removes hack
  const emptyRemix = {
    contents: {
      singleColumnMusicWatchNextResultsRenderer: {
        tabbedRenderer: {
          watchNextTabbedResultsRenderer: {
            tabs: [{ tabRenderer: { content: { musicQueueRenderer: { hack: true } } } }],
          },
        },
      },
    },
  };
  const emptyMerged = mergeWebPlaylistIntoRemixQueue(emptyRemix, web, "PLtest", "nonmusic222");
  assert.equal(emptyMerged.changed, true);
  const mq =
    emptyMerged.data.contents.singleColumnMusicWatchNextResultsRenderer.tabbedRenderer
      .watchNextTabbedResultsRenderer.tabs[0].tabRenderer.content.musicQueueRenderer;
  assert.equal(mq.hack, undefined);
  assert.equal(mq.content.playlistPanelRenderer.contents.length, 2);

  // 3. Serialized main-world script parses cleanly with valid syntax
  const script = buildMainWorldScript("testnonce", true);
  assert.doesNotThrow(() => new Function(script), "generated main-world script must be syntactically valid");
});

test("window-manager overrides will-prevent-unload on ytmView so YTM beforeunload never blocks navigation while playing", () => {
  const wm = fs.readFileSync(
    path.resolve(__dirname, "..", "src/main/window-manager.js"),
    "utf8"
  );
  assert.match(wm, /ytmView\.webContents\.on\("will-prevent-unload"/);
  assert.match(wm, /ev\.preventDefault\(\)/);
});
