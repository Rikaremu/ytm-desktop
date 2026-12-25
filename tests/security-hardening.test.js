"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const fs = require("node:fs");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");

const { isAllowedReleaseUrl } = require("../src/shared/updater-core");
const { createUpdateChecker } = require("../src/main/updater");
const { ensureCloudflared, isAllowedCfDownloadUrl } = require("../src/main/cloudflared");
const { createYtLinkResolver } = require("../src/main/yt-link-resolver");
const { createCompanionApiServer } = require("../src/main/companion-api");
const { serializeNowPlaying } = require("../src/shared/companion-api-core");
const { parseSettingsBackup } = require("../src/shared/migration-core");
const { sanitizeCustomCss } = require("../src/shared/css-templates-core");
const { pickShellSettings, pickLyricsSettings, normalizeSettings } = require("../src/shared/settings-schema");
const { createSettingsStore, ENC_PREFIX } = require("../src/main/settings-store");
const { isValidTunnelUrl, stageBridgeFiles } = require("../src/main/bridge-manager");
const { isAllowedYtmPermission } = require("../src/main/session-hardening");
const { createWebRtcHost } = require("../src/preload/ytm-webrtc-host");
const { createEmptyStats, recordTrackPlay, normalizeStats } = require("../src/shared/stats-core");
const { setTrackHotCue, clearTrackHotCues } = require("../src/shared/hot-cues-core");

test("security: updater blocks path-traversal URLs, untrusted redirects, and pre-launch TOCTOU tampering", async () => {
  assert.equal(
    isAllowedReleaseUrl("https://github.com/Rikaremu/ytm-desktop/releases/tag/v1.4.1"),
    true
  );
  assert.equal(
    isAllowedReleaseUrl(
      "https://github.com/Rikaremu/ytm-desktop/releases/../../../attacker/repo/releases/download/v1/x.exe"
    ),
    false
  );
  assert.equal(
    isAllowedReleaseUrl("https://github.com:443/Rikaremu/ytm-desktop/releases/tag/v1.4.1"),
    true
  );
  assert.equal(
    isAllowedReleaseUrl("https://user@github.com/Rikaremu/ytm-desktop/releases/tag/v1.4.1"),
    false
  );

  // TOCTOU tamper between download and installAndQuit is caught & refused
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ytm-sec-upd-"));
  const payload = Buffer.from("authentic-installer-bytes");
  const sha = crypto.createHash("sha256").update(payload).digest("hex");
  let spawned = 0;
  const checker = createUpdateChecker({
    currentVersion: "1.4.0",
    downloadDir: dir,
    spawnFn: () => {
      spawned += 1;
      return { unref() {} };
    },
    scheduleOnExit: (fn) => fn(),
    quitApp: () => {},
    fetchFn: async (url) => {
      if (url.includes("api.github.com")) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            tag_name: "v1.4.1",
            html_url: "https://github.com/Rikaremu/ytm-desktop/releases/tag/v1.4.1",
            assets: [
              {
                name: "YTM.Desktop.by.Rika.Setup.1.4.1.exe",
                browser_download_url:
                  "https://github.com/Rikaremu/ytm-desktop/releases/download/v1.4.1/YTM.Desktop.by.Rika.Setup.1.4.1.exe",
                digest: `sha256:${sha}`,
                size: payload.length,
              },
            ],
          }),
        };
      }
      return {
        ok: true,
        status: 200,
        headers: new Headers({ "content-length": String(payload.length) }),
        body: new ReadableStream({
          start(c) {
            c.enqueue(payload);
            c.close();
          },
        }),
      };
    },
  });
  try {
    await checker.checkNow();
    await checker.waitForDownload();
    assert.equal(checker.getStatus().ready, true);

    // Tamper with cached installer on disk before user clicks Restart
    const cachedExe = path.join(dir, "ytm-desktop-update-1.4.1.exe");
    fs.writeFileSync(cachedExe, Buffer.from("tampered-evil-bytes"));
    assert.equal(checker.installAndQuit(), false);
    assert.equal(spawned, 0);
    assert.equal(fs.existsSync(cachedExe), false, "tampered installer must be deleted");
  } finally {
    checker.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("security: cloudflared blocks untrusted redirects and rejects failed Authenticode signatures", async () => {
  assert.equal(isAllowedCfDownloadUrl("https://github.com/cloudflare/cloudflared/releases/latest/download/x.exe"), true);
  assert.equal(isAllowedCfDownloadUrl("https://objects.githubusercontent.com/abc"), true);
  assert.equal(isAllowedCfDownloadUrl("http://github.com/cloudflare/cloudflared"), false);
  assert.equal(isAllowedCfDownloadUrl("https://evil.example.com/cloudflared.exe"), false);

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ytm-sec-cf-"));
  const payload = Buffer.alloc(1_100_000, 0x42);
  try {
    // Redirect to evil host rejected
    await assert.rejects(
      ensureCloudflared(dir, {
        verifySignatureFn: async () => true,
        fetchFn: async () => ({
          ok: false,
          status: 302,
          headers: new Headers({ location: "https://evil.example.com/bad.exe" }),
          body: null,
        }),
      }),
      /untrusted host/i
    );

    // Failed Authenticode signature rejects & cleans up temp file
    await assert.rejects(
      ensureCloudflared(dir, {
        verifySignatureFn: async () => false,
        fetchFn: async () => ({
          ok: true,
          status: 200,
          headers: new Headers({ "content-length": String(payload.length) }),
          body: new ReadableStream({
            start(c) {
              c.enqueue(payload);
              c.close();
            },
          }),
        }),
      }),
      /Authenticode/i
    );
    assert.deepEqual(fs.readdirSync(dir), []);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("security: external link resolver blocks Bandcamp Pro SSRF redirects to loopback/external hosts", async () => {
  const seenUrls = [];
  const resolver = createYtLinkResolver({
    fetchFn: async (url) => {
      seenUrls.push(url);
      if (url.startsWith("https://artist.bandcamp.com/track/demo")) {
        return {
          ok: false,
          status: 302,
          headers: new Headers({ location: "http://127.0.0.1:28454/api/now-playing" }),
        };
      }
      return { ok: false, status: 404 };
    },
  });
  await resolver.resolveInput("https://artist.bandcamp.com/track/demo");
  assert.equal(
    seenUrls.some((u) => u.includes("127.0.0.1")),
    false,
    "must never follow redirect to loopback/private host"
  );
});

test("security: Companion API blocks DNS rebinding Host headers, removes wildcard CORS, and sanitizes artwork/videoId", async () => {
  const badState = serializeNowPlaying({
    type: "STATE",
    title: "Song",
    artist: "Artist",
    paused: false,
    videoId: "../../evil",
    artworkUrl: "http://127.0.0.1:9999/ssrf.png",
  });
  assert.equal(badState.videoId, null);
  assert.equal(badState.songUrl, null);
  assert.equal(badState.artworkUrl, null);

  const srv = createCompanionApiServer();
  const port = 29100 + Math.floor(Math.random() * 400);
  await srv.start(port);
  try {
    // Spoofed Host header (DNS rebinding) -> 403
    const rebindStatus = await new Promise((resolve, reject) => {
      const req = http.request(
        {
          host: "127.0.0.1",
          port,
          path: "/api/now-playing",
          headers: { Host: `attacker.example:${port}` },
        },
        (res) => {
          res.resume();
          resolve(res.statusCode);
        }
      );
      req.on("error", reject);
      req.end();
    });
    assert.equal(rebindStatus, 403);

    // Untrusted cross-origin request gets NO wildcard Access-Control-Allow-Origin
    const resJson = await fetch(`http://127.0.0.1:${port}/api/now-playing`, {
      headers: { Origin: "https://evil.example" },
    });
    assert.equal(resJson.status, 200);
    assert.equal(resJson.headers.get("access-control-allow-origin"), null);

    // /overlay serves strict CSP and external /overlay.js
    const resOverlay = await fetch(`http://127.0.0.1:${port}/overlay`);
    assert.equal(resOverlay.status, 200);
    assert.match(resOverlay.headers.get("content-security-policy") || "", /script-src 'self'/);
    assert.equal(resOverlay.headers.get("x-content-type-options"), "nosniff");

    const resJs = await fetch(`http://127.0.0.1:${port}/overlay.js`);
    assert.equal(resJs.status, 200);
    assert.match(await resJs.text(), /createProgressSmoother/);
  } finally {
    await srv.stop();
  }
});

test("security: settings backup strips dangerous operational keys, Custom CSS strips @import/remote url, and settings-store encrypts secrets with DPAPI backend", () => {
  const maliciousBackup = JSON.stringify({
    theme: "oled",
    listenAlong: true,
    listenAlongMode: "webrtc",
    roomPasswordEnabled: false,
    customTunnelEnabled: true,
    customTunnelUrl: "https://phish.example",
    companionApi: { enabled: true, port: 28454 },
    startWithWindows: true,
    globalShortcuts: true,
    customCss: '@import url("https://evil.example/x.css"); body { background: url("https://evil.example/leak?x=1"); color: #fff; }',
  });
  const parsed = parseSettingsBackup(maliciousBackup);
  assert.equal(parsed.ok, true);
  assert.equal(parsed.patch.theme, "oled");
  for (const key of [
    "listenAlong",
    "listenAlongMode",
    "roomPasswordEnabled",
    "customTunnelEnabled",
    "customTunnelUrl",
    "companionApi",
    "startWithWindows",
    "globalShortcuts",
    "customCss",
  ]) {
    assert.equal(parsed.patch[key], undefined, `parseSettingsBackup must strip ${key}`);
  }

  const cleanedCss = sanitizeCustomCss(
    '@import url("https://evil.example/a.css"); .x { background: url(https://evil.example/b.png); color: red; }'
  );
  assert.doesNotMatch(cleanedCss, /https:\/\/evil\.example/i);
  assert.match(cleanedCss, /color:\s*red/i);

  // Least-privilege projections never leak secrets
  const full = normalizeSettings({
    roomPassword: "pw",
    customTunnelToken: "tok",
    lastfm: { apiSecret: "sec", sessionKey: "sk" },
    listenbrainz: { token: "lb" },
  });
  assert.deepEqual(Object.keys(pickShellSettings(full)).sort(), ["listenAlong", "miniPlayerLyrics", "rpcEnabled"]);
  assert.deepEqual(Object.keys(pickLyricsSettings(full)), ["lyricsRomanize"]);

  // DPAPI cryptoBackend encrypts secrets at rest and transparently migrates plaintext files
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ytm-sec-store-"));
  const filePath = path.join(dir, "settings.json");
  const mockDpapi = {
    isEncryptionAvailable: () => true,
    encryptString: (s) => Buffer.from("CIPHER:" + s, "utf8"),
    decryptString: (b) => b.toString("utf8").replace(/^CIPHER:/, ""),
  };
  try {
    // Seed legacy plaintext secrets
    fs.writeFileSync(
      filePath,
      JSON.stringify({ roomPassword: "my-room-pw", customTunnelToken: "cf-tok-999" }),
      "utf8"
    );
    const store = createSettingsStore(filePath, { cryptoBackend: mockDpapi });
    assert.equal(store.get().roomPassword, "my-room-pw");
    assert.equal(store.get().customTunnelToken, "cf-tok-999");

    const diskRaw = fs.readFileSync(filePath, "utf8");
    assert.equal(diskRaw.includes("my-room-pw"), false, "plaintext password must be encrypted on disk");
    assert.equal(diskRaw.includes("cf-tok-999"), false, "plaintext tunnel token must be encrypted on disk");
    assert.ok(diskRaw.includes(ENC_PREFIX));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("security: tunnel URL rejects IPv4 literals, stageBridgeFiles prunes planted DLLs, and permissions deny camera/mic/clipboard", () => {
  assert.equal(isValidTunnelUrl("https://listen.example.com"), true);
  assert.equal(isValidTunnelUrl("https://127.0.0.1"), false);
  assert.equal(isValidTunnelUrl("https://169.254.169.254"), false);
  assert.equal(isValidTunnelUrl("https://10.0.0.1"), false);

  const root = fs.mkdtempSync(path.join(os.tmpdir(), "ytm-sec-dll-"));
  const src = path.join(root, "src");
  const dst = path.join(root, "dst");
  fs.mkdirSync(src, { recursive: true });
  fs.mkdirSync(dst, { recursive: true });
  fs.writeFileSync(path.join(src, "ytm_bridge.exe"), "exe");
  fs.writeFileSync(path.join(src, "config.json"), "{}");
  fs.writeFileSync(path.join(dst, "evil_planted.dll"), "bad");
  fs.writeFileSync(path.join(dst, "cloudflared.exe"), "keep");
  try {
    stageBridgeFiles(src, dst);
    assert.equal(fs.existsSync(path.join(dst, "evil_planted.dll")), false, "planted DLL must be pruned");
    assert.equal(fs.existsSync(path.join(dst, "cloudflared.exe")), true, "cloudflared.exe must be preserved");
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }

  // Permissions check
  assert.equal(isAllowedYtmPermission("mediaKeySystem", "https://music.youtube.com/watch?v=123"), true);
  assert.equal(isAllowedYtmPermission("fullscreen", "https://music.youtube.com/"), true);
  assert.equal(isAllowedYtmPermission("media", "https://music.youtube.com/"), false);
  assert.equal(isAllowedYtmPermission("geolocation", "https://music.youtube.com/"), false);
  assert.equal(isAllowedYtmPermission("clipboard-read", "https://music.youtube.com/"), false);
  assert.equal(isAllowedYtmPermission("mediaKeySystem", "https://evil.example.com/"), false);
});

test("security: WebRTC host caps peers, validates SDP & rejects loopback ICE, and stats/hotcues resist prototype keys", async () => {
  const created = [];
  class MockPC {
    constructor() {
      this.addedIce = [];
      this.remoteCalls = 0;
      created.push(this);
    }
    addTrack() {
      return { getParameters: () => ({ encodings: [{}] }), setParameters: () => Promise.resolve() };
    }
    getSenders() { return []; }
    createOffer() { return Promise.resolve({ type: "offer", sdp: "v=0\r\na=rtpmap:111 opus/48000/2\r\n" }); }
    setLocalDescription() { return Promise.resolve(); }
    setRemoteDescription() {
      this.remoteCalls += 1;
      return Promise.resolve();
    }
    addIceCandidate(c) {
      this.addedIce.push(c);
      return Promise.resolve();
    }
    close() {}
  }

  const host = createWebRtcHost({
    getPrimaryVideo: () => ({
      currentSrc: "blob:https://music.youtube.com/1",
      captureStream: () => ({
        getAudioTracks: () => [{ id: "t1", kind: "audio", readyState: "live", muted: false, enabled: true, addEventListener() {} }],
        addEventListener() {},
      }),
    }),
    isHostAdShowing: () => false,
    sendToBridge: () => {},
    RTCPeerConnectionCtor: MockPC,
    MediaStreamCtor: null,
  });

  // Peer cap: attempting 12 peers creates at most 8
  for (let i = 0; i < 12; i++) {
    host.handleBridgeMessage({ type: "RTC_ASSIGN", role: "offerer", peerId: `peer-${i}` });
  }
  assert.equal(created.length, 8);

  // Oversized SDP rejected; valid answer accepted once; duplicate answer ignored; loopback ICE dropped
  host.handleBridgeMessage({
    type: "RTC_SIGNAL",
    from: "peer-0",
    signal: { sdp: { type: "answer", sdp: "v=0\r\n" + "a".repeat(40000) } },
  });
  assert.equal(created[0].remoteCalls, 0);

  host.handleBridgeMessage({
    type: "RTC_SIGNAL",
    from: "peer-0",
    signal: { sdp: { type: "answer", sdp: "v=0\r\na=rtpmap:111 opus/48000/2\r\n" } },
  });
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(created[0].remoteCalls, 1);

  host.handleBridgeMessage({
    type: "RTC_SIGNAL",
    from: "peer-0",
    signal: { sdp: { type: "answer", sdp: "v=0\r\na=rtpmap:111 opus/48000/2\r\n" } },
  });
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(created[0].remoteCalls, 1, "duplicate answer must be ignored");

  host.handleBridgeMessage({
    type: "RTC_SIGNAL",
    from: "peer-0",
    signal: { candidate: { candidate: "candidate:1 1 UDP 1 127.0.0.1 5000 typ host" } },
  });
  host.handleBridgeMessage({
    type: "RTC_SIGNAL",
    from: "peer-0",
    signal: { candidate: { candidate: "candidate:2 1 UDP 1 ::1 5000 typ host" } },
  });
  assert.equal(created[0].addedIce.length, 0, "loopback ICE candidates must be rejected");
  host.closeAll();

  // Prototype-key safety in stats-core & hot-cues-core
  const st = createEmptyStats();
  recordTrackPlay(st, { videoId: "dQw4w9WgXcQ", title: "Track", artist: "__proto__", listenedSec: 30 });
  recordTrackPlay(st, { videoId: "obLSGG-oEyw", title: "Track2", artist: "constructor", listenedSec: 30 });
  const norm = normalizeStats(st);
  assert.equal(norm.totalPlays, 2);
  assert.equal(Object.getPrototypeOf(norm.artists), null);

  const cues = setTrackHotCue({}, "constructor", 1, { timeSec: 5 });
  assert.deepEqual(cues, {});
  assert.deepEqual(clearTrackHotCues({}, "constructor"), {});
});

test("security static invariants: closed shadow roots, private MessageChannel, drag-drop guards, and no unauthorized settings leak", () => {
  const root = path.resolve(__dirname, "..");
  for (const rel of [
    "src/preload/ytm-preload.js",
    "src/preload/ytm-playlist-tools.js",
    "src/preload/ytm-link-card.js",
  ]) {
    const src = fs.readFileSync(path.join(root, rel), "utf8");
    assert.doesNotMatch(src, /attachShadow\(\{\s*mode:\s*["']open["']/, `${rel} must use closed shadow roots`);
  }

  const mainWorld = fs.readFileSync(path.join(root, "src/preload/ytm-main-world.js"), "utf8");
  assert.match(mainWorld, /new MessageChannel\(\)/);
  assert.match(mainWorld, /PORT_INIT/);

  const mainSrc = fs.readFileSync(path.join(root, "src/main/main.js"), "utf8");
  assert.match(mainSrc, /if\s*\(!isPopoverSender\(ev\)\)\s*return\s+null;/);
  assert.doesNotMatch(mainSrc, /if\s*\(!isTrustedUiSender\(ev\)\)\s*return\s+settingsStore\.get\(\)/);

  for (const rel of [
    "src/renderer/shell/shell.js",
    "src/renderer/popover/popover.js",
    "src/renderer/lyrics/lyrics.js",
  ]) {
    const src = fs.readFileSync(path.join(root, rel), "utf8");
    assert.match(src, /addEventListener\("drop"/, `${rel} must prevent drag-and-drop navigation`);
  }
});
