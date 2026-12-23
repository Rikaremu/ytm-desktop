"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawn } = require("node:child_process");

const {
  MAX_FRAME_BYTES,
  isValidTunnelUrl,
  encodeNativeMessage,
  createFrameDecoder,
  stageBridgeFiles,
  createBridgeManager,
} = require("../src/main/bridge-manager");
const { hasCloudflared, ensureCloudflared } = require("../src/main/cloudflared");

async function waitFor(predicate, timeoutMs = 2000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (predicate()) return;
    await new Promise((r) => setTimeout(r, 20));
  }
}

test("encodeNativeMessage + createFrameDecoder round-trips UTF-8 and emoji JSON", () => {
  const received = [];
  const decoder = createFrameDecoder((msg) => received.push(msg));
  const payload = { type: "UPDATE", data: { title: "Nightcall 🎵", artist: "Kavinsky — 日本語" } };
  decoder.push(encodeNativeMessage(payload));
  assert.deepEqual(received, [payload]);
});

test("createFrameDecoder reassembles byte-by-byte chunks and splits concatenated frames", () => {
  const received = [];
  const decoder = createFrameDecoder((msg) => received.push(msg));
  const m1 = { type: "READY", version: "1.3.1", master: true };
  const m2 = { type: "PONG", tunnelUrl: "https://cool-cat.trycloudflare.com" };
  const combined = Buffer.concat([encodeNativeMessage(m1), encodeNativeMessage(m2)]);

  for (let i = 0; i < combined.length; i++) {
    decoder.push(combined.subarray(i, i + 1));
  }
  assert.deepEqual(received, [m1, m2]);
});

test("createFrameDecoder rejects frames declaring length > MAX_FRAME_BYTES without crashing", () => {
  const errors = [];
  const received = [];
  const decoder = createFrameDecoder(
    (msg) => received.push(msg),
    (err) => errors.push(err)
  );
  const badHeader = Buffer.alloc(4);
  badHeader.writeUInt32LE(MAX_FRAME_BYTES + 1, 0);
  decoder.push(badHeader);
  assert.equal(received.length, 0);
  assert.equal(errors.length, 1);
  assert.match(errors[0].message, /exceeds/i);
});

test("createFrameDecoder reports an empty-frame error distinct from oversized frames for length 0", () => {
  const errors = [];
  const decoder = createFrameDecoder(() => {}, (err) => errors.push(err));
  const zeroHeader = Buffer.alloc(4);
  zeroHeader.writeUInt32LE(0, 0);
  decoder.push(zeroHeader);
  assert.equal(errors.length, 1);
  assert.match(errors[0].message, /empty|0-byte/i);
  assert.doesNotMatch(errors[0].message, /exceeds/i);
});

test("stageBridgeFiles copies bridge files, preserves cloudflared.exe, and skips identical copies", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "ytm-stage-"));
  const src = path.join(root, "src");
  const dst = path.join(root, "dst");
  fs.mkdirSync(src, { recursive: true });
  fs.mkdirSync(dst, { recursive: true });
  fs.writeFileSync(path.join(src, "ytm_bridge.exe"), "BIN_V1");
  fs.writeFileSync(path.join(src, "config.json"), '{"client_id":"123","sync_port":28452}');
  fs.writeFileSync(path.join(dst, "cloudflared.exe"), "KEEP_ME");

  try {
    const first = stageBridgeFiles(src, dst);
    assert.equal(fs.readFileSync(first.exePath, "utf8"), "BIN_V1");
    assert.equal(fs.readFileSync(path.join(dst, "cloudflared.exe"), "utf8"), "KEEP_ME");

    // Second stage with unchanged source leaves mtime intact
    const mtime1 = fs.statSync(first.exePath).mtimeMs;
    stageBridgeFiles(src, dst);
    assert.equal(fs.statSync(first.exePath).mtimeMs, mtime1);

    // Updating source triggers overwrite while still keeping cloudflared.exe
    fs.writeFileSync(path.join(src, "ytm_bridge.exe"), "BIN_V2_LONGER");
    stageBridgeFiles(src, dst);
    assert.equal(fs.readFileSync(first.exePath, "utf8"), "BIN_V2_LONGER");
    assert.equal(fs.readFileSync(path.join(dst, "cloudflared.exe"), "utf8"), "KEEP_ME");
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("createBridgeManager completes READY handshake, sends UPDATE, and shuts down cleanly on stop()", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "ytm-bridge-mock-"));
  const src = path.join(root, "src");
  const stage = path.join(root, "stage");
  fs.mkdirSync(src, { recursive: true });

  // Mock native-messaging bridge script
  const mockScript = path.join(root, "mock-bridge.js");
  fs.writeFileSync(
    mockScript,
    `
    function writeMsg(obj) {
      const body = Buffer.from(JSON.stringify(obj), "utf8");
      const hdr = Buffer.alloc(4);
      hdr.writeUInt32LE(body.length, 0);
      process.stdout.write(Buffer.concat([hdr, body]));
    }
    writeMsg({ type: "READY", version: "1.3.1", tunnelUrl: null, master: true });
    let buf = Buffer.alloc(0);
    process.stdin.on("data", (chunk) => {
      buf = Buffer.concat([buf, chunk]);
      while (buf.length >= 4) {
        const len = buf.readUInt32LE(0);
        if (buf.length < 4 + len) break;
        const msg = JSON.parse(buf.subarray(4, 4 + len).toString("utf8"));
        buf = buf.subarray(4 + len);
        if (msg.type === "PING") writeMsg({ type: "PONG", tunnelUrl: "https://demo-room.trycloudflare.com" });
        else writeMsg({ type: "OK" });
      }
    });
    process.stdin.on("end", () => process.exit(0));
    `,
    "utf8"
  );
  fs.writeFileSync(path.join(src, "ytm_bridge.exe"), "placeholder");
  fs.writeFileSync(path.join(src, "config.json"), '{"client_id":"123","sync_port":28452}');

  const statuses = [];
  const mgr = createBridgeManager({
    sourceDir: src,
    stageDir: stage,
    spawnFn: (_exe, _args, opts) => spawn(process.execPath, [mockScript], opts),
    onStatus: (s) => statuses.push(s),
  });

  try {
    mgr.start();
    await waitFor(() => mgr.getStatus().connected);
    assert.equal(mgr.getStatus().connected, true);
    mgr.sendUpdate({ type: "STATE", title: "Test Song", paused: false });
    mgr.send({ type: "PING" });
    await waitFor(() => mgr.getStatus().tunnelUrl === "https://demo-room.trycloudflare.com");
    assert.equal(mgr.getStatus().tunnelUrl, "https://demo-room.trycloudflare.com");

    await mgr.stop();
    assert.equal(mgr.getStatus().connected, false);
  } finally {
    await mgr.stop();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("ensureCloudflared downloads atomically with progress and cleans .tmp on error", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ytm-cf-"));
  const fakePayload = Buffer.alloc(1_100_000, 0x41);
  const progressEvents = [];

  try {
    assert.equal(hasCloudflared(dir), false);

    // First verify error path cleans .tmp
    await assert.rejects(
      ensureCloudflared(dir, {
        fetchFn: async () => ({ ok: false, status: 503, headers: new Headers(), body: null }),
      }),
      /503/
    );
    assert.equal(fs.existsSync(path.join(dir, "cloudflared.exe.tmp")), false);

    // Then verify success path writes atomically and emits progress
    const dest = await ensureCloudflared(dir, {
      onProgress: (p) => progressEvents.push(p),
      fetchFn: async () => {
        const stream = new ReadableStream({
          start(controller) {
            controller.enqueue(fakePayload.subarray(0, 500_000));
            controller.enqueue(fakePayload.subarray(500_000));
            controller.close();
          },
        });
        return {
          ok: true,
          status: 200,
          headers: new Headers({ "content-length": String(fakePayload.length) }),
          body: stream,
        };
      },
    });
    assert.equal(hasCloudflared(dir), true);
    assert.equal(fs.statSync(dest).size, fakePayload.length);
    assert.equal(fs.existsSync(path.join(dir, "cloudflared.exe.tmp")), false);
    assert.ok(progressEvents.length >= 2);
    assert.equal(progressEvents[progressEvents.length - 1].percent, 100);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("bridge tunnel poll ignores stale tunnel_url.txt in Master mode and waits for live PONG URL", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "ytm-bridge-stale-"));
  const src = path.join(root, "src");
  const stage = path.join(root, "stage");
  fs.mkdirSync(src, { recursive: true });
  fs.mkdirSync(stage, { recursive: true });

  // Pre-seed a stale dead tunnel URL on disk
  fs.writeFileSync(path.join(stage, "tunnel_url.txt"), "https://dead-old-room.trycloudflare.com", "utf8");
  fs.writeFileSync(path.join(src, "ytm_bridge.exe"), "placeholder");
  fs.writeFileSync(path.join(src, "config.json"), '{"client_id":"123","sync_port":28452}');

  const receivedTypes = [];
  const mockScript = path.join(root, "mock-stale.js");
  fs.writeFileSync(
    mockScript,
    `
    let pings = 0;
    function writeMsg(obj) {
      const body = Buffer.from(JSON.stringify(obj), "utf8");
      const hdr = Buffer.alloc(4);
      hdr.writeUInt32LE(body.length, 0);
      process.stdout.write(Buffer.concat([hdr, body]));
    }
    writeMsg({ type: "READY", version: "1.3.1", tunnelUrl: null, master: true });
    let buf = Buffer.alloc(0);
    process.stdin.on("data", (chunk) => {
      buf = Buffer.concat([buf, chunk]);
      while (buf.length >= 4) {
        const len = buf.readUInt32LE(0);
        if (buf.length < 4 + len) break;
        const msg = JSON.parse(buf.subarray(4, 4 + len).toString("utf8"));
        buf = buf.subarray(4 + len);
        if (msg.type === "PING") {
          pings++;
          writeMsg({ type: "PONG", tunnelUrl: pings >= 2 ? "https://fresh-live-room.trycloudflare.com" : null });
        } else {
          writeMsg({ type: "OK" });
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
    pollIntervalMs: 60,
    spawnFn: (_exe, _args, opts) => {
      const p = spawn(process.execPath, [mockScript], opts);
      const origWrite = p.stdin.write.bind(p.stdin);
      p.stdin.write = (buf, ...rest) => {
        try {
          const parsed = JSON.parse(buf.subarray(4).toString("utf8"));
          receivedTypes.push(parsed.type);
        } catch (_) {}
        return origWrite(buf, ...rest);
      };
      return p;
    },
  });

  try {
    mgr.syncSettings({ rpcEnabled: true, listenAlong: true, roomPasswordEnabled: false, roomPassword: "" });
    mgr.start();
    await waitFor(() => mgr.getStatus().tunnelUrl === "https://fresh-live-room.trycloudflare.com");
    // Must pick up the fresh PONG URL, NOT the stale tunnel_url.txt
    assert.equal(mgr.getStatus().tunnelUrl, "https://fresh-live-room.trycloudflare.com");

    receivedTypes.length = 0;
    await mgr.stop();
    // stop() should send CLEAR and close stdin without redundant TUNNEL_OFF
    assert.deepEqual(receivedTypes, ["CLEAR"]);
  } finally {
    await mgr.stop();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("ensureCloudflared passes an AbortSignal timeout to fetchFn", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ytm-cf-sig-"));
  let seenSignal = null;
  try {
    await assert.rejects(
      ensureCloudflared(dir, {
        fetchFn: async (_url, opts) => {
          seenSignal = opts && opts.signal;
          return { ok: false, status: 500, headers: new Headers(), body: null };
        },
      }),
      /500/
    );
    assert.ok(seenSignal instanceof AbortSignal, "Expected AbortSignal timeout on fetchFn");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("disabling rpcEnabled while listenAlong is true sends TUNNEL_OFF and CLEAR without re-enabling TUNNEL_ON", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "ytm-bridge-rpcoff-"));
  const src = path.join(root, "src");
  const stage = path.join(root, "stage");
  fs.mkdirSync(src, { recursive: true });
  fs.writeFileSync(path.join(src, "ytm_bridge.exe"), "placeholder");
  fs.writeFileSync(path.join(src, "config.json"), '{"client_id":"123","sync_port":28453}');

  const mockScript = path.join(root, "mock-rpcoff.js");
  fs.writeFileSync(
    mockScript,
    `
    function writeMsg(obj) {
      const body = Buffer.from(JSON.stringify(obj), "utf8");
      const hdr = Buffer.alloc(4);
      hdr.writeUInt32LE(body.length, 0);
      process.stdout.write(Buffer.concat([hdr, body]));
    }
    writeMsg({ type: "READY", version: "1.3.1", tunnelUrl: null, master: true });
    let buf = Buffer.alloc(0);
    process.stdin.on("data", (chunk) => {
      buf = Buffer.concat([buf, chunk]);
      while (buf.length >= 4) {
        const len = buf.readUInt32LE(0);
        if (buf.length < 4 + len) break;
        buf = buf.subarray(4 + len);
        writeMsg({ type: "OK" });
      }
    });
    process.stdin.on("end", () => process.exit(0));
    `,
    "utf8"
  );

  const sentTypes = [];
  const mgr = createBridgeManager({
    sourceDir: src,
    stageDir: stage,
    pollIntervalMs: 5000,
    spawnFn: (_exe, _args, opts) => {
      const p = spawn(process.execPath, [mockScript], opts);
      const origWrite = p.stdin.write.bind(p.stdin);
      p.stdin.write = (buf, ...rest) => {
        try {
          const parsed = JSON.parse(buf.subarray(4).toString("utf8"));
          sentTypes.push(parsed.type);
        } catch (_) {}
        return origWrite(buf, ...rest);
      };
      return p;
    },
  });

  try {
    mgr.syncSettings({ rpcEnabled: true, listenAlong: true, roomPasswordEnabled: false, roomPassword: "" });
    mgr.start();
    await waitFor(() => sentTypes.includes("TUNNEL_ON"));
    assert.ok(sentTypes.includes("TUNNEL_ON"));

    sentTypes.length = 0;
    mgr.syncSettings({ rpcEnabled: false, listenAlong: true, roomPasswordEnabled: false, roomPassword: "" });
    assert.ok(!sentTypes.includes("TUNNEL_ON"), `Unexpected TUNNEL_ON when rpcEnabled=false: ${sentTypes.join(",")}`);
    assert.ok(sentTypes.includes("TUNNEL_OFF"), `Expected TUNNEL_OFF when rpcEnabled=false: ${sentTypes.join(",")}`);
    assert.equal(sentTypes[sentTypes.length - 1], "CLEAR", `Expected CLEAR last, got: ${sentTypes.join(",")}`);

    // Re-enabling rpcEnabled with listenAlong still true should restore TUNNEL_ON
    sentTypes.length = 0;
    mgr.syncSettings({ rpcEnabled: true, listenAlong: true, roomPasswordEnabled: false, roomPassword: "" });
    assert.ok(sentTypes.includes("TUNNEL_ON"), `Expected TUNNEL_ON restored: ${sentTypes.join(",")}`);
  } finally {
    await mgr.stop();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("bridge retries TUNNEL_ON automatically after an offline boot failure and on retryTunnelIfNeeded()", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "ytm-bridge-retry-"));
  const src = path.join(root, "src");
  const stage = path.join(root, "stage");
  fs.mkdirSync(src, { recursive: true });
  fs.writeFileSync(path.join(src, "ytm_bridge.exe"), "placeholder");
  fs.writeFileSync(path.join(src, "config.json"), '{"client_id":"123","sync_port":28453}');

  // Mock bridge: first TUNNEL_ON fails (like cloudflared exiting offline), second TUNNEL_ON succeeds
  const mockScript = path.join(root, "mock-retry.js");
  fs.writeFileSync(
    mockScript,
    `
    let tunnelOnCount = 0;
    function writeMsg(obj) {
      const body = Buffer.from(JSON.stringify(obj), "utf8");
      const hdr = Buffer.alloc(4);
      hdr.writeUInt32LE(body.length, 0);
      process.stdout.write(Buffer.concat([hdr, body]));
    }
    writeMsg({ type: "READY", version: "1.3.2", tunnelUrl: null, master: true });
    let buf = Buffer.alloc(0);
    process.stdin.on("data", (chunk) => {
      buf = Buffer.concat([buf, chunk]);
      while (buf.length >= 4) {
        const len = buf.readUInt32LE(0);
        if (buf.length < 4 + len) break;
        const msg = JSON.parse(buf.subarray(4, 4 + len).toString("utf8"));
        buf = buf.subarray(4 + len);
        if (msg.type === "TUNNEL_ON" || msg.type === "TUNNEL_RETRY") {
          tunnelOnCount += 1;
          writeMsg({ type: "OK" });
        } else if (msg.type === "PING") {
          writeMsg({
            type: "PONG",
            tunnelUrl: tunnelOnCount >= 2 ? "https://recovered-room.trycloudflare.com" : null,
          });
        } else {
          writeMsg({ type: "OK" });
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
    pollIntervalMs: 25,
    maxPollTicks: 4,
    tunnelRetryAfterTicks: 99,
    spawnFn: (_exe, _args, opts) => spawn(process.execPath, [mockScript], opts),
  });

  try {
    mgr.syncSettings({ rpcEnabled: true, listenAlong: true, roomPasswordEnabled: false, roomPassword: "" });
    mgr.start();
    // Wait for initial offline attempt to time out
    await waitFor(() => /timed out/i.test(mgr.getStatus().error || ""));
    assert.equal(mgr.getStatus().tunnelUrl, null);
    assert.match(mgr.getStatus().error || "", /timed out/i);

    // Simulate network coming back online
    mgr.retryTunnelIfNeeded();
    await waitFor(() => mgr.getStatus().tunnelUrl === "https://recovered-room.trycloudflare.com");
    assert.equal(mgr.getStatus().tunnelUrl, "https://recovered-room.trycloudflare.com");
    assert.equal(mgr.getStatus().error, null);
  } finally {
    await mgr.stop();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("stageBridgeFiles syncs onedir _internal tree, prunes stale files, and supports v1.4.0 custom tunnel + RPC settings", async () => {
  assert.equal(isValidTunnelUrl("https://cool-cat.trycloudflare.com"), true);
  assert.equal(isValidTunnelUrl("https://music.example.com"), true);
  assert.equal(isValidTunnelUrl("http://music.example.com"), false);
  assert.equal(isValidTunnelUrl("https://localhost"), false);
  assert.equal(isValidTunnelUrl("https://music.example.com/path"), false);

  const root = fs.mkdtempSync(path.join(os.tmpdir(), "ytm-onedir-"));
  const src = path.join(root, "src");
  const dst = path.join(root, "dst");
  fs.mkdirSync(path.join(src, "_internal", "sub"), { recursive: true });
  fs.mkdirSync(path.join(dst, "_internal"), { recursive: true });
  fs.writeFileSync(path.join(src, "ytm_bridge.exe"), "EXE_140");
  fs.writeFileSync(path.join(src, "config.json"), '{"sync_port":28453}');
  fs.writeFileSync(path.join(src, "_internal", "python314.dll"), "DLL_V1");
  fs.writeFileSync(path.join(src, "_internal", "sub", "mod.pyd"), "MOD_V1");
  fs.writeFileSync(path.join(dst, "_internal", "stale.dll"), "OLD");
  fs.writeFileSync(path.join(dst, "cloudflared.exe"), "KEEP_CF");

  try {
    stageBridgeFiles(src, dst);
    assert.equal(fs.readFileSync(path.join(dst, "_internal", "python314.dll"), "utf8"), "DLL_V1");
    assert.equal(fs.readFileSync(path.join(dst, "_internal", "sub", "mod.pyd"), "utf8"), "MOD_V1");
    assert.equal(fs.existsSync(path.join(dst, "_internal", "stale.dll")), false);
    assert.equal(fs.readFileSync(path.join(dst, "cloudflared.exe"), "utf8"), "KEEP_CF");
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
