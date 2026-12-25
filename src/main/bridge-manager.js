"use strict";

const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { spawn, execFile } = require("node:child_process");

const MAX_FRAME_BYTES = 1_048_576; // 1 MB native messaging frame cap
const CUSTOM_HOST_RE =
  /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/;
const TLD_RE = /^(?:[a-z]{2,63}|xn--[a-z0-9-]{2,59})$/;
const EXPECTED_TOP_BINARIES = new Set(["ytm_bridge.exe", "cloudflared.exe"]);

function getWindowsSystemExe(subPath) {
  const sysRoot = process.env.SystemRoot || "C:\\Windows";
  return path.join(sysRoot, subPath);
}

function isQuickTunnelUrl(raw) {
  if (typeof raw !== "string") return false;
  try {
    const u = new URL(raw.trim());
    return u.protocol === "https:" && u.hostname.toLowerCase().endsWith(".trycloudflare.com");
  } catch (_) {
    return false;
  }
}

async function checkCloudflareDoh(host, fetchFn = globalThis.fetch) {
  if (!host || typeof fetchFn !== "function") return true;
  try {
    const res = await fetchFn(
      `https://cloudflare-dns.com/dns-query?name=${encodeURIComponent(host)}&type=A`,
      {
        headers: { Accept: "application/dns-json" },
        signal: AbortSignal.timeout(4000),
      }
    );
    if (!res || !res.ok) return false;
    const json = await res.json();
    return Boolean(
      json &&
        json.Status === 0 &&
        Array.isArray(json.Answer) &&
        json.Answer.length > 0
    );
  } catch (_) {
    return false;
  }
}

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
    const tld = host.slice(host.lastIndexOf(".") + 1);
    if (!TLD_RE.test(tld)) return false; // rejects IPv4 literals like 127.0.0.1 / 169.254.169.254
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
  // Prune any unexpected top-level .dll/.pyd/.exe binaries in stageDir (prevents DLL planting)
  try {
    for (const entry of fs.readdirSync(targetDir, { withFileTypes: true })) {
      if (!entry.isFile()) continue;
      const lower = entry.name.toLowerCase();
      if (
        (lower.endsWith(".dll") || lower.endsWith(".pyd") || lower.endsWith(".exe")) &&
        !EXPECTED_TOP_BINARIES.has(lower)
      ) {
        try {
          fs.rmSync(path.join(targetDir, entry.name), { force: true });
        } catch (_) {}
      }
    }
  } catch (_) {}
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

function execFileAsync(cmd, args, opts = {}) {
  return new Promise((resolve) => {
    try {
      execFile(cmd, args, { windowsHide: true, ...opts }, (err, stdout, stderr) => {
        resolve({ err, stdout: String(stdout || ""), stderr: String(stderr || "") });
      });
    } catch (err) {
      resolve({ err, stdout: "", stderr: "" });
    }
  });
}

// Terminates ONLY orphaned processes launched from this app's own stageDir (the bundled
// ytm_bridge.exe and the cloudflared.exe tunnel it spawns), matched by full executable path so a
// browser-extension ytm-rpc install (%APPDATA%\ytm-rpc) is never touched.
const ORPHAN_SWEEP_EXES = Object.freeze(["ytm_bridge.exe", "cloudflared.exe"]);

async function cleanupOrphanBridges(stageDir, { excludePid = null, execFn = execFileAsync } = {}) {
  if (process.platform !== "win32" || !stageDir) return { killed: [] };
  const targets = ORPHAN_SWEEP_EXES.map((name) => path.resolve(stageDir, name).toLowerCase());
  const psScript =
    "$t = $env:YTM_BRIDGE_TARGETS.Split('|'); " +
    "Get-CimInstance Win32_Process -Filter \"Name='ytm_bridge.exe' OR Name='cloudflared.exe'\" -ErrorAction SilentlyContinue | " +
    "Where-Object { $_.ExecutablePath -and ($t -contains $_.ExecutablePath.ToLowerInvariant()) } | " +
    "ForEach-Object { $_.ProcessId }";

  const psExe = execFn === execFileAsync
    ? getWindowsSystemExe("System32\\WindowsPowerShell\\v1.0\\powershell.exe")
    : "powershell.exe";
  const taskkillExe = execFn === execFileAsync
    ? getWindowsSystemExe("System32\\taskkill.exe")
    : "taskkill";

  const { stdout } = await execFn(
    psExe,
    ["-NoProfile", "-NonInteractive", "-Command", psScript],
    {
      timeout: 3500,
      env: { ...process.env, YTM_BRIDGE_TARGETS: targets.join("|") },
    }
  );

  const pids = stdout
    .split(/\r?\n/)
    .map((line) => parseInt(line.trim(), 10))
    .filter((pid) => Number.isInteger(pid) && pid > 0 && pid !== excludePid && pid !== process.pid);

  const killed = [];
  for (const pid of pids) {
    const res = await execFn(taskkillExe, ["/PID", String(pid), "/T", "/F"], { timeout: 2500 });
    if (!res.err) killed.push(pid);
  }
  return { killed };
}

function createBridgeManager({
  sourceDir,
  stageDir,
  spawnFn = spawn,
  cleanupOrphansFn = null,
  dnsCheckFn = null,
  warmPollMs = 2000,
  maxWarmAttempts = 12,
  onStatus,
  onReaction = null,
  onRtcMessage = null,
  onRequestSync = null,
  now = Date.now,
  pollIntervalMs = 1000,
  maxPollTicks = 45,
  tunnelRetryAfterTicks = 15,
  watchdogIntervalMs = 30_000,
  pausedClearAfterMs = 15_000,
  staleSyncAfterMs = 90_000,
  staleClearAfterMs = 180_000,
}) {
  const runOrphanCleanup =
    typeof cleanupOrphansFn === "function"
      ? cleanupOrphansFn
      : spawnFn === spawn
        ? cleanupOrphanBridges
        : async () => ({ killed: [] });
  const runDnsCheck =
    typeof dnsCheckFn === "function"
      ? dnsCheckFn
      : spawnFn === spawn
        ? checkCloudflareDoh
        : null;

  let child = null;
  let starting = false;
  let resetting = false;
  let stopping = false;
  let reconnectTimer = null;
  let tunnelPollTimer = null;
  let warmTimer = null;
  let warmGen = 0;
  let pendingWarmUrl = null;
  let watchdogTimer = null;
  let resetSyncTimer = null;
  let reconnectDelayMs = 2000;
  let lastSettings = null;
  let lastState = null;
  let lastStateAt = 0;
  let pausedSinceMs = 0;
  let clearedIdle = false;
  let syncRequestedForStateAt = 0;
  let didInitialOrphanSweep = false;
  let tunnelEverRequested = false; // cloudflared may have been spawned by the bridge this session

  const status = {
    connected: false,
    master: false,
    version: null,
    discordConnected: null,
    tunnelStatus: "off",
    tunnelUrl: null,
    tunnelError: null,
    listenerCount: 0,
    listenMode: "youtube",
    rtcBitrate: 128,
    maxListeners: 100,
    error: null,
  };

  function resetLiveStatusFields() {
    status.discordConnected = null;
    status.tunnelStatus = "off";
    status.tunnelUrl = null;
    status.tunnelError = null;
    status.listenerCount = 0;
    status.listenMode = "youtube";
    status.rtcBitrate = 128;
    status.maxListeners = 100;
  }

  function stopTunnelWarm() {
    warmGen += 1;
    pendingWarmUrl = null;
    if (warmTimer) {
      clearTimeout(warmTimer);
      warmTimer = null;
    }
  }

  function revealTunnelUrl(cleanUrl) {
    pendingWarmUrl = null;
    status.tunnelUrl = cleanUrl;
    status.tunnelStatus = "ready";
    status.tunnelError = null;
    status.error = null;
    stopTunnelPoll();
  }

  function beginTunnelWarm(cleanUrl) {
    if (status.tunnelUrl === cleanUrl && status.tunnelStatus === "ready") {
      stopTunnelPoll();
      return;
    }
    if (!status.master || !runDnsCheck || !isQuickTunnelUrl(cleanUrl)) {
      stopTunnelWarm();
      revealTunnelUrl(cleanUrl);
      return;
    }
    if (pendingWarmUrl === cleanUrl && status.tunnelStatus === "warming") {
      return;
    }
    stopTunnelPoll();
    stopTunnelWarm();
    const myGen = warmGen;
    pendingWarmUrl = cleanUrl;
    status.tunnelUrl = null;
    status.tunnelStatus = "warming";
    status.tunnelError = null;
    status.error = null;

    let host = "";
    try {
      host = new URL(cleanUrl).hostname;
    } catch (_) {}
    if (!host) {
      revealTunnelUrl(cleanUrl);
      return;
    }

    let attempts = 0;
    const probe = () => {
      if (myGen !== warmGen || stopping || !lastSettings || !lastSettings.listenAlong) return;
      attempts += 1;
      Promise.resolve()
        .then(() => runDnsCheck(host))
        .catch(() => false)
        .then((propagated) => {
          if (myGen !== warmGen || stopping || !lastSettings || !lastSettings.listenAlong) return;
          if (propagated || attempts >= maxWarmAttempts) {
            revealTunnelUrl(cleanUrl);
            emitStatus();
          } else {
            warmTimer = setTimeout(probe, warmPollMs);
            if (typeof warmTimer.unref === "function") warmTimer.unref();
          }
        });
    };
    warmTimer = setTimeout(probe, Math.min(warmPollMs, 800));
    if (typeof warmTimer.unref === "function") warmTimer.unref();
  }

  function applyStatusFields(msg) {
    if (!msg || typeof msg !== "object") return;
    const prevMaster = status.master;
    if ("master" in msg && typeof msg.master === "boolean") {
      status.master = msg.master;
    }
    if ("discordConnected" in msg) {
      status.discordConnected =
        typeof msg.discordConnected === "boolean" ? msg.discordConnected : null;
    }
    if (typeof msg.tunnelStatus === "string") {
      if (!(status.tunnelStatus === "warming" && pendingWarmUrl && msg.tunnelStatus === "ready")) {
        status.tunnelStatus = msg.tunnelStatus;
      }
    }
    if (typeof msg.listenerCount === "number" && Number.isFinite(msg.listenerCount)) {
      status.listenerCount = Math.max(0, Math.floor(msg.listenerCount));
    }
    if (typeof msg.listenMode === "string") {
      status.listenMode = msg.listenMode === "webrtc" ? "webrtc" : "youtube";
    }
    if (msg.rtcBitrate === 96 || msg.rtcBitrate === 128 || msg.rtcBitrate === 192) {
      status.rtcBitrate = msg.rtcBitrate;
    }
    if (typeof msg.maxListeners === "number" && Number.isFinite(msg.maxListeners) && msg.maxListeners >= 1) {
      status.maxListeners = Math.min(10000, Math.floor(msg.maxListeners));
    }
    if ("tunnelError" in msg) {
      status.tunnelError =
        typeof msg.tunnelError === "string" && msg.tunnelError.trim()
          ? msg.tunnelError.trim()
          : null;
    }
    function isAcceptableLiveTunnelUrl(raw) {
      if (!isValidTunnelUrl(raw)) return false;
      const clean = raw.trim().replace(/\/+$/, "");
      if (isQuickTunnelUrl(clean)) return true;
      // Non-quick domains are only accepted when Custom Tunnel is enabled and matches configured URL,
      // or in Slave mode where Master owns the custom tunnel config.
      if (!status.master) return true;
      if (lastSettings && lastSettings.customTunnelEnabled && isValidTunnelUrl(lastSettings.customTunnelUrl)) {
        return clean.toLowerCase() === lastSettings.customTunnelUrl.trim().replace(/\/+$/, "").toLowerCase();
      }
      return false;
    }
    if (typeof msg.tunnelUrl === "string" && isAcceptableLiveTunnelUrl(msg.tunnelUrl)) {
      beginTunnelWarm(msg.tunnelUrl.trim().replace(/\/+$/, ""));
    } else if (msg.tunnelUrl === "forwarded" && lastSettings && lastSettings.listenAlong) {
      const fromFile = readTunnelUrlFile(stageDir);
      if (fromFile && isAcceptableLiveTunnelUrl(fromFile)) {
        beginTunnelWarm(fromFile);
      }
    } else if (
      "tunnelUrl" in msg &&
      msg.tunnelUrl === null &&
      status.tunnelStatus !== "ready" &&
      status.tunnelStatus !== "warming"
    ) {
      status.tunnelUrl = null;
    }
    if (status.tunnelStatus === "error") {
      stopTunnelPoll();
      stopTunnelWarm();
      if (status.tunnelError) {
        status.error = status.tunnelError;
      }
    } else if (status.tunnelStatus === "off") {
      stopTunnelWarm();
      status.tunnelUrl = null;
      status.tunnelError = null;
      status.listenerCount = 0;
    }
    // Slave promoted to Master after the first bridge exited: replay our settings cleanly
    if (msg.type !== "READY" && prevMaster === false && status.master === true && lastSettings) {
      applySettingsToBridge(lastSettings);
    }
  }

  function emitStatus() {
    if (typeof onStatus === "function") {
      onStatus({ ...status });
    }
  }

  function stopWatchdog() {
    if (watchdogTimer) {
      clearInterval(watchdogTimer);
      watchdogTimer = null;
    }
  }

  function runWatchdogTick() {
    if (!status.connected || !child) return;
    if (!status.master) {
      send({ type: "PING" });
    }
    if (!lastState) return;
    const tNow = now();
    if (lastSettings && !lastSettings.rpcEnabled) {
      if (!clearedIdle) {
        send({ type: "CLEAR" });
        clearedIdle = true;
      }
      return;
    }

    if (lastState.paused && !(lastSettings && lastSettings.showPaused)) {
      if (pausedSinceMs > 0 && tNow - pausedSinceMs >= pausedClearAfterMs && !clearedIdle) {
        send({ type: "CLEAR" });
        clearedIdle = true;
      }
      return;
    }

    if (lastStateAt > 0 && !lastState.paused) {
      const ageMs = tNow - lastStateAt;
      if (ageMs >= staleClearAfterMs && !clearedIdle) {
        send({ type: "CLEAR" });
        clearedIdle = true;
      } else if (
        ageMs >= staleSyncAfterMs &&
        syncRequestedForStateAt !== lastStateAt &&
        typeof onRequestSync === "function"
      ) {
        syncRequestedForStateAt = lastStateAt;
        onRequestSync();
      }
    }
  }

  function startWatchdog() {
    stopWatchdog();
    if (watchdogIntervalMs <= 0) return;
    watchdogTimer = setInterval(runWatchdogTick, watchdogIntervalMs);
    if (typeof watchdogTimer.unref === "function") watchdogTimer.unref();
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
      if (status.tunnelUrl || status.tunnelStatus === "warming" || status.tunnelStatus === "error") {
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
    if (status.tunnelUrl || status.tunnelStatus === "warming") return false;
    status.error = null;
    status.tunnelError = null;
    status.tunnelStatus = "starting";
    emitStatus();
    send({ type: "TUNNEL_RETRY" });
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

  function sanitizeMaxListeners(raw, mode) {
    const n = Math.floor(Number(raw));
    if (!Number.isFinite(n) || n < 1) return 100;
    return mode === "webrtc" ? Math.min(10000, n) : Math.min(200, n);
  }

  function applySettingsToBridge(settings) {
    if (!settings) return;
    send({
      type: "SET_RPC_SETTINGS",
      showSessionTimer: settings.showSessionTimer !== false,
      showPaused: Boolean(settings.showPaused),
      showLyricsButton: Boolean(settings.showLyricsButton),
      showPlaybackRate: settings.showPlaybackRate !== false,
      statusDisplayType: settings.statusDisplayType || "details",
      cleanTitles: Boolean(settings.cleanTitles),
      ytmApp: settings.ytmApp === "youtube" ? "youtube" : "ytmusic",
    });
    send({
      type: "SET_HOST_NAME",
      hostName: typeof settings.hostName === "string" ? settings.hostName.trim().slice(0, 32) : "",
    });
    const mode = settings.listenAlongMode === "webrtc" ? "webrtc" : "youtube";
    const bitrate = settings.rtcBitrate === 96 || settings.rtcBitrate === 192 ? settings.rtcBitrate : 128;
    send({
      type: "SET_LISTEN_MODE",
      mode,
      bitrate,
      maxListeners: sanitizeMaxListeners(settings.maxListeners, mode),
    });
    send({
      type: "SET_PASSWORD",
      enabled: Boolean(settings.roomPasswordEnabled),
      password: typeof settings.roomPassword === "string" ? settings.roomPassword : "",
    });
    const customUrlValid = isValidTunnelUrl(settings.customTunnelUrl);
    send({
      type: "SET_TUNNEL_CONFIG",
      enabled: Boolean(settings.customTunnelEnabled && customUrlValid),
      url: customUrlValid ? settings.customTunnelUrl.trim().replace(/\/+$/, "") : "",
      token: typeof settings.customTunnelToken === "string" ? settings.customTunnelToken : "",
    });
    if (settings.rpcEnabled && settings.listenAlong) {
      if (!status.tunnelUrl && status.tunnelStatus !== "warming") {
        status.tunnelStatus = "starting";
        status.tunnelError = null;
      }
      send({ type: "TUNNEL_ON" });
      tunnelEverRequested = true;
      if (status.tunnelStatus !== "warming") startTunnelPoll();
    } else {
      stopTunnelPoll();
      stopTunnelWarm();
      status.tunnelUrl = null;
      status.tunnelStatus = "off";
      status.tunnelError = null;
      status.listenerCount = 0;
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
      applyStatusFields(msg);
      emitStatus();
      startWatchdog();
      // Only push full startup settings (and idle CLEAR) when Master so a Slave instance never clobbers Master's active tunnel or presence
      if (lastSettings && status.master !== false) applySettingsToBridge(lastSettings);
      if (lastState && (!lastSettings || lastSettings.rpcEnabled)) {
        if (lastState.paused && !(lastSettings && lastSettings.showPaused)) {
          if (status.master !== false) {
            send({ type: "CLEAR" });
            clearedIdle = true;
          }
        } else {
          send({ type: "UPDATE", data: lastState });
          clearedIdle = false;
        }
      } else if (status.master !== false) {
        send({ type: "CLEAR" });
        clearedIdle = true;
      }
    } else if (msg.type === "STATUS" || msg.type === "PONG") {
      status.connected = true;
      applyStatusFields(msg);
      emitStatus();
    } else if (msg.type === "REACTION" && typeof msg.emoji === "string") {
      if (typeof onReaction === "function") onReaction(msg.emoji);
    } else if (
      msg.type === "RTC_ASSIGN" ||
      msg.type === "RTC_SIGNAL" ||
      msg.type === "RTC_PEER_LEFT" ||
      msg.type === "RTC_RESET"
    ) {
      if (typeof onRtcMessage === "function") onRtcMessage(msg);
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

  function spawnBridgeNow() {
    if (stopping || child) return;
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
      env: {
        ...process.env,
        // Use HTTP/2 over TCP 443 so cloudflared works reliably behind CGNAT / strict ISPs that drop UDP 7844 (QUIC)
        TUNNEL_TRANSPORT_PROTOCOL: process.env.TUNNEL_TRANSPORT_PROTOCOL || "http2",
      },
    });
    child = proc;

    const decoder = createFrameDecoder(handleMessage, (err) => {
      status.error = err.message;
      emitStatus();
    });

    proc.stdout.on("data", (chunk) => decoder.push(chunk));
    proc.stderr.on("data", () => {}); // drain stderr so child never blocks on pipe buffer

    proc.on("error", (err) => {
      stopWatchdog();
      status.connected = false;
      resetLiveStatusFields();
      status.error = err.message;
      if (child === proc) child = null;
      if (typeof onRtcMessage === "function") onRtcMessage({ type: "RTC_RESET" });
      emitStatus();
      scheduleReconnect();
    });

    proc.on("close", () => {
      stopTunnelPoll();
      stopTunnelWarm();
      stopWatchdog();
      status.connected = false;
      resetLiveStatusFields();
      if (child === proc) child = null;
      if (typeof onRtcMessage === "function") onRtcMessage({ type: "RTC_RESET" });
      emitStatus();
      scheduleReconnect();
    });
  }

  function start() {
    if (child || starting) return;
    stopping = false;
    if (!didInitialOrphanSweep) {
      didInitialOrphanSweep = true;
      starting = true;
      Promise.resolve()
        .then(() => runOrphanCleanup(stageDir))
        .catch(() => {})
        .finally(() => {
          starting = false;
          if (!stopping && !child) spawnBridgeNow();
        });
      return;
    }
    spawnBridgeNow();
  }

  function syncSettings(settings) {
    lastSettings = settings ? { ...settings } : null;
    if (!status.connected) return;
    applySettingsToBridge(lastSettings);
    if (lastSettings && !lastSettings.rpcEnabled) {
      send({ type: "CLEAR" });
      clearedIdle = true;
    } else if (lastState) {
      if (lastState.paused && !(lastSettings && lastSettings.showPaused)) {
        send({ type: "CLEAR" });
        clearedIdle = true;
      } else {
        send({ type: "UPDATE", data: lastState });
        clearedIdle = false;
      }
    }
  }

  function sendUpdate(state) {
    lastState = state;
    lastStateAt = now();
    syncRequestedForStateAt = 0;
    clearedIdle = false;
    if (state && state.paused) {
      if (pausedSinceMs === 0) pausedSinceMs = lastStateAt;
    } else {
      pausedSinceMs = 0;
    }
    if (lastSettings && !lastSettings.rpcEnabled) return false;
    return send({ type: "UPDATE", data: state });
  }

  function sendClear() {
    lastState = null;
    lastStateAt = 0;
    pausedSinceMs = 0;
    syncRequestedForStateAt = 0;
    clearedIdle = true;
    return send({ type: "CLEAR" });
  }

  function sendRtcSignal(to, signal) {
    if (typeof to !== "string" || !to || !signal || typeof signal !== "object") return false;
    return send({ type: "RTC_SIGNAL", to, signal });
  }

  function sendRtcUnavailable(reason) {
    return send({
      type: "RTC_HOST_UNAVAILABLE",
      reason: typeof reason === "string" ? reason.slice(0, 160) : "Host audio capture unavailable",
    });
  }

  function sendHostAdState(adPlaying) {
    return send({ type: "HOST_AD_STATE", adPlaying: Boolean(adPlaying) });
  }

  function refreshStatus() {
    if (!child || !status.connected) return false;
    return send({ type: "PING" });
  }

  function onSystemResume() {
    if (stopping) return;
    if (!child && !starting) {
      start();
      return;
    }
    if (status.connected) {
      send({ type: "PING" });
      retryTunnelIfNeeded();
      if (typeof onRequestSync === "function") onRequestSync();
    }
  }

  async function reset() {
    if (resetting) return getStatus();
    resetting = true;
    try {
      await stop();
      status.error = null;
      status.tunnelUrl = null;
      reconnectDelayMs = 2000;
      clearedIdle = false;
      await Promise.resolve()
        .then(() => runOrphanCleanup(stageDir))
        .catch(() => {});
      stopping = false;
      didInitialOrphanSweep = true;
      spawnBridgeNow();
      if (typeof onRequestSync === "function") {
        if (resetSyncTimer) clearTimeout(resetSyncTimer);
        resetSyncTimer = setTimeout(() => {
          resetSyncTimer = null;
          if (!stopping) onRequestSync();
        }, 600);
        if (typeof resetSyncTimer.unref === "function") resetSyncTimer.unref();
      }
      return getStatus();
    } finally {
      resetting = false;
    }
  }

  function stop() {
    stopping = true;
    stopTunnelPoll();
    stopTunnelWarm();
    stopWatchdog();
    if (reconnectTimer) {
      clearTimeout(reconnectTimer);
      reconnectTimer = null;
    }
    if (resetSyncTimer) {
      clearTimeout(resetSyncTimer);
      resetSyncTimer = null;
    }

    const proc = child;
    child = null;
    status.connected = false;
    resetLiveStatusFields();
    if (typeof onRtcMessage === "function") onRtcMessage({ type: "RTC_RESET" });
    emitStatus();

    if (!proc) return sweepCloudflaredAfterStop();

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
            spawn(getWindowsSystemExe("System32\\taskkill.exe"), ["/PID", String(proc.pid), "/T", "/F"], { windowsHide: true });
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
    }).then(sweepCloudflaredAfterStop);
  }

  // The bridge is supposed to take cloudflared down with it, but a slow/forced bridge exit can leave
  // the tunnel process running (holding a public Listen Along URL). Sweep it by exact path once the
  // bridge is gone, but only if a tunnel was ever requested so normal quits stay instant.
  function sweepCloudflaredAfterStop() {
    if (!tunnelEverRequested) return Promise.resolve();
    tunnelEverRequested = false;
    return Promise.resolve()
      .then(() => runOrphanCleanup(stageDir))
      .catch(() => {});
  }

  function getStatus() {
    return { ...status };
  }

  return {
    start,
    stop,
    reset,
    refreshStatus,
    onSystemResume,
    runWatchdogTick,
    send,
    syncSettings,
    retryTunnelIfNeeded,
    sendUpdate,
    sendClear,
    sendRtcSignal,
    sendRtcUnavailable,
    sendHostAdState,
    getStatus,
    getStageDir: () => stageDir,
  };
}

module.exports = {
  MAX_FRAME_BYTES,
  isValidTunnelUrl,
  isQuickTunnelUrl,
  checkCloudflareDoh,
  encodeNativeMessage,
  createFrameDecoder,
  stageBridgeFiles,
  cleanupOrphanBridges,
  createBridgeManager,
};
