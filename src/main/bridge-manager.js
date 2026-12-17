"use strict";

const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { spawn } = require("node:child_process");

const MAX_FRAME_BYTES = 1_048_576; // 1 MB native messaging frame cap
const CUSTOM_HOST_RE =
  /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/;

function isValidTunnelUrl(raw) {
  if (typeof raw !== "string") return false;
  const trimmed = raw.trim().replace(/\/+$/, "");
  if (!trimmed || trimmed.length > 128) return false;
  try {
    const u = new URL(trimmed);
    const host = (u.hostname || "").toLowerCase();
    if (u.protocol !== "https:" || !host || u.username || u.password) return false;
    if ((u.pathname && u.pathname !== "/") || u.search || u.hash || u.port) return false;
    if (!CUSTOM_HOST_RE.test(host)) return false;
    if (host === "localhost" || host.endsWith(".local") || host.endsWith(".internal")) return false;
    return true;
  } catch (_) {
    return false;
  }
}

function encodeNativeMessage(obj) {
  const body = Buffer.from(JSON.stringify(obj), "utf8");
  if (body.length > MAX_FRAME_BYTES) {
    throw new Error(`Native message exceeds ${MAX_FRAME_BYTES} byte limit (${body.length})`);
  }
  const header = Buffer.alloc(4);
  header.writeUInt32LE(body.length, 0);
  return Buffer.concat([header, body]);
}

function createFrameDecoder(onMessage, onError) {
  let buffer = Buffer.alloc(0);

  function push(chunk) {
    if (!Buffer.isBuffer(chunk) || chunk.length === 0) return;
    buffer = buffer.length === 0 ? chunk : Buffer.concat([buffer, chunk]);

    while (buffer.length >= 4) {
      const len = buffer.readUInt32LE(0);
      if (len === 0) {
        buffer = Buffer.alloc(0);
        if (typeof onError === "function") {
          onError(new Error("Bridge sent empty 0-byte frame"));
        }
        return;
      }
      if (len > MAX_FRAME_BYTES) {
        buffer = Buffer.alloc(0);
        if (typeof onError === "function") {
          onError(new Error(`Bridge frame length ${len} exceeds ${MAX_FRAME_BYTES} byte limit`));
        }
        return;
      }
      if (buffer.length < 4 + len) return;

      const body = buffer.subarray(4, 4 + len).toString("utf8");
      buffer = buffer.subarray(4 + len);
      try {
        const parsed = JSON.parse(body);
        if (typeof onMessage === "function") onMessage(parsed);
      } catch (err) {
        if (typeof onError === "function") onError(err);
      }
    }
  }

  return { push };
}

function sha256File(filePath) {
  const hash = crypto.createHash("sha256");
  hash.update(fs.readFileSync(filePath));
  return hash.digest("hex");
}

function copyIfChanged(src, dst) {
  if (!fs.existsSync(src)) {
    throw new Error(`Missing bridge resource: ${src}`);
  }
  if (fs.existsSync(dst)) {
    const srcStat = fs.statSync(src);
    const dstStat = fs.statSync(dst);
    if (srcStat.size === dstStat.size && sha256File(src) === sha256File(dst)) {
      return false;
    }
  }
  const tmp = dst + ".tmp";
  fs.copyFileSync(src, tmp);
  fs.renameSync(tmp, dst);
  return true;
}

function syncDirectoryTree(srcDir, dstDir) {
  fs.mkdirSync(dstDir, { recursive: true });
  const srcEntries = fs.readdirSync(srcDir, { withFileTypes: true });
  const expectedNames = new Set(srcEntries.map((e) => e.name));

  for (const entry of srcEntries) {
    const srcPath = path.join(srcDir, entry.name);
    const dstPath = path.join(dstDir, entry.name);
    if (entry.isDirectory()) {
      syncDirectoryTree(srcPath, dstPath);
    } else if (entry.isFile()) {
      copyIfChanged(srcPath, dstPath);
    }
  }

  // Prune stale files/dirs inside _internal after a bridge runtime upgrade
  for (const existing of fs.readdirSync(dstDir, { withFileTypes: true })) {
    if (!expectedNames.has(existing.name)) {
      try {
        fs.rmSync(path.join(dstDir, existing.name), { recursive: true, force: true });
      } catch (_) {}
    }
  }
}

function stageBridgeFiles(sourceDir, targetDir) {
  fs.mkdirSync(targetDir, { recursive: true });
  const exePath = path.join(targetDir, "ytm_bridge.exe");
  const configPath = path.join(targetDir, "config.json");
  copyIfChanged(path.join(sourceDir, "ytm_bridge.exe"), exePath);
  copyIfChanged(path.join(sourceDir, "config.json"), configPath);
  const srcInternal = path.join(sourceDir, "_internal");
  if (fs.existsSync(srcInternal) && fs.statSync(srcInternal).isDirectory()) {
    syncDirectoryTree(srcInternal, path.join(targetDir, "_internal"));
  }
  return { exePath, configPath };
}

function readTunnelUrlFile(stageDir) {
  try {
    const raw = fs.readFileSync(path.join(stageDir, "tunnel_url.txt"), "utf8").trim();
    return isValidTunnelUrl(raw) ? raw.replace(/\/+$/, "") : null;
  } catch (_) {
    return null;
  }
}

function createBridgeManager({
  sourceDir,
  stageDir,
  spawnFn = spawn,
  onStatus,
  pollIntervalMs = 1000,
  maxPollTicks = 45,
  tunnelRetryAfterTicks = 15,
}) {
  let child = null;
  let stopping = false;
  let reconnectTimer = null;
  let tunnelPollTimer = null;
  let reconnectDelayMs = 2000;
  let lastSettings = null;
  let lastState = null;

  const status = {
    connected: false,
    master: false,
    version: null,
    tunnelUrl: null,
    error: null,
  };

  function emitStatus() {
    if (typeof onStatus === "function") {
      onStatus({ ...status });
    }
  }

  function stopTunnelPoll() {
    if (tunnelPollTimer) {
      clearInterval(tunnelPollTimer);
      tunnelPollTimer = null;
    }
  }

  function startTunnelPoll() {
    stopTunnelPoll();
    let ticks = 0;
    let retriedOnce = false;
    tunnelPollTimer = setInterval(() => {
      ticks += 1;
      if (!child || !lastSettings || !lastSettings.rpcEnabled || !lastSettings.listenAlong) {
        stopTunnelPoll();
        return;
      }
      if (status.tunnelUrl) {
        stopTunnelPoll();
        return;
      }
      // If cloudflared exited early (e.g. DNS/WAN still negotiating on Windows boot), re-trigger TUNNEL_ON once
      if (!retriedOnce && tunnelRetryAfterTicks > 0 && ticks === tunnelRetryAfterTicks) {
        retriedOnce = true;
        send({ type: "TUNNEL_ON" });
      }
      send({ type: "PING" });
      if (ticks >= maxPollTicks) {
        stopTunnelPoll();
        if (!status.tunnelUrl) {
          status.error = "Listen Along tunnel timed out — will retry automatically on reconnect";
          emitStatus();
        }
      }
    }, pollIntervalMs);
  }

  function retryTunnelIfNeeded() {
    if (!status.connected || !lastSettings || !lastSettings.rpcEnabled || !lastSettings.listenAlong) {
      return false;
    }
    if (status.tunnelUrl) return false;
    status.error = null;
    emitStatus();
    send({ type: "TUNNEL_ON" });
    startTunnelPoll();
    return true;
  }

  function send(msg) {
    if (!child || !child.stdin || child.stdin.destroyed) return false;
    try {
      child.stdin.write(encodeNativeMessage(msg));
      return true;
    } catch (err) {
      status.error = err.message;
      emitStatus();
      return false;
    }
  }

  function applySettingsToBridge(settings) {
    if (!settings) return;
    send({
      type: "SET_RPC_SETTINGS",
      showSessionTimer: settings.showSessionTimer !== false,
      showPaused: Boolean(settings.showPaused),
      showLyricsButton: Boolean(settings.showLyricsButton),
    });
    send({
      type: "SET_PASSWORD",
      enabled: Boolean(settings.roomPasswordEnabled),
      password: typeof settings.roomPassword === "string" ? settings.roomPassword : "",
    });
    send({
      type: "SET_TUNNEL_CONFIG",
      enabled: Boolean(settings.customTunnelEnabled),
      url: typeof settings.customTunnelUrl === "string" ? settings.customTunnelUrl : "",
      token: typeof settings.customTunnelToken === "string" ? settings.customTunnelToken : "",
    });
    if (settings.rpcEnabled && settings.listenAlong) {
      send({ type: "TUNNEL_ON" });
      startTunnelPoll();
    } else {
      stopTunnelPoll();
      status.tunnelUrl = null;
      send({ type: "TUNNEL_OFF" });
      emitStatus();
    }
  }

  function scheduleReconnect() {
    if (stopping || reconnectTimer) return;
    const delay = reconnectDelayMs;
    reconnectDelayMs = Math.min(reconnectDelayMs * 2, 10000);
    reconnectTimer = setTimeout(() => {
      reconnectTimer = null;
      if (!stopping) start();
    }, delay);
  }

  function handleMessage(msg) {
    if (!msg || typeof msg !== "object") return;
    if (msg.type === "READY") {
      status.connected = true;
      status.master = Boolean(msg.master);
      status.version = msg.version || null;
      status.error = null;
      reconnectDelayMs = 2000;
      if (typeof msg.tunnelUrl === "string" && isValidTunnelUrl(msg.tunnelUrl)) {
        status.tunnelUrl = msg.tunnelUrl.trim().replace(/\/+$/, "");
      }
      emitStatus();
      if (lastSettings) applySettingsToBridge(lastSettings);
      if (lastState && (!lastSettings || lastSettings.rpcEnabled)) {
        send({ type: "UPDATE", data: lastState });
      }
    } else if (msg.type === "PONG") {
      status.connected = true;
      if (typeof msg.tunnelUrl === "string" && isValidTunnelUrl(msg.tunnelUrl)) {
        status.tunnelUrl = msg.tunnelUrl.trim().replace(/\/+$/, "");
        status.error = null;
        stopTunnelPoll();
      } else if (msg.tunnelUrl === "forwarded" && lastSettings && lastSettings.listenAlong) {
        const fromFile = readTunnelUrlFile(stageDir);
        if (fromFile) {
          status.tunnelUrl = fromFile;
          status.error = null;
          stopTunnelPoll();
        }
      }
      emitStatus();
    } else if (msg.type === "OK") {
      if (!status.connected) {
        status.connected = true;
        status.error = null;
        emitStatus();
      }
    } else if (msg.type === "ERROR") {
      status.error = msg.message || "Bridge error";
      emitStatus();
    }
  }

  function start() {
    if (child) return;
    stopping = false;
    let staged;
    try {
      staged = stageBridgeFiles(sourceDir, stageDir);
    } catch (err) {
      status.connected = false;
      status.error = err.message;
      emitStatus();
      return;
    }

    const proc = spawnFn(staged.exePath, [], {
      cwd: stageDir,
      windowsHide: true,
      stdio: ["pipe", "pipe", "pipe"],
    });
    child = proc;

    const decoder = createFrameDecoder(handleMessage, (err) => {
      status.error = err.message;
      emitStatus();
    });

    proc.stdout.on("data", (chunk) => decoder.push(chunk));
    proc.stderr.on("data", () => {}); // drain stderr so child never blocks on pipe buffer

    proc.on("error", (err) => {
      status.connected = false;
      status.error = err.message;
      if (child === proc) child = null;
      emitStatus();
      scheduleReconnect();
    });

    proc.on("close", () => {
      stopTunnelPoll();
      status.connected = false;
      if (child === proc) child = null;
      emitStatus();
      scheduleReconnect();
    });
  }

  function syncSettings(settings) {
    lastSettings = settings ? { ...settings } : null;
    if (!status.connected) return;
    applySettingsToBridge(lastSettings);
    if (lastSettings && !lastSettings.rpcEnabled) {
      send({ type: "CLEAR" });
    } else if (lastState) {
      send({ type: "UPDATE", data: lastState });
    }
  }

  function sendUpdate(state) {
    lastState = state;
    if (lastSettings && !lastSettings.rpcEnabled) return false;
    return send({ type: "UPDATE", data: state });
  }

  function sendClear() {
    lastState = null;
    return send({ type: "CLEAR" });
  }

  function stop() {
    stopping = true;
    stopTunnelPoll();
    if (reconnectTimer) {
      clearTimeout(reconnectTimer);
      reconnectTimer = null;
    }

    const proc = child;
    child = null;
    status.connected = false;
    status.tunnelUrl = null;
    emitStatus();

    if (!proc) return Promise.resolve();

    return new Promise((resolve) => {
      let done = false;
      const finish = () => {
        if (done) return;
        done = true;
        clearTimeout(killTimer);
        resolve();
      };

      const killTimer = setTimeout(() => {
        try {
          if (process.platform === "win32" && proc.pid) {
            spawn("taskkill", ["/PID", String(proc.pid), "/T", "/F"], { windowsHide: true });
          } else {
            proc.kill("SIGKILL");
          }
        } catch (_) {}
        finish();
      }, 2500);

      proc.once("close", finish);
      try {
        if (proc.stdin && !proc.stdin.destroyed) {
          proc.stdin.write(encodeNativeMessage({ type: "CLEAR" }));
          proc.stdin.end();
        }
      } catch (_) {
        try {
          proc.kill();
        } catch (_) {}
      }
    });
  }

  return {
    start,
    stop,
    send,
    syncSettings,
    retryTunnelIfNeeded,
    sendUpdate,
    sendClear,
    getStatus: () => ({ ...status }),
    getStageDir: () => stageDir,
  };
}

module.exports = {
  MAX_FRAME_BYTES,
  isValidTunnelUrl,
  encodeNativeMessage,
  createFrameDecoder,
  stageBridgeFiles,
  createBridgeManager,
};
