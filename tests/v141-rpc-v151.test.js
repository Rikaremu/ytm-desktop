"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawn } = require("node:child_process");

const {
  DEFAULT_SETTINGS,
  normalizeSettings,
  pickYtmSettings,
  didBridgeSettingsChange,
} = require("../src/shared/settings-schema");
const {
  sanitizeRtcBitrate,
  enableHiFiOpus,
  createWebRtcHost,
} = require("../src/preload/ytm-webrtc-host");
const { createBridgeManager } = require("../src/main/bridge-manager");
const {
  extractYtmLyricsBrowseId,
  extractYtmLyricsFromBrowse,
} = require("../src/shared/lyrics-core");
const { createLyricsClient } = require("../src/main/lyrics");
const { IPC } = require("../src/shared/constants");
const { parseDeepLinkUrl } = require("../src/shared/deep-link-core");
const { createUpdateChecker } = require("../src/main/updater");

async function waitFor(predicate, timeoutMs = 2500) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (predicate()) return;
    await new Promise((r) => setTimeout(r, 20));
  }
}

test("settings-schema v1.4.1 defaults, normalization, and maxListeners clamping", () => {
  assert.equal(DEFAULT_SETTINGS.showPlaybackRate, true);
  assert.equal(DEFAULT_SETTINGS.listenAlongMode, "youtube");
  assert.equal(DEFAULT_SETTINGS.rtcBitrate, 128);
  assert.equal(DEFAULT_SETTINGS.maxListeners, 100);

  // YT Sync caps maxListeners at 200
  const ytNorm = normalizeSettings({
    showPlaybackRate: false,
    listenAlongMode: "youtube",
    rtcBitrate: 192,
    maxListeners: 500,
  });
  assert.equal(ytNorm.showPlaybackRate, false);
  assert.equal(ytNorm.listenAlongMode, "youtube");
  assert.equal(ytNorm.rtcBitrate, 192);
  assert.equal(ytNorm.maxListeners, 200);

  // Live Audio (WebRTC) allows up to 10000
  const rtcNorm = normalizeSettings({
    listenAlongMode: "webrtc",
    rtcBitrate: 96,
    maxListeners: 2500,
  });
  assert.equal(rtcNorm.listenAlongMode, "webrtc");
  assert.equal(rtcNorm.rtcBitrate, 96);
  assert.equal(rtcNorm.maxListeners, 2500);

  const rtcOver = normalizeSettings({
    listenAlongMode: "webrtc",
    rtcBitrate: 999,
    maxListeners: 99999,
  });
  assert.equal(rtcOver.rtcBitrate, 128);
  assert.equal(rtcOver.maxListeners, 10000);

  const invalid = normalizeSettings({
    listenAlongMode: "bogus",
    maxListeners: -5,
  });
  assert.equal(invalid.listenAlongMode, "youtube");
  assert.equal(invalid.maxListeners, 100);

  // didBridgeSettingsChange detects all new bridge fields
  const base = normalizeSettings({});
  assert.equal(didBridgeSettingsChange(base, { ...base, showPlaybackRate: false }), true);
  assert.equal(didBridgeSettingsChange(base, { ...base, listenAlongMode: "webrtc" }), true);
  assert.equal(didBridgeSettingsChange(base, { ...base, rtcBitrate: 192 }), true);
  assert.equal(didBridgeSettingsChange(base, { ...base, maxListeners: 50 }), true);

  // pickYtmSettings exposes rtcBitrate while excluding bridge secrets
  const picked = pickYtmSettings({ ...rtcNorm, roomPassword: "secret", customTunnelToken: "tok" });
  assert.equal(picked.rtcBitrate, 96);
  assert.equal(picked.roomPassword, undefined);
  assert.equal(picked.customTunnelToken, undefined);
});

test("enableHiFiOpus munges Opus fmtp cleanly and preserves unrelated SDP", () => {
  assert.equal(sanitizeRtcBitrate(96), 96);
  assert.equal(sanitizeRtcBitrate(192), 192);
  assert.equal(sanitizeRtcBitrate(128), 128);
  assert.equal(sanitizeRtcBitrate(256), 128);

  const sdpWithFmtp = [
    "v=0",
    "m=audio 9 UDP/TLS/RTP/SAVPF 111",
    "a=rtpmap:111 opus/48000/2",
    "a=fmtp:111 minptime=10;useinbandfec=0;stereo=0",
    "",
  ].join("\r\n");

  const munged = enableHiFiOpus(sdpWithFmtp, 192000);
  assert.match(
    munged,
    /a=fmtp:111 minptime=10;stereo=1;sprop-stereo=1;maxaveragebitrate=192000;usedtx=0;cbr=0;useinbandfec=1/
  );
  assert.doesNotMatch(munged, /stereo=0/);
  assert.doesNotMatch(munged, /useinbandfec=0/);

  // Inserts fmtp line if missing
  const sdpNoFmtp = ["v=0", "a=rtpmap:111 opus/48000/2", "a=sendonly", ""].join("\r\n");
  const inserted = enableHiFiOpus(sdpNoFmtp, 128000);
  assert.match(
    inserted,
    /a=rtpmap:111 opus\/48000\/2\r\na=fmtp:111 stereo=1;sprop-stereo=1;maxaveragebitrate=128000;usedtx=0;cbr=0;useinbandfec=1\r\na=sendonly/
  );

  // Leaves non-Opus SDP untouched
  const pcmSdp = "v=0\r\na=rtpmap:0 PCMU/8000\r\n";
  assert.equal(enableHiFiOpus(pcmSdp, 128000), pcmSdp);
});

test("createWebRtcHost handles unavailable video, offer/answer signaling, bitrate updates, 0ms ad mute, and cleanup", async () => {
  const outbound = [];
  const createdPcs = [];
  let adShowing = false;
  let activeVideo = null;

  class MockPeerConnection {
    constructor(cfg) {
      this.cfg = cfg;
      this.iceConnectionState = "new";
      this.closed = false;
      this.localDesc = null;
      this.remoteDesc = null;
      this.addedIce = [];
      this.senders = [];
      createdPcs.push(this);
    }
    addTrack(track) {
      const sender = {
        track,
        params: { encodings: [{}] },
        getParameters() {
          return this.params;
        },
        setParameters(p) {
          this.params = p;
          return Promise.resolve();
        },
        replaceTrack(next) {
          this.track = next;
          return Promise.resolve();
        },
      };
      this.senders.push(sender);
      return sender;
    }
    getSenders() {
      return this.senders;
    }
    createOffer() {
      return Promise.resolve({
        type: "offer",
        sdp: "v=0\r\na=rtpmap:111 opus/48000/2\r\na=fmtp:111 minptime=10\r\n",
      });
    }
    setLocalDescription(desc) {
      this.localDesc = desc;
      return Promise.resolve();
    }
    setRemoteDescription(desc) {
      this.remoteDesc = desc;
      return Promise.resolve();
    }
    addIceCandidate(cand) {
      this.addedIce.push(cand);
      return Promise.resolve();
    }
    close() {
      this.closed = true;
    }
  }

  const host = createWebRtcHost({
    getPrimaryVideo: () => activeVideo,
    isHostAdShowing: () => adShowing,
    sendToBridge: (msg) => outbound.push(msg),
    initialBitrateKbps: 192,
    RTCPeerConnectionCtor: MockPeerConnection,
    MediaStreamCtor: null,
  });

  // 1. No video -> HOST_RTC_UNAVAILABLE
  host.handleBridgeMessage({ type: "RTC_ASSIGN", role: "offerer", peerId: "peer-1" });
  assert.equal(outbound.length, 1);
  assert.equal(outbound[0].type, "HOST_RTC_UNAVAILABLE");

  // 2. Provide playable video with captureStream()
  const mockTrack = {
    id: "trk-1",
    kind: "audio",
    readyState: "live",
    muted: false,
    enabled: true,
    contentHint: "",
    addEventListener() {},
  };
  activeVideo = {
    currentSrc: "blob:https://music.youtube.com/track-1",
    paused: false,
    muted: false,
    volume: 1,
    currentTime: 2,
    readyState: 4,
    captureStream() {
      return {
        getAudioTracks: () => [mockTrack],
        addEventListener() {},
      };
    },
  };

  outbound.length = 0;
  host.handleBridgeMessage({ type: "RTC_ASSIGN", role: "offerer", peerId: "peer-1" });
  await waitFor(() => outbound.some((m) => m.type === "HOST_RTC_SIGNAL"));

  assert.equal(createdPcs.length, 1);
  const pc = createdPcs[0];
  assert.equal(mockTrack.contentHint, "music");
  assert.equal(pc.senders[0].params.encodings[0].maxBitrate, 192000);
  // Local description stays unmodified (JSEP safe); wire offer has Hi-Fi Opus fmtp
  assert.doesNotMatch(pc.localDesc.sdp, /maxaveragebitrate=/);
  const wireOffer = outbound.find((m) => m.type === "HOST_RTC_SIGNAL");
  assert.equal(wireOffer.to, "peer-1");
  assert.match(wireOffer.signal.sdp.sdp, /stereo=1;sprop-stereo=1;maxaveragebitrate=192000;usedtx=0;cbr=0;useinbandfec=1/);

  // 3. ICE candidate arriving BEFORE answer is queued, then flushed once answer arrives
  host.handleBridgeMessage({
    type: "RTC_SIGNAL",
    from: "peer-1",
    signal: { candidate: { candidate: "candidate:1 1 UDP 1 1.2.3.4 5000 typ host" } },
  });
  assert.equal(pc.addedIce.length, 0);

  host.handleBridgeMessage({
    type: "RTC_SIGNAL",
    from: "peer-1",
    signal: {
      sdp: {
        type: "answer",
        sdp: "v=0\r\na=rtpmap:111 opus/48000/2\r\na=fmtp:111 minptime=10\r\n",
      },
    },
  });
  await waitFor(() => pc.addedIce.length === 1);
  assert.match(pc.remoteDesc.sdp, /maxaveragebitrate=192000/);

  // 4. Live bitrate update updates active sender encoding parameters
  host.setBitrate(96);
  assert.equal(host.getBitrate(), 96);
  assert.equal(pc.senders[0].params.encodings[0].maxBitrate, 96000);

  // 5. Ad mute syncs on initial check, mutes at 0ms on ad start, restores post-ad, and clears on pagehide closeAll
  outbound.length = 0;
  host.syncAdMute(); // initial startup sync clears any stale ad-muted state from a refresh
  assert.deepEqual(outbound, [{ type: "HOST_AD_STATE", adPlaying: false }]);

  outbound.length = 0;
  adShowing = true;
  host.syncAdMute();
  assert.equal(mockTrack.enabled, false);
  assert.equal(host.isAdMuted(), true);
  assert.deepEqual(outbound, [{ type: "HOST_AD_STATE", adPlaying: true }]);

  outbound.length = 0;
  adShowing = false;
  host.syncAdMute();
  assert.deepEqual(outbound, [{ type: "HOST_AD_STATE", adPlaying: false }]);
  await waitFor(() => mockTrack.enabled === true, 800);
  assert.equal(mockTrack.enabled, true);

  // Mid-ad pagehide closeAll({ clearAdState: true }) sends HOST_AD_STATE false
  adShowing = true;
  host.syncAdMute();
  outbound.length = 0;
  host.closeAll({ clearAdState: true });
  assert.deepEqual(outbound, [{ type: "HOST_AD_STATE", adPlaying: false }]);
  assert.equal(host.hasActivePeers(), false);
  assert.equal(pc.closed, true);
});

test("bridge-manager sends v1.5.1 SET_LISTEN_MODE & showPlaybackRate, relays RTC frames, and guards Slave READY", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "ytm-bridge-v151-"));
  const src = path.join(root, "src");
  const stage = path.join(root, "stage");
  fs.mkdirSync(src, { recursive: true });
  fs.writeFileSync(path.join(src, "ytm_bridge.exe"), "placeholder");
  fs.writeFileSync(path.join(src, "config.json"), '{"client_id":"123"}');

  // Mock bridge starts as SLAVE with an active Master tunnel, then promotes to MASTER on PING
  const mockScript = path.join(root, "mock-v151.js");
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
      version: "1.5.1",
      master: false,
      discordConnected: true,
      tunnelStatus: "ready",
      tunnelUrl: "https://master-room.example.com",
      listenMode: "webrtc",
      rtcBitrate: 192,
      maxListeners: 500,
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
          writeMsg({
            type: "PONG",
            master: true,
            discordConnected: true,
            tunnelStatus: "ready",
            tunnelUrl: "https://master-room.example.com",
          });
        } else if (msg.type === "SET_LISTEN_MODE") {
          writeMsg({ type: "OK", listenMode: msg.mode, rtcBitrate: msg.bitrate, maxListeners: msg.maxListeners });
          writeMsg({ type: "RTC_ASSIGN", role: "offerer", peerId: "p-42" });
        } else {
          writeMsg({ type: "OK" });
        }
      }
    });
    process.stdin.on("end", () => process.exit(0));
    `,
    "utf8"
  );

  const sentMsgs = [];
  const rtcEvents = [];
  const mgr = createBridgeManager({
    sourceDir: src,
    stageDir: stage,
    watchdogIntervalMs: 0,
    onRtcMessage: (m) => rtcEvents.push(m),
    spawnFn: (_exe, _args, opts) => {
      const p = spawn(process.execPath, [mockScript], opts);
      const origWrite = p.stdin.write.bind(p.stdin);
      p.stdin.write = (buf, ...rest) => {
        try {
          sentMsgs.push(JSON.parse(buf.subarray(4).toString("utf8")));
        } catch (_) {}
        return origWrite(buf, ...rest);
      };
      return p;
    },
  });

  try {
    // Configure local settings with listenAlong: false BEFORE Slave connects
    mgr.syncSettings({
      rpcEnabled: true,
      showPlaybackRate: false,
      listenAlong: false,
      listenAlongMode: "webrtc",
      rtcBitrate: 192,
      maxListeners: 500,
    });
    mgr.start();
    await waitFor(() => mgr.getStatus().connected);

    // Slave READY must NOT send TUNNEL_OFF or clobber Master's active tunnel
    assert.equal(mgr.getStatus().master, false);
    assert.equal(mgr.getStatus().tunnelStatus, "ready");
    assert.equal(mgr.getStatus().tunnelUrl, "https://master-room.example.com");
    assert.equal(mgr.getStatus().listenMode, "webrtc");
    assert.equal(mgr.getStatus().rtcBitrate, 192);
    assert.equal(mgr.getStatus().maxListeners, 500);
    assert.equal(
      sentMsgs.some((m) => m.type === "TUNNEL_OFF" || m.type === "CLEAR"),
      false,
      "Slave READY must not send TUNNEL_OFF or CLEAR to Master"
    );

    // Trigger PING via runWatchdogTick -> mock promotes Slave to Master -> replays settings
    mgr.runWatchdogTick();
    await waitFor(() => mgr.getStatus().master === true);
    await waitFor(() => rtcEvents.some((m) => m.type === "RTC_ASSIGN"));

    const rpcSet = sentMsgs.find((m) => m.type === "SET_RPC_SETTINGS");
    assert.ok(rpcSet, "expected SET_RPC_SETTINGS after Slave->Master promotion");
    assert.equal(rpcSet.showPlaybackRate, false);

    const modeSet = sentMsgs.find((m) => m.type === "SET_LISTEN_MODE");
    assert.deepEqual(modeSet, {
      type: "SET_LISTEN_MODE",
      mode: "webrtc",
      bitrate: 192,
      maxListeners: 500,
    });

    // Inbound RTC_ASSIGN relayed cleanly
    assert.deepEqual(rtcEvents[0], { type: "RTC_ASSIGN", role: "offerer", peerId: "p-42" });

    // Outbound RTC helper methods (wire frame types expected by ytm_bridge.py v1.5.1)
    sentMsgs.length = 0;
    mgr.sendRtcSignal("p-42", { sdp: { type: "offer", sdp: "v=0" } });
    mgr.sendRtcUnavailable("DRM blocked");
    mgr.sendHostAdState(true);
    assert.deepEqual([...sentMsgs], [
      { type: "RTC_SIGNAL", to: "p-42", signal: { sdp: { type: "offer", sdp: "v=0" } } },
      { type: "RTC_HOST_UNAVAILABLE", reason: "DRM blocked" },
      { type: "HOST_AD_STATE", adPlaying: true },
    ]);

    // Stopping emits RTC_RESET to renderer
    rtcEvents.length = 0;
    await mgr.stop();
    assert.ok(
      rtcEvents.some((m) => m.type === "RTC_RESET"),
      "expected RTC_RESET on bridge stop"
    );
  } finally {
    await mgr.stop();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("v1.4.1 Social UI controls exist without inline styles and WebRTC preload avoids innerHTML", () => {
  const html = fs.readFileSync(
    path.join(__dirname, "..", "src", "renderer", "popover", "index.html"),
    "utf8"
  );
  for (const id of [
    "chk-rpc-speed-badge",
    "sel-listen-mode",
    "listen-mode-info",
    "wrap-rtc-bitrate",
    "sel-rtc-bitrate",
    "inp-max-listeners",
    "btn-save-max-listeners",
    "lbl-max-listeners-status",
  ]) {
    assert.ok(html.includes(`id="${id}"`), `Missing #${id} in popover/index.html`);
  }
  assert.doesNotMatch(html, /\sstyle\s*=/i, "popover/index.html must not contain inline style attributes");

  const rtcPreload = fs.readFileSync(
    path.join(__dirname, "..", "src", "preload", "ytm-webrtc-host.js"),
    "utf8"
  );
  assert.doesNotMatch(rtcPreload, /\.innerHTML\s*=/, "ytm-webrtc-host.js must not assign innerHTML");
});

test("YTM built-in lyrics fallback parses browseId, plain shelf, and timed lyrics when LRCLIB misses", async () => {
  const sampleNext = {
    contents: {
      singleColumnMusicWatchNextResultsRenderer: {
        tabbedRenderer: {
          watchNextTabbedResultsRenderer: {
            tabs: [
              { tabRenderer: { title: "Up next", endpoint: { browseEndpoint: { browseId: "FEqueue" } } } },
              { tabRenderer: { title: "Lyrics", endpoint: { browseEndpoint: { browseId: "MPLYt_abc123XYZ" } } } },
            ],
          },
        },
      },
    },
  };
  assert.equal(extractYtmLyricsBrowseId(sampleNext), "MPLYt_abc123XYZ");

  // Unselectable lyrics tab returns null
  const disabledNext = {
    contents: {
      singleColumnMusicWatchNextResultsRenderer: {
        tabbedRenderer: {
          watchNextTabbedResultsRenderer: {
            tabs: [
              {
                tabRenderer: {
                  title: "Lyrics",
                  unselectable: true,
                  endpoint: { browseEndpoint: { browseId: "MPLYt_abc123XYZ" } },
                },
              },
            ],
          },
        },
      },
    },
  };
  assert.equal(extractYtmLyricsBrowseId(disabledNext), null);

  // Plain musicDescriptionShelfRenderer
  const sampleBrowsePlain = {
    contents: {
      sectionListRenderer: {
        contents: [
          {
            musicDescriptionShelfRenderer: {
              description: { runs: [{ text: "Line one\r\nLine two\r\n" }] },
              footer: { runs: [{ text: "Source: Musixmatch" }] },
            },
          },
        ],
      },
    },
  };
  const plainParsed = extractYtmLyricsFromBrowse(sampleBrowsePlain);
  assert.equal(plainParsed.found, true);
  assert.equal(plainParsed.synced, false);
  assert.equal(plainParsed.plain, "Line one\nLine two");
  assert.equal(plainParsed.source, "YouTube Music");
  assert.equal(plainParsed.credit, "Source: Musixmatch");

  // Timed lyrics renderer if YTM returns timestamps
  const sampleBrowseTimed = {
    contents: {
      sectionListRenderer: {
        contents: [
          {
            timedLyricsRenderer: {
              timedLyricsContent: [
                { lyricLine: "Second", cueRange: { startTimeMilliseconds: "5500" } },
                { lyricLine: "First", cueRange: { startTimeMilliseconds: "1200" } },
              ],
              footer: { runs: [{ text: "Source: LyricFind" }] },
            },
          },
        ],
      },
    },
  };
  const timedParsed = extractYtmLyricsFromBrowse(sampleBrowseTimed);
  assert.equal(timedParsed.found, true);
  assert.equal(timedParsed.synced, true);
  assert.deepEqual(timedParsed.lines, [
    { timeSec: 1.2, text: "First" },
    { timeSec: 5.5, text: "Second" },
  ]);

  // End-to-end client: LRCLIB 404 -> falls back cleanly to YTM built-in lyrics and caches it
  const calls = [];
  const client = createLyricsClient({
    appVersion: "1.4.1",
    fetchFn: async (url) => {
      calls.push(url);
      if (url.includes("lrclib.net")) {
        return { ok: false, status: 404, json: async () => ({}) };
      }
      if (url.includes("/youtubei/v1/next")) {
        return { ok: true, status: 200, json: async () => sampleNext };
      }
      if (url.includes("/youtubei/v1/browse")) {
        return { ok: true, status: 200, json: async () => sampleBrowsePlain };
      }
      return { ok: false, status: 500, json: async () => ({}) };
    },
  });

  const hit = await client.getLyrics({
    videoId: "dQw4w9WgXcQ",
    title: "Niche Vocaloid Track",
    artist: "Producer",
    duration: 210,
  });
  assert.equal(hit.found, true);
  assert.equal(hit.source, "YouTube Music");
  assert.equal(hit.plain, "Line one\nLine two");
  assert.equal(calls.length, 4); // lrclib /get + /search + ytm /next + /browse

  // Second call hits cache with zero extra fetches
  const cached = await client.getLyrics({
    videoId: "dQw4w9WgXcQ",
    title: "Niche Vocaloid Track",
    artist: "Producer",
    duration: 210,
  });
  assert.equal(cached.plain, "Line one\nLine two");
  assert.equal(calls.length, 4);
});

test("Picture-in-Picture wiring exists in constants, shell UI, preload, and window-manager with userGesture=true", () => {
  assert.equal(IPC.PIP_TOGGLE, "ytm:pip-toggle");
  assert.equal(IPC.PIP_STATE, "ytm:pip-state");

  const shellHtml = fs.readFileSync(
    path.join(__dirname, "..", "src", "renderer", "shell", "index.html"),
    "utf8"
  );
  assert.ok(shellHtml.includes('id="btn-pip"'), "Missing #btn-pip button in shell/index.html");
  assert.doesNotMatch(shellHtml, /\sstyle\s*=/i, "shell/index.html must not contain inline style attributes");

  const wmSrc = fs.readFileSync(
    path.join(__dirname, "..", "src", "main", "window-manager.js"),
    "utf8"
  );
  assert.match(wmSrc, /executeJavaScript\(script,\s*true\)/, "PiP must pass userGesture=true to executeJavaScript");
  assert.match(wmSrc, /requestPictureInPicture\(\)/);
  assert.match(wmSrc, /exitPictureInPicture\(\)/);
});

test("v1.4.1 bug-sweep regressions: Slave quick tunnel never hangs in warming, transient lyrics errors are not cached, malformed deep link & updater double-click are safe", async () => {
  // 1. Malformed percent-encoding in ytmd://search/%ZZ returns null without throwing URIError
  assert.equal(parseDeepLinkUrl("ytmd://search/%ZZ"), null);

  // 2. extractYtmLyricsFromBrowse skips null/empty startTimeMilliseconds instead of coercing to 0
  const malformedTimed = extractYtmLyricsFromBrowse({
    contents: {
      sectionListRenderer: {
        contents: [
          {
            timedLyricsRenderer: {
              timedLyricsContent: [
                { lyricLine: "Missing ts", cueRange: { startTimeMilliseconds: null } },
                { lyricLine: "Empty ts", cueRange: { startTimeMilliseconds: "" } },
                { lyricLine: "Valid ts", cueRange: { startTimeMilliseconds: "4200" } },
              ],
            },
          },
        ],
      },
    },
  });
  assert.deepEqual(malformedTimed.lines, [{ timeSec: 4.2, text: "Valid ts" }]);

  // 3. Transient 503 lyrics error is NOT permanently cached; retry succeeds
  let attempt = 0;
  const lyricsClient = createLyricsClient({
    appVersion: "1.4.1",
    fetchFn: async (url) => {
      if (url.includes("lrclib.net")) {
        if (attempt === 0) return { ok: false, status: 503, json: async () => ({}) };
        return {
          ok: true,
          status: 200,
          json: async () => ({ plainLyrics: "Recovered lyrics" }),
        };
      }
      return { ok: false, status: 404, json: async () => ({}) };
    },
  });
  const first = await lyricsClient.getLyrics({ title: "Transient Track", artist: "A", duration: 120 });
  assert.equal(first.found, false);
  attempt = 1;
  const second = await lyricsClient.getLyrics({ title: "Transient Track", artist: "A", duration: 120 });
  assert.equal(second.found, true);
  assert.equal(second.plain, "Recovered lyrics");

  // 4. Slave receiving Master's *.trycloudflare.com Quick Tunnel reveals immediately without hanging in warming
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "ytm-slave-quick-"));
  const src = path.join(root, "src");
  const stage = path.join(root, "stage");
  fs.mkdirSync(src, { recursive: true });
  fs.writeFileSync(path.join(src, "ytm_bridge.exe"), "placeholder");
  fs.writeFileSync(path.join(src, "config.json"), '{"client_id":"123"}');
  const mockScript = path.join(root, "mock-slave-quick.js");
  fs.writeFileSync(
    mockScript,
    `
    const body = Buffer.from(JSON.stringify({
      type: "READY",
      version: "1.5.1",
      master: false,
      discordConnected: true,
      tunnelStatus: "ready",
      tunnelUrl: "https://quick-room-test.trycloudflare.com",
    }), "utf8");
    const hdr = Buffer.alloc(4);
    hdr.writeUInt32LE(body.length, 0);
    process.stdout.write(Buffer.concat([hdr, body]));
    process.stdin.on("data", () => {});
    process.stdin.on("end", () => process.exit(0));
    `,
    "utf8"
  );
  const mgr = createBridgeManager({
    sourceDir: src,
    stageDir: stage,
    watchdogIntervalMs: 0,
    dnsCheckFn: async () => false, // would stall warming if Slave tried to warm it
    spawnFn: (_exe, _args, opts) => spawn(process.execPath, [mockScript], opts),
  });
  try {
    mgr.syncSettings({ rpcEnabled: true, listenAlong: false });
    mgr.start();
    await waitFor(() => mgr.getStatus().connected);
    assert.equal(mgr.getStatus().master, false);
    assert.equal(mgr.getStatus().tunnelStatus, "ready");
    assert.equal(mgr.getStatus().tunnelUrl, "https://quick-room-test.trycloudflare.com");
  } finally {
    await mgr.stop();
    fs.rmSync(root, { recursive: true, force: true });
  }

  // 5. Updater installAndQuit ignores duplicate clicks
  const updDir = fs.mkdtempSync(path.join(os.tmpdir(), "ytm-upd-dedupe-"));
  const fakePayload = Buffer.from("installer-bytes");
  const sha = require("node:crypto").createHash("sha256").update(fakePayload).digest("hex");
  let exitHooks = 0;
  let quitCalls = 0;
  const checker = createUpdateChecker({
    currentVersion: "1.4.0",
    downloadDir: updDir,
    spawnFn: () => ({ unref() {} }),
    scheduleOnExit: () => { exitHooks += 1; },
    quitApp: () => { quitCalls += 1; },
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
                browser_download_url: "https://github.com/Rikaremu/ytm-desktop/releases/download/v1.4.1/YTM.Desktop.by.Rika.Setup.1.4.1.exe",
                digest: `sha256:${sha}`,
                size: fakePayload.length,
              },
            ],
          }),
        };
      }
      return {
        ok: true,
        status: 200,
        headers: { get: () => String(fakePayload.length) },
        body: new ReadableStream({
          start(controller) {
            controller.enqueue(fakePayload);
            controller.close();
          },
        }),
      };
    },
  });
  try {
    await checker.checkNow();
    await checker.waitForDownload();
    assert.equal(checker.installAndQuit(), true);
    assert.equal(checker.installAndQuit(), true);
    assert.equal(exitHooks, 1);
    assert.equal(quitCalls, 1);
  } finally {
    checker.stop();
    fs.rmSync(updDir, { recursive: true, force: true });
  }

  // 6. Static checks: hidden Lyrics drawer stays on-demand, Mini-Player no-drag works, Skip Dead Silence guards EME
  const lyricsJs = fs.readFileSync(path.join(__dirname, "..", "src", "renderer", "lyrics", "lyrics.js"), "utf8");
  assert.match(lyricsJs, /if\s*\(drawerVisible\)\s*\{\s*loadLyricsForTrack\(state\);/);
  const shellCss = fs.readFileSync(path.join(__dirname, "..", "src", "renderer", "shell", "shell.css"), "utf8");
  assert.match(shellCss, /\.mini-lyric\.clickable\s*\{[^}]*-webkit-app-region:\s*no-drag;/s);
  assert.match(shellCss, /\.mini-art-wrap\s*\{[^}]*-webkit-app-region:\s*no-drag;/s);
  const mwSrc = fs.readFileSync(path.join(__dirname, "..", "src", "preload", "ytm-main-world.js"), "utf8");
  assert.match(mwSrc, /emeFlagged\s*\|\|\s*sawEncrypted\s*\|\|\s*attachedVideo\.mediaKeys/);
});
