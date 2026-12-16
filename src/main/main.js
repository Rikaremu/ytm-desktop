"use strict";

const path = require("node:path");
const { spawn } = require("node:child_process");
const { app, clipboard, ipcMain, net, session, shell } = require("electron");
const electron = require("electron");

const { YTM_URL, YTM_PARTITION, IPC, POPOVER_EXTERNAL_LINKS } = require("../shared/constants");
const { pickYtmSettings, didBridgeSettingsChange } = require("../shared/settings-schema");
const { buildRecoveryReloadUrl } = require("../shared/eq-core");
const { createSettingsStore } = require("./settings-store");
const { initAppUserAgent, applySessionHardening } = require("./session-hardening");
const { createBridgeManager } = require("./bridge-manager");
const { hasCloudflared, ensureCloudflared } = require("./cloudflared");
const { createAdblocker } = require("./adblocker");
const { createSponsorBlockClient } = require("./sponsorblock");
const { createRydClient } = require("./ryd");
const { createLyricsClient } = require("./lyrics");
const { createSleepTimer } = require("./sleep-timer");
const { createLastFmClient } = require("./lastfm");
const { createUpdateChecker } = require("./updater");
const { createNetworkRecovery, isNetworkErrorCode } = require("./network-recovery");
const { isAllowedReleaseUrl } = require("../shared/updater-core");
const {
  extractYoutubeVideoId,
  parseExplicitYoutubeUrl,
  buildYoutubeNavTarget,
} = require("../shared/youtube-url-core");
const { createWindowManager } = require("./window-manager");
const { createOsIntegration } = require("./os-integration");
const pkg = require("../../package.json");

const APP_ROOT = path.resolve(__dirname, "../..");
const ASSETS_DIR = path.join(APP_ROOT, "assets");

function getBridgeSourceDir() {
  return app.isPackaged
    ? path.join(process.resourcesPath, "bridge")
    : path.join(APP_ROOT, "resources", "bridge");
}

// Prevent Windows window occlusion / background throttling from freezing RPC tracking when minimized to taskbar or tray
app.commandLine.appendSwitch("disable-features", "CalculateNativeWinOcclusion");
app.commandLine.appendSwitch("disable-renderer-backgrounding");
app.commandLine.appendSwitch("disable-background-timer-throttling");

// Single-instance lock, Windows AppUserModelId, and clean UA before any WebContents is created
app.setAppUserModelId("com.rikaremu.ytm-desktop");
const initialCleanUa = initAppUserAgent(app);
const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
  process.exit(0);
}

let isQuitting = false;
let windowManager = null;
let bridgeManager = null;
let osIntegration = null;
let settingsStore = null;
let adblocker = null;
let sponsorBlock = null;
let rydClient = null;
let lyricsClient = null;
let sleepTimer = null;
let lastFmClient = null;
let updateChecker = null;
let networkRecovery = null;
let lastPlaybackState = null;
let emeState = { active: false };
let abLoopState = { a: null, b: null, active: false };
let ytmUrlState = { onYoutube: false, videoId: null };
let pendingVideoFallback = null;
let lastInterceptedSearch = { query: "", at: 0 };
let cloudflaredDownloading = false;
let listenAlongCancelRequested = false;

app.on("second-instance", () => {
  if (windowManager) windowManager.showAndFocus();
});

async function waitForWidevineComponents() {
  const components = electron.components;
  if (!components || typeof components.whenReady !== "function") return;
  let timer = null;
  try {
    const timedOut = await Promise.race([
      components.whenReady().then(() => false),
      new Promise((resolve) => {
        timer = setTimeout(() => resolve(true), 8000);
      }),
    ]);
    if (timedOut) {
      console.warn("[widevine] component init timed out after 8s; continuing");
    } else {
      console.log("[widevine] components ready");
    }
  } catch (err) {
    console.warn("[widevine] component init fallback:", err && err.message ? err.message : err);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

app.on("widevine-ready", (version) => {
  console.log(`[widevine] CDM v${version} ready`);
});

app.on("widevine-error", (err) => {
  console.warn("[widevine] error:", err);
});

async function handleSettingsUpdate(patch) {
  const prev = settingsStore.get();
  let nextPatch = { ...(patch && typeof patch === "object" ? patch : {}) };

  if (nextPatch.listenAlong === false && cloudflaredDownloading) {
    listenAlongCancelRequested = true;
  }

  // If user is enabling Listen Along and cloudflared.exe isn't downloaded yet, fetch it on demand first
  if (nextPatch.listenAlong === true && !hasCloudflared(bridgeManager.getStageDir())) {
    if (cloudflaredDownloading) {
      return settingsStore.get();
    }
    cloudflaredDownloading = true;
    listenAlongCancelRequested = false;
    windowManager.broadcastToUi(IPC.CLOUDFLARED_PROGRESS, {
      downloading: true,
      percent: 0,
      error: null,
    });
    try {
      await ensureCloudflared(bridgeManager.getStageDir(), {
        onProgress: (p) => {
          windowManager.broadcastToUi(IPC.CLOUDFLARED_PROGRESS, {
            downloading: true,
            percent: p.percent,
            received: p.received,
            total: p.total,
            error: null,
          });
        },
      });
      windowManager.broadcastToUi(IPC.CLOUDFLARED_PROGRESS, {
        downloading: false,
        percent: 100,
        error: null,
      });
    } catch (err) {
      cloudflaredDownloading = false;
      listenAlongCancelRequested = false;
      nextPatch.listenAlong = false;
      windowManager.broadcastToUi(IPC.CLOUDFLARED_PROGRESS, {
        downloading: false,
        percent: 0,
        error: err && err.message ? err.message : "Failed to download cloudflared",
      });
      return settingsStore.get();
    }
    cloudflaredDownloading = false;
    if (listenAlongCancelRequested) {
      listenAlongCancelRequested = false;
      return settingsStore.get();
    }
  }

  const next = settingsStore.update(nextPatch);

  if (next.adblock !== prev.adblock) {
    adblocker.setEnabled(next.adblock);
  }
  if (
    next.theme !== prev.theme ||
    next.customCss !== prev.customCss ||
    next.adblock !== prev.adblock
  ) {
    await windowManager.applyStyles(next);
  }
  if (next.startWithWindows !== prev.startWithWindows) {
    osIntegration.applyLoginItem(next.startWithWindows);
  }
  if (next.globalShortcuts !== prev.globalShortcuts) {
    osIntegration.applyGlobalShortcuts(next.globalShortcuts);
  }

  if (didBridgeSettingsChange(prev, next)) {
    bridgeManager.syncSettings(next);
  }
  osIntegration.rebuildTrayMenu();
  windowManager.broadcastToUi(IPC.SETTINGS_CHANGED, next);
  windowManager.sendToYtm(IPC.YTM_SETTINGS_CHANGED, pickYtmSettings(next));
  return next;
}

function isTrustedUiSender(ev) {
  if (!ev || !ev.sender || !windowManager) return false;
  const mainWin = windowManager.getMainWindow();
  const popView = windowManager.getPopoverView();
  return (
    (mainWin && !mainWin.isDestroyed() && ev.sender === mainWin.webContents) ||
    (popView && !popView.webContents.isDestroyed() && ev.sender === popView.webContents)
  );
}

function isLyricsSender(ev) {
  if (!ev || !ev.sender || !windowManager) return false;
  const lv = windowManager.getLyricsView();
  return Boolean(lv && !lv.webContents.isDestroyed() && ev.sender === lv.webContents);
}

function isYtmSender(ev) {
  if (!ev || !ev.sender || !windowManager) return false;
  const ytmView = windowManager.getYtmView();
  return Boolean(ytmView && !ytmView.webContents.isDestroyed() && ev.sender === ytmView.webContents);
}

function registerIpcHandlers(ytmSession) {
  ipcMain.handle(IPC.SETTINGS_GET, (ev) => {
    if (!isTrustedUiSender(ev)) return null;
    return settingsStore.get();
  });
  ipcMain.handle(IPC.YTM_SETTINGS_GET, (ev) => {
    if (!isYtmSender(ev)) return null;
    return pickYtmSettings(settingsStore.get());
  });
  ipcMain.handle(IPC.SETTINGS_UPDATE, (ev, patch) => {
    if (!isTrustedUiSender(ev)) return settingsStore.get();
    return handleSettingsUpdate(patch);
  });
  ipcMain.handle(IPC.BRIDGE_STATUS_GET, (ev) => {
    if (!isTrustedUiSender(ev)) return null;
    return bridgeManager.getStatus();
  });
  ipcMain.handle(IPC.EQ_EME_GET, (ev) => {
    if (!isTrustedUiSender(ev)) return null;
    return { ...emeState };
  });

  ipcMain.handle(IPC.SPONSORBLOCK_SEGMENTS, async (ev, videoId) => {
    if (!isYtmSender(ev)) return [];
    const s = settingsStore.get();
    if (!s.sponsorBlock) return [];
    return sponsorBlock.getSegments(videoId, s.sponsorBlockCategories);
  });

  ipcMain.handle(IPC.RYD_VOTES, async (ev, videoId) => {
    if (!isYtmSender(ev)) return null;
    const s = settingsStore.get();
    if (!s.returnDislike) return null;
    return rydClient.getVotes(videoId);
  });

  ipcMain.handle(IPC.EQ_DISABLE_RELOAD, async (ev) => {
    if (!isTrustedUiSender(ev)) return { ok: false };
    emeState = { active: false };
    windowManager.broadcastToUi(IPC.EQ_EME_STATE, emeState);
    const cur = settingsStore.get();
    await handleSettingsUpdate({ eq: { ...cur.eq, enabled: false } });
    const reloadUrl = buildRecoveryReloadUrl(
      lastPlaybackState && lastPlaybackState.videoId,
      lastPlaybackState && lastPlaybackState.currentTime
    );
    windowManager.loadYtm(reloadUrl);
    return { ok: true, reloadUrl };
  });

  ipcMain.handle(IPC.RESET_LOGIN, async (ev) => {
    if (!isTrustedUiSender(ev)) return { ok: false };
    await ytmSession.clearStorageData();
    await ytmSession.clearCache();
    windowManager.closePopover();
    windowManager.loadYtm(YTM_URL);
    return { ok: true };
  });

  ipcMain.handle(IPC.COPY_TEXT, (ev, text) => {
    if (!isTrustedUiSender(ev)) return false;
    if (typeof text === "string" && text.length > 0 && text.length <= 2048) {
      clipboard.writeText(text);
      return true;
    }
    return false;
  });

  ipcMain.handle(IPC.OPEN_EXTERNAL, (ev, linkKey) => {
    if (!isTrustedUiSender(ev)) return false;
    if (
      typeof linkKey === "string" &&
      Object.prototype.hasOwnProperty.call(POPOVER_EXTERNAL_LINKS, linkKey)
    ) {
      shell.openExternal(POPOVER_EXTERNAL_LINKS[linkKey]);
      return true;
    }
    return false;
  });

  ipcMain.handle(IPC.UPDATE_GET, (ev) => {
    if (!isTrustedUiSender(ev) || !updateChecker) return null;
    return updateChecker.getStatus();
  });

  ipcMain.handle(IPC.UPDATE_CHECK, (ev) => {
    if (!isTrustedUiSender(ev) || !updateChecker) return null;
    return updateChecker.checkNow();
  });

  ipcMain.handle(IPC.UPDATE_INSTALL, (ev) => {
    if (!isTrustedUiSender(ev) || !updateChecker) return false;
    // Verified installer is ready: quit and let it run. Otherwise fall back to the release page.
    if (updateChecker.installAndQuit()) return true;
    const targetUrl = updateChecker.getStatus().releaseUrl;
    if (isAllowedReleaseUrl(targetUrl)) {
      shell.openExternal(targetUrl);
      return true;
    }
    return false;
  });

  ipcMain.handle(IPC.LYRICS_GET, async (ev, query) => {
    if (!isLyricsSender(ev) && !isTrustedUiSender(ev)) return null;
    if (!lyricsClient) return null;
    return lyricsClient.getLyrics(query || {});
  });

  ipcMain.handle(IPC.SLEEP_TIMER_GET, (ev) => {
    if (!isTrustedUiSender(ev) || !sleepTimer) return null;
    return sleepTimer.getStatus();
  });

  ipcMain.handle(IPC.SLEEP_TIMER_SET, (ev, req) => {
    if (!isTrustedUiSender(ev) || !sleepTimer) return null;
    if (!req || req.mode === "off") {
      sleepTimer.cancel();
      return sleepTimer.getStatus();
    }
    if (req.mode === "track_end") {
      const curKey = lastPlaybackState
        ? lastPlaybackState.videoId || `${lastPlaybackState.title || ""}::${lastPlaybackState.artist || ""}`
        : null;
      return sleepTimer.setEndOfTrack(curKey);
    }
    return sleepTimer.setMinutes(req.minutes);
  });

  ipcMain.handle(IPC.LASTFM_AUTH_BEGIN, async (ev, creds) => {
    if (!isTrustedUiSender(ev) || !lastFmClient) return { ok: false, error: "Unavailable" };
    try {
      const apiKey = String((creds && creds.apiKey) || "").trim();
      const apiSecret = String((creds && creds.apiSecret) || "").trim();
      await handleSettingsUpdate({ lastfm: { apiKey, apiSecret } });
      const { authUrl } = await lastFmClient.beginAuth(apiKey, apiSecret);
      shell.openExternal(authUrl);
      return { ok: true };
    } catch (err) {
      return { ok: false, error: err && err.message ? err.message : "Last.fm auth failed" };
    }
  });

  ipcMain.handle(IPC.LASTFM_AUTH_COMPLETE, async (ev) => {
    if (!isTrustedUiSender(ev) || !lastFmClient) return { ok: false, error: "Unavailable" };
    try {
      const cur = settingsStore.get().lastfm;
      const { sessionKey, username } = await lastFmClient.completeAuth(cur.apiKey, cur.apiSecret);
      const next = await handleSettingsUpdate({
        lastfm: { enabled: true, sessionKey, username },
      });
      return { ok: true, username, settings: next };
    } catch (err) {
      return { ok: false, error: err && err.message ? err.message : "Failed to complete auth" };
    }
  });

  ipcMain.handle(IPC.LASTFM_DISCONNECT, async (ev) => {
    if (!isTrustedUiSender(ev)) return { ok: false };
    if (lastFmClient) lastFmClient.reset();
    const next = await handleSettingsUpdate({
      lastfm: { enabled: false, sessionKey: "", username: "" },
    });
    return { ok: true, settings: next };
  });

  ipcMain.handle(IPC.AB_LOOP_GET, (ev) => {
    if (!isTrustedUiSender(ev)) return null;
    return { ...abLoopState };
  });

  ipcMain.on(IPC.AB_LOOP_CMD, (ev, cmd) => {
    if (!isTrustedUiSender(ev)) return;
    windowManager.sendToYtm(IPC.AB_LOOP_CMD, cmd);
  });

  ipcMain.on(IPC.AB_LOOP_STATE, (ev, nextLoop) => {
    if (!isYtmSender(ev) || !nextLoop || typeof nextLoop !== "object") return;
    abLoopState = {
      a: typeof nextLoop.a === "number" ? nextLoop.a : null,
      b: typeof nextLoop.b === "number" ? nextLoop.b : null,
      active: Boolean(nextLoop.active),
    };
    windowManager.broadcastToUi(IPC.AB_LOOP_STATE, abLoopState);
  });

  ipcMain.handle(IPC.OPEN_YT_QUERY, (ev, rawInput) => {
    if (!isTrustedUiSender(ev)) return { ok: false };
    if (rawInput === "__home__") {
      pendingVideoFallback = null;
      windowManager.closePopover();
      windowManager.loadYtm(YTM_URL);
      windowManager.focusYtm();
      return { ok: true, url: YTM_URL };
    }
    const target = buildYoutubeNavTarget(rawInput);
    if (!target) return { ok: false };
    pendingVideoFallback =
      target.mode === "ytm_video" && target.videoId
        ? { videoId: target.videoId, expiresAt: Date.now() + 12000 }
        : null;
    windowManager.closePopover();
    windowManager.loadYtm(target.url);
    windowManager.focusYtm();
    return { ok: true, ...target };
  });

  ipcMain.on(IPC.YTM_VIDEO_UNAVAILABLE, (ev, payload) => {
    if (!isYtmSender(ev) || !payload || typeof payload.videoId !== "string") return;
    if (
      pendingVideoFallback &&
      pendingVideoFallback.videoId === payload.videoId &&
      Date.now() < pendingVideoFallback.expiresAt
    ) {
      const vid = pendingVideoFallback.videoId;
      pendingVideoFallback = null;
      windowManager.loadYtm(`https://www.youtube.com/watch?v=${vid}`);
    }
  });

  ipcMain.handle(IPC.YTM_URL_GET, (ev) => {
    if (!isTrustedUiSender(ev)) return null;
    return { ...ytmUrlState };
  });

  ipcMain.on(IPC.STATE_UPDATE, (ev, msg) => {
    if (!isYtmSender(ev) || !msg || typeof msg !== "object") return;
    if (msg.type === "UPDATE" && msg.data) {
      lastPlaybackState = msg.data;
      bridgeManager.sendUpdate(msg.data);
      osIntegration.updatePlaybackState(msg.data);
      osIntegration.showTrackNotification(msg.data);
      if (sleepTimer) sleepTimer.onTrackUpdate(msg.data);
      if (lastFmClient) lastFmClient.onPlaybackState(msg.data).catch(() => {});
      const win = windowManager.getMainWindow();
      if (win && !win.isDestroyed()) {
        win.webContents.send(IPC.STATE_UPDATE, msg.data);
      }
      windowManager.sendToLyrics(IPC.STATE_UPDATE, msg.data);
    } else if (msg.type === "CLEAR") {
      lastPlaybackState = null;
      bridgeManager.sendClear();
      osIntegration.updatePlaybackState(null);
      if (lastFmClient) lastFmClient.reset();
      const win = windowManager.getMainWindow();
      if (win && !win.isDestroyed()) {
        win.webContents.send(IPC.STATE_UPDATE, null);
      }
      windowManager.sendToLyrics(IPC.STATE_UPDATE, null);
    }
  });

  ipcMain.on(IPC.EQ_EME_STATE, (ev, payload) => {
    if (!isYtmSender(ev)) return;
    emeState = { active: Boolean(payload && payload.active) };
    windowManager.broadcastToUi(IPC.EQ_EME_STATE, emeState);
  });

  ipcMain.on(IPC.PLAYER_COMMAND, (ev, cmd) => {
    if (!isTrustedUiSender(ev) && !isLyricsSender(ev)) return;
    windowManager.sendToYtm(IPC.PLAYER_COMMAND, cmd);
  });

  ipcMain.on(IPC.LYRICS_TOGGLE, (ev) => {
    if (!isTrustedUiSender(ev) && !isLyricsSender(ev)) return;
    const opened = windowManager.toggleLyrics();
    if (opened && lastPlaybackState) {
      windowManager.sendToLyrics(IPC.STATE_UPDATE, lastPlaybackState);
    }
  });

  ipcMain.on(IPC.WINDOW_ACTION, (ev, action) => {
    if (isTrustedUiSender(ev)) windowManager.handleWindowAction(action);
  });
  ipcMain.on(IPC.NAV_ACTION, (ev, dir) => {
    if (isTrustedUiSender(ev)) windowManager.handleNavAction(dir);
  });
  ipcMain.on(IPC.MINI_TOGGLE, (ev) => {
    if (isTrustedUiSender(ev)) windowManager.toggleMiniMode();
  });
  ipcMain.on(IPC.POPOVER_TOGGLE, (ev) => {
    if (isTrustedUiSender(ev)) windowManager.togglePopover();
  });
  ipcMain.on(IPC.POPOVER_CLOSE, (ev) => {
    if (isTrustedUiSender(ev)) windowManager.closePopover();
  });
}

app.whenReady().then(async () => {
  await waitForWidevineComponents();

  const userData = app.getPath("userData");
  settingsStore = createSettingsStore(path.join(userData, "settings.json"));
  const initialSettings = settingsStore.get();

  sponsorBlock = createSponsorBlockClient();
  rydClient = createRydClient();
  lyricsClient = createLyricsClient({ appVersion: pkg.version || "1.1.0" });
  sleepTimer = createSleepTimer({
    onExpire: () => {
      if (windowManager) windowManager.sendToYtm(IPC.PLAYER_COMMAND, { type: "PAUSE" });
    },
    onStatus: (status) => {
      if (windowManager) windowManager.broadcastToUi(IPC.SLEEP_TIMER_STATUS, status);
    },
  });
  lastFmClient = createLastFmClient({
    getConfig: () => settingsStore.get().lastfm,
  });
  updateChecker = createUpdateChecker({
    currentVersion: pkg.version || "1.0.0",
    downloadDir: path.join(userData, "updates"),
    spawnFn: spawn,
    // Run the installer only after this process has fully exited so it can replace our files.
    scheduleOnExit: (fn) => app.once("quit", fn),
    quitApp: () => {
      isQuitting = true;
      app.quit();
    },
    onStatus: (status) => {
      if (windowManager) windowManager.broadcastToUi(IPC.UPDATE_STATUS, status);
    },
  });
  adblocker = createAdblocker({ cachePath: path.join(userData, "adblocker-ads.bin") });

  // Apply clean UA to persist:ytm BEFORE creating ytmView so navigator.userAgent never exposes Electron
  const ytmSession = session.fromPartition(YTM_PARTITION);
  ytmSession.setUserAgent(initialCleanUa);

  bridgeManager = createBridgeManager({
    sourceDir: getBridgeSourceDir(),
    stageDir: path.join(userData, "bridge"),
    onStatus: (status) => {
      if (windowManager) windowManager.broadcastToUi(IPC.BRIDGE_STATUS, status);
    },
  });

  windowManager = createWindowManager({
    appIconPath: path.join(ASSETS_DIR, "icon.png"),
    getSettings: () => settingsStore.get(),
    isQuitting: () => isQuitting,
    onShow: () => {
      if (osIntegration) osIntegration.applyThumbar(true);
    },
    onMiniChange: () => {
      if (osIntegration) osIntegration.rebuildTrayMenu();
    },
  });

  const { ytmView } = windowManager.create();

  // Launching with Windows often beats the network. Reload the page (and retry the things that
  // failed at boot) as soon as connectivity returns instead of leaving a dead window.
  networkRecovery = createNetworkRecovery({
    isOnline: () => net.isOnline(),
    reload: (failedUrl) => windowManager.reloadYtm(failedUrl),
  });
  const ytmContents = ytmView.webContents;
  function updateYtmUrlState(rawUrl) {
    let onYoutube = false;
    let videoId = null;
    try {
      const u = new URL(rawUrl || "");
      const host = u.hostname.toLowerCase();
      if (host === "www.youtube.com" || host === "m.youtube.com" || host === "youtube.com") {
        onYoutube = true;
        videoId = extractYoutubeVideoId(rawUrl);
      } else if (host === "music.youtube.com" && u.pathname === "/search") {
        // Intercept YouTube / youtu.be URLs pasted directly into YTM's top search bar
        const q = (u.searchParams.get("q") || "").trim();
        const explicit = q ? parseExplicitYoutubeUrl(q) : null;
        if (
          explicit &&
          !(lastInterceptedSearch.query === q && Date.now() - lastInterceptedSearch.at < 3000)
        ) {
          lastInterceptedSearch = { query: q, at: Date.now() };
          pendingVideoFallback =
            explicit.mode === "ytm_video" && explicit.videoId
              ? { videoId: explicit.videoId, expiresAt: Date.now() + 12000 }
              : null;
          windowManager.loadYtm(explicit.url);
          return;
        }
      }
    } catch (_) {}
    if (ytmUrlState.onYoutube !== onYoutube || ytmUrlState.videoId !== videoId) {
      ytmUrlState = { onYoutube, videoId };
      windowManager.broadcastToUi(IPC.YTM_URL_STATE, ytmUrlState);
    }
  }
  ytmContents.on("did-navigate", (_ev, url) => updateYtmUrlState(url));
  ytmContents.on("did-navigate-in-page", (_ev, url) => updateYtmUrlState(url));
  ytmContents.on("did-start-loading", () => networkRecovery.markLoadStart());
  ytmContents.on("did-fail-load", (_ev, errorCode, _desc, validatedUrl, isMainFrame) => {
    if (isMainFrame && isNetworkErrorCode(errorCode)) networkRecovery.markFailed(validatedUrl);
  });
  ytmContents.on("did-finish-load", () => networkRecovery.markLoaded());
  networkRecovery.onReconnect(() => {
    if (updateChecker) updateChecker.checkNow();
    if (bridgeManager) bridgeManager.retryTunnelIfNeeded();
    if (adblocker && !adblocker.isReady()) {
      adblocker.init(ytmSession, settingsStore.get().adblock);
    }
  });
  networkRecovery.start();

  applySessionHardening(app, ytmSession, ytmView.webContents, {
    openExternal: (url) => shell.openExternal(url),
  });

  osIntegration = createOsIntegration({
    app,
    assetsDir: ASSETS_DIR,
    getMainWindow: () => windowManager.getMainWindow(),
    getSettings: () => settingsStore.get(),
    isMiniMode: () => windowManager.isMiniMode(),
    onPlayerCommand: (cmd) => {
      const view = windowManager.getYtmView();
      if (view && !view.webContents.isDestroyed()) {
        view.webContents.send(IPC.PLAYER_COMMAND, cmd);
      }
    },
    onToggleShow: () => {
      const win = windowManager.getMainWindow();
      if (!win || win.isDestroyed()) return;
      if (win.isVisible() && !win.isMinimized()) win.hide();
      else windowManager.showAndFocus();
    },
    onToggleMini: () => windowManager.toggleMiniMode(),
    onToggleRpc: () => {
      const cur = settingsStore.get();
      handleSettingsUpdate({ rpcEnabled: !cur.rpcEnabled });
    },
    onQuit: () => {
      isQuitting = true;
      app.quit();
    },
  });
  osIntegration.initTray();
  osIntegration.applyLoginItem(initialSettings.startWithWindows);
  osIntegration.applyGlobalShortcuts(initialSettings.globalShortcuts);

  registerIpcHandlers(ytmSession);

  // Start bridge immediately in parallel with adblocker init, then load YouTube Music
  bridgeManager.syncSettings(initialSettings);
  bridgeManager.start();
  updateChecker.start();
  // Don't let a slow or offline ad-filter download hold up the first page load.
  await Promise.race([
    adblocker.init(ytmSession, initialSettings.adblock),
    new Promise((resolve) => setTimeout(resolve, 6000)),
  ]);
  windowManager.loadYtm(YTM_URL);
});

let quitHandled = false;
app.on("before-quit", (ev) => {
  isQuitting = true;
  if (quitHandled || !bridgeManager) return;
  ev.preventDefault();
  quitHandled = true;
  if (updateChecker) updateChecker.stop();
  if (sleepTimer) sleepTimer.destroy();
  if (networkRecovery) networkRecovery.stop();
  if (osIntegration) osIntegration.destroy();
  bridgeManager.stop().finally(() => {
    app.quit();
  });
});

app.on("window-all-closed", () => {
  isQuitting = true;
  app.quit();
});
