"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { spawn } = require("node:child_process");
const { app, clipboard, dialog, ipcMain, net, Notification, powerMonitor, safeStorage, session, shell } = require("electron");
const electron = require("electron");

const { YTM_URL, YTM_PARTITION, IPC, POPOVER_EXTERNAL_LINKS } = require("../shared/constants");
const {
  pickYtmSettings,
  pickShellSettings,
  pickLyricsSettings,
  didBridgeSettingsChange,
} = require("../shared/settings-schema");
const { sanitizeArtworkUrl } = require("../shared/companion-api-core");
const { buildRecoveryReloadUrl } = require("../shared/eq-core");
const { DEFAULT_AUDIO_FX } = require("../shared/audio-fx-core");
const { setTrackHotCue, clearTrackHotCues } = require("../shared/hot-cues-core");
const { fisherYatesShuffle } = require("../shared/playlist-tools-core");
const {
  serializeSettingsBackup,
  parseSettingsBackup,
  parsePearDesktopConfig,
} = require("../shared/migration-core");
const { createSettingsStore } = require("./settings-store");
const { createStatsStore } = require("./stats-store");
const { applySessionHardening, applyDefaultSessionHardening } = require("./session-hardening");
const { createBridgeManager } = require("./bridge-manager");
const { hasCloudflared, ensureCloudflared } = require("./cloudflared");
const { createAdblocker } = require("./adblocker");
const { createSponsorBlockClient } = require("./sponsorblock");
const { createRydClient } = require("./ryd");
const { createLyricsClient } = require("./lyrics");
const { createSleepTimer } = require("./sleep-timer");
const { createLastFmClient } = require("./lastfm");
const { createListenBrainzClient } = require("./listenbrainz");
const { createCompanionApiServer } = require("./companion-api");
const { createPlaylistImporter, resolveWatchVideosToYtmUrl } = require("./playlist-importer");
const { createDynamicThemeExtractor } = require("./dynamic-theme");
const { createUpdateChecker } = require("./updater");
const { createNetworkRecovery, isNetworkErrorCode } = require("./network-recovery");
const {
  createYtLinkResolver,
  buildExternalYoutubeWatchUrl,
} = require("./yt-link-resolver");
const { isAllowedReleaseUrl } = require("../shared/updater-core");
const {
  extractYoutubeVideoId,
  parseExplicitYoutubeUrl,
  buildYoutubeNavTarget,
} = require("../shared/youtube-url-core");
const { extractDeepLinkFromArgv, parseDeepLinkUrl } = require("../shared/deep-link-core");
const { formatWindowTitle, buildCleanSongUrl } = require("../shared/window-bounds-core");
const {
  buildCapturedSongCssTemplate,
  upsertCssTemplate,
  serializeTemplatesExport,
  parseTemplatesImport,
} = require("../shared/css-templates-core");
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

// Single-instance lock and Windows AppUserModelId before any WebContents is created
app.setAppUserModelId("com.rikaremu.ytm-desktop");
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
let statsStore = null;
let adblocker = null;
let sponsorBlock = null;
let rydClient = null;
let lyricsClient = null;
let sleepTimer = null;
let lastFmClient = null;
let listenBrainzClient = null;
let companionApi = null;
let playlistImporter = null;
let dynamicTheme = null;
let updateChecker = null;
let networkRecovery = null;
let ytLinkResolver = null;
let lastPlaybackState = null;
let lastStreamInfo = null;
let lastTrackPersistAt = 0;
let lastTrackPersistedId = "";
let audioOutputDevices = [];
let emeState = { active: false };
let abLoopState = { a: null, b: null, active: false };
let ytmUrlState = { onYoutube: false, videoId: null };
let pendingVideoFallback = null;
let lastInterceptedSearch = { query: "", at: 0 };
let cloudflaredDownloading = false;
let listenAlongCancelRequested = false;

const launchedHiddenArg = process.argv.some((a) => a === "--hidden" || a === "--minimized");
let initialDeepLinkUrl = extractDeepLinkFromArgv(process.argv);

function handleDeepLink(rawUrl) {
  const target = parseDeepLinkUrl(rawUrl);
  if (!target || !windowManager) return false;
  windowManager.showAndFocus();
  if (target.mode === "ytm_video" && target.videoId && ytLinkResolver) {
    openYoutubeInputInYtm(target.url, { allowBareId: false }).catch(() => {});
    return true;
  }
  pendingVideoFallback = null;
  windowManager.loadYtm(target.url);
  return true;
}

async function openYoutubeInputInYtm(rawInput, { allowBareId = false, goBackOnUnavailable = false } = {}) {
  if (!windowManager) return { ok: false };
  if (rawInput === "__home__") {
    pendingVideoFallback = null;
    windowManager.closePopover();
    windowManager.loadYtm(YTM_URL);
    windowManager.focusYtm();
    return { ok: true, url: YTM_URL };
  }

  const resolved = ytLinkResolver
    ? await ytLinkResolver.resolveInput(rawInput, { allowBareId })
    : null;

  if (resolved) {
    windowManager.closePopover();
    windowManager.focusYtm();
    const canPlay =
      resolved.kind === "playlist" ||
      (resolved.canPlayInYtm !== undefined ? Boolean(resolved.canPlayInYtm) : Boolean(resolved.availableOnYtm));
    if (canPlay) {
      pendingVideoFallback =
        resolved.kind === "video" && resolved.videoId
          ? {
              videoId: resolved.videoId,
              startSec: resolved.startSec || null,
              expiresAt: Date.now() + 15000,
            }
          : null;
      windowManager.sendToYtm(IPC.YT_LINK_BANNER, {
        status: "opening",
        title: resolved.title,
        author: resolved.author,
        thumbnailUrl: resolved.thumbnailUrl,
      });
      windowManager.loadYtm(resolved.ytmUrl);
      return { ok: true, mode: resolved.kind, videoId: resolved.videoId || null, url: resolved.ytmUrl };
    }

    // Non-music or unavailable video: stay inside YouTube Music and show the top action card.
    pendingVideoFallback = null;
    if (goBackOnUnavailable) {
      const ytmView = windowManager.getYtmView();
      const nav = ytmView && !ytmView.webContents.isDestroyed() ? ytmView.webContents.navigationHistory : null;
      if (nav && nav.canGoBack()) {
        nav.goBack();
      } else {
        windowManager.loadYtm(YTM_URL);
      }
      setTimeout(() => {
        windowManager.sendToYtm(IPC.YT_LINK_BANNER, { status: "unavailable", ...resolved });
      }, 450);
    } else {
      windowManager.sendToYtm(IPC.YT_LINK_BANNER, { status: "unavailable", ...resolved });
    }
    return { ok: true, mode: "unavailable", videoId: resolved.videoId || null };
  }

  const target = buildYoutubeNavTarget(rawInput);
  if (!target) return { ok: false };
  pendingVideoFallback = null;
  windowManager.closePopover();
  windowManager.loadYtm(target.url);
  windowManager.focusYtm();
  return { ok: true, ...target };
}

app.on("second-instance", (_ev, argv) => {
  if (windowManager) windowManager.showAndFocus();
  const deepUrl = extractDeepLinkFromArgv(argv);
  if (deepUrl) handleDeepLink(deepUrl);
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

function persistLastTrackNow(force = false) {
  if (!settingsStore || !lastPlaybackState || !lastPlaybackState.videoId) return;
  const s = settingsStore.get();
  if (!s || !s.resumeLastTrack) return;
  const nowMs = Date.now();
  const vid = lastPlaybackState.videoId;
  if (!force && vid === lastTrackPersistedId && nowMs - lastTrackPersistAt < 15_000) return;
  lastTrackPersistAt = nowMs;
  lastTrackPersistedId = vid;
  settingsStore.update({
    lastTrack: {
      videoId: vid,
      timeSec: Math.max(0, Math.floor(Number(lastPlaybackState.currentTime) || 0)),
      title: String(lastPlaybackState.title || "").slice(0, 140),
      artist: String(lastPlaybackState.artist || "").slice(0, 120),
      savedAt: nowMs,
    },
  });
}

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
    next.adblock !== prev.adblock ||
    JSON.stringify(next.uiTweaks) !== JSON.stringify(prev.uiTweaks)
  ) {
    let pal = undefined;
    if (next.theme === "dynamic" && dynamicTheme && lastPlaybackState && lastPlaybackState.artworkUrl) {
      pal = await dynamicTheme.extractForUrl(lastPlaybackState.artworkUrl);
    }
    await windowManager.applyStyles(next, pal);
  }
  if (next.startWithWindows !== prev.startWithWindows || next.startMinimized !== prev.startMinimized) {
    osIntegration.applyLoginItem(next.startWithWindows, next.startMinimized);
  }
  if (
    next.globalShortcuts !== prev.globalShortcuts ||
    JSON.stringify(next.globalShortcutKeys) !== JSON.stringify(prev.globalShortcutKeys)
  ) {
    osIntegration.applyGlobalShortcuts(next.globalShortcuts, next.globalShortcutKeys);
  }
  if (next.miniPlayerLyrics !== prev.miniPlayerLyrics) {
    windowManager.syncMiniSize();
  }
  if (
    companionApi &&
    (next.companionApi.enabled !== prev.companionApi.enabled ||
      next.companionApi.port !== prev.companionApi.port)
  ) {
    await companionApi.applyConfig(next.companionApi);
  }

  if (didBridgeSettingsChange(prev, next)) {
    bridgeManager.syncSettings(next);
  }
  osIntegration.rebuildTrayMenu();
  windowManager.sendToPopover(IPC.SETTINGS_CHANGED, next);
  windowManager.sendToShell(IPC.SETTINGS_CHANGED, pickShellSettings(next));
  windowManager.sendToLyrics(IPC.SETTINGS_CHANGED, pickLyricsSettings(next));
  windowManager.sendToYtm(IPC.YTM_SETTINGS_CHANGED, pickYtmSettings(next));
  return next;
}

function isExactFrameUrl(ev, wc, expectedUrl) {
  if (!ev || !ev.sender || !wc || wc.isDestroyed() || ev.sender !== wc) return false;
  if (!ev.senderFrame || ev.senderFrame !== wc.mainFrame) return false;
  return String(ev.senderFrame.url || "").toLowerCase() === String(expectedUrl || "").toLowerCase();
}

function isShellSender(ev) {
  if (!windowManager) return false;
  const mainWin = windowManager.getMainWindow();
  const urls = windowManager.getUiUrls();
  return Boolean(mainWin && !mainWin.isDestroyed() && isExactFrameUrl(ev, mainWin.webContents, urls.shell));
}

function isPopoverSender(ev) {
  if (!windowManager) return false;
  const popView = windowManager.getPopoverView();
  const urls = windowManager.getUiUrls();
  return Boolean(popView && isExactFrameUrl(ev, popView.webContents, urls.popover));
}

function isTrustedUiSender(ev) {
  return isShellSender(ev) || isPopoverSender(ev);
}

function isLyricsSender(ev) {
  if (!windowManager) return false;
  const lv = windowManager.getLyricsView();
  const urls = windowManager.getUiUrls();
  return Boolean(lv && isExactFrameUrl(ev, lv.webContents, urls.lyrics));
}

function isYtmSender(ev) {
  if (!ev || !ev.sender || !windowManager) return false;
  const ytmView = windowManager.getYtmView();
  if (!ytmView || ytmView.webContents.isDestroyed() || ev.sender !== ytmView.webContents) return false;
  if (!ev.senderFrame || ev.senderFrame !== ytmView.webContents.mainFrame) return false;
  try {
    return new URL(ev.senderFrame.url || "").origin === "https://music.youtube.com";
  } catch (_) {
    return false;
  }
}

function registerIpcHandlers(ytmSession) {
  ipcMain.handle(IPC.SETTINGS_GET, (ev) => {
    if (isPopoverSender(ev)) return settingsStore.get();
    if (isShellSender(ev)) return pickShellSettings(settingsStore.get());
    if (isLyricsSender(ev)) return pickLyricsSettings(settingsStore.get());
    return null;
  });
  ipcMain.handle(IPC.YTM_SETTINGS_GET, (ev) => {
    if (!isYtmSender(ev)) return null;
    return pickYtmSettings(settingsStore.get());
  });
  ipcMain.handle(IPC.SETTINGS_UPDATE, async (ev, patch) => {
    if (isLyricsSender(ev)) {
      if (patch && typeof patch.lyricsRomanize === "boolean") {
        const next = await handleSettingsUpdate({ lyricsRomanize: patch.lyricsRomanize });
        return pickLyricsSettings(next);
      }
      return null;
    }
    if (!isPopoverSender(ev)) return null;
    return handleSettingsUpdate(patch);
  });
  ipcMain.handle(IPC.BRIDGE_STATUS_GET, (ev) => {
    if (!isTrustedUiSender(ev)) return null;
    if (bridgeManager) bridgeManager.refreshStatus();
    return bridgeManager.getStatus();
  });
  ipcMain.handle(IPC.BRIDGE_RESET, async (ev) => {
    if (!isPopoverSender(ev) || !bridgeManager) return null;
    return bridgeManager.reset();
  });
  ipcMain.handle(IPC.TUNNEL_RETRY, (ev) => {
    if (!isPopoverSender(ev) || !bridgeManager) return false;
    return bridgeManager.retryTunnelIfNeeded();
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
    await handleSettingsUpdate({
      eq: { ...cur.eq, enabled: false },
      audioFx: { ...DEFAULT_AUDIO_FX },
    });
    const reloadUrl = buildRecoveryReloadUrl(
      lastPlaybackState && lastPlaybackState.videoId,
      lastPlaybackState && lastPlaybackState.currentTime
    );
    windowManager.loadYtm(reloadUrl);
    return { ok: true, reloadUrl };
  });

  ipcMain.handle(IPC.RESET_LOGIN, async (ev) => {
    if (!isPopoverSender(ev)) return { ok: false };
    await ytmSession.clearStorageData();
    await ytmSession.clearCache();
    windowManager.closePopover();
    windowManager.loadYtm(YTM_URL);
    return { ok: true };
  });

  ipcMain.handle(IPC.COPY_TEXT, (ev, text) => {
    const isLyrics = isLyricsSender(ev);
    if (!isTrustedUiSender(ev) && !isLyrics) return false;
    const maxLen = isLyrics ? 32768 : 2048;
    if (typeof text === "string" && text.length > 0 && text.length <= maxLen) {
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
    // Verified installer is ready: quit and let it run.
    if (updateChecker.installAndQuit()) return true;
    // If a verified download failed transiently, retry it in-app instead of bailing to browser.
    if (updateChecker.retryDownload()) return true;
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
    const opts = {
      fadeOut: Boolean(req.fadeOut),
      action: req.action === "quit" ? "quit" : "pause",
    };
    const curKey = lastPlaybackState
      ? lastPlaybackState.videoId || `${lastPlaybackState.title || ""}::${lastPlaybackState.artist || ""}`
      : null;
    if (req.mode === "track_end") {
      return sleepTimer.setEndOfTrack(curKey, opts);
    }
    if (req.mode === "tracks") {
      return sleepTimer.setTrackCount(req.trackCount, curKey, opts);
    }
    return sleepTimer.setMinutes(req.minutes, opts);
  });

  ipcMain.handle(IPC.LASTFM_AUTH_BEGIN, async (ev, creds) => {
    if (!isPopoverSender(ev) || !lastFmClient) return { ok: false, error: "Unavailable" };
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
    if (!isPopoverSender(ev) || !lastFmClient) return { ok: false, error: "Unavailable" };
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
    if (!isPopoverSender(ev)) return { ok: false };
    if (lastFmClient) lastFmClient.reset();
    const next = await handleSettingsUpdate({
      lastfm: { enabled: false, sessionKey: "", username: "" },
    });
    return { ok: true, settings: next };
  });

  ipcMain.handle(IPC.LISTENBRAINZ_CONNECT, async (ev, token) => {
    if (!isPopoverSender(ev) || !listenBrainzClient) {
      return { ok: false, error: "Unavailable" };
    }
    try {
      const cleanToken = String(token || "").trim();
      const { username } = await listenBrainzClient.validateToken(cleanToken);
      const next = await handleSettingsUpdate({
        listenbrainz: { enabled: true, token: cleanToken, username },
      });
      return { ok: true, username, settings: next };
    } catch (err) {
      return { ok: false, error: (err && err.message) || "Failed to connect ListenBrainz" };
    }
  });

  ipcMain.handle(IPC.LISTENBRAINZ_DISCONNECT, async (ev) => {
    if (!isPopoverSender(ev)) return { ok: false };
    if (listenBrainzClient) listenBrainzClient.reset();
    const next = await handleSettingsUpdate({
      listenbrainz: { enabled: false, token: "", username: "" },
    });
    return { ok: true, settings: next };
  });

  ipcMain.handle(IPC.COMPANION_API_GET, (ev) => {
    if (!isTrustedUiSender(ev) || !companionApi) return null;
    return companionApi.getStatus();
  });

  ipcMain.handle(IPC.AUDIO_DEVICES_GET, (ev) => {
    if (!isTrustedUiSender(ev)) return [];
    windowManager.sendToYtm(IPC.AUDIO_DEVICES_GET);
    return [...audioOutputDevices];
  });

  ipcMain.on(IPC.AUDIO_DEVICES_LIST, (ev, devices) => {
    if (!isYtmSender(ev) || !Array.isArray(devices)) return;
    audioOutputDevices = devices
      .filter((d) => d && typeof d.deviceId === "string")
      .map((d) => ({
        deviceId: d.deviceId.slice(0, 256),
        label: String(d.label || "").slice(0, 120),
      }))
      .slice(0, 32);
    windowManager.broadcastToUi(IPC.AUDIO_DEVICES_LIST, audioOutputDevices);
  });

  ipcMain.on(IPC.VOLUME_STATE, (ev, payload) => {
    if (!isYtmSender(ev) || !payload || typeof payload !== "object") return;
    const win = windowManager.getMainWindow();
    if (win && !win.isDestroyed()) {
      win.webContents.send(IPC.VOLUME_STATE, {
        percent: Math.max(0, Math.min(100, Math.round(Number(payload.percent) || 0))),
      });
    }
  });

  ipcMain.handle(IPC.PLAYLIST_IMPORT_PICK, async (ev) => {
    if (!isTrustedUiSender(ev) || !playlistImporter) return { ok: false };
    const win = windowManager.getMainWindow();
    const picked = await dialog.showOpenDialog(win || undefined, {
      title: "Import Playlist (CSV, M3U, or Text)",
      properties: ["openFile"],
      filters: [
        { name: "Playlists", extensions: ["csv", "txt", "m3u", "m3u8"] },
        { name: "All Files", extensions: ["*"] },
      ],
    });
    if (picked.canceled || !picked.filePaths || !picked.filePaths[0]) {
      return { ok: false, canceled: true };
    }
    try {
      const stat = fs.statSync(picked.filePaths[0]);
      if (stat.size > 2 * 1024 * 1024) {
        return { ok: false, error: "File is larger than 2 MB" };
      }
      const raw = fs.readFileSync(picked.filePaths[0], "utf8");
      const parsed = playlistImporter.parse(raw);
      return {
        ok: true,
        fileName: path.basename(picked.filePaths[0]),
        ...parsed,
      };
    } catch (err) {
      return { ok: false, error: (err && err.message) || "Failed to read file" };
    }
  });

  ipcMain.handle(IPC.PLAYLIST_IMPORT_PARSE, (ev, rawText) => {
    if (!isTrustedUiSender(ev) || !playlistImporter) return { ok: false };
    const parsed = playlistImporter.parse(typeof rawText === "string" ? rawText.slice(0, 500000) : "");
    return { ok: true, ...parsed };
  });

  ipcMain.handle(IPC.PLAYLIST_IMPORT_RESOLVE, (ev, tracks) => {
    if (!isTrustedUiSender(ev) || !playlistImporter) return { ok: false };
    return playlistImporter.resolveTracks(tracks);
  });

  ipcMain.on(IPC.PLAYLIST_IMPORT_CANCEL, (ev) => {
    if (!isTrustedUiSender(ev) || !playlistImporter) return;
    playlistImporter.cancel();
  });

  ipcMain.handle(IPC.PLAYLIST_IMPORT_OPEN, async (ev, url) => {
    if (!isTrustedUiSender(ev) || typeof url !== "string") return { ok: false };
    const safeQueue = /^https:\/\/www\.youtube\.com\/watch_videos\?video_ids=[a-zA-Z0-9_,-]+$/.test(url);
    const safeWatch = /^https:\/\/music\.youtube\.com\/watch\?v=[a-zA-Z0-9_-]{11}(?:&list=[a-zA-Z0-9_-]{8,64})?$/.test(url);
    if (!safeQueue && !safeWatch) return { ok: false };
    const targetUrl = safeQueue ? await resolveWatchVideosToYtmUrl(url) : url;
    if (!targetUrl) return { ok: false };
    windowManager.closePopover();
    windowManager.loadYtm(targetUrl);
    windowManager.focusYtm();
    return { ok: true, url: targetUrl };
  });

  ipcMain.handle(IPC.CSS_TEMPLATES_EXPORT, async (ev) => {
    if (!isPopoverSender(ev) || !settingsStore) return { ok: false };
    const current = settingsStore.get();
    const list = Array.isArray(current.cssTemplates) ? current.cssTemplates : [];
    if (list.length === 0) {
      return { ok: false, error: "Save at least one CSS template before exporting" };
    }
    const win = windowManager ? windowManager.getMainWindow() : null;
    const picked = await dialog.showSaveDialog(win || undefined, {
      title: "Export Custom CSS Templates",
      defaultPath: "ytm-desktop-css-templates.json",
      filters: [{ name: "JSON Templates", extensions: ["json"] }],
    });
    if (picked.canceled || !picked.filePath) return { ok: false, canceled: true };
    try {
      fs.writeFileSync(picked.filePath, serializeTemplatesExport(list), "utf8");
      return { ok: true, count: list.length };
    } catch (err) {
      return { ok: false, error: (err && err.message) || "Failed to write file" };
    }
  });

  ipcMain.handle(IPC.CSS_TEMPLATES_IMPORT, async (ev) => {
    if (!isPopoverSender(ev) || !settingsStore) return { ok: false };
    const win = windowManager ? windowManager.getMainWindow() : null;
    const picked = await dialog.showOpenDialog(win || undefined, {
      title: "Import Custom CSS Templates",
      properties: ["openFile"],
      filters: [
        { name: "CSS Templates", extensions: ["json", "css"] },
        { name: "All Files", extensions: ["*"] },
      ],
    });
    if (picked.canceled || !picked.filePaths || !picked.filePaths[0]) {
      return { ok: false, canceled: true };
    }
    try {
      const stat = fs.statSync(picked.filePaths[0]);
      if (stat.size > 512 * 1024) {
        return { ok: false, error: "File is larger than 512 KB" };
      }
      const raw = fs.readFileSync(picked.filePaths[0], "utf8");
      const parsed = parseTemplatesImport(raw);
      if (!parsed.ok) return { ok: false, error: parsed.error };
      const fileStem = path.basename(picked.filePaths[0], path.extname(picked.filePaths[0]));
      let list = settingsStore.get().cssTemplates || [];
      let imported = 0;
      let lastSaved = null;
      for (const tpl of parsed.templates) {
        const name = tpl.name === "Imported CSS" && fileStem ? fileStem : tpl.name;
        const res = upsertCssTemplate(list, { name, css: tpl.css });
        if (res.saved) {
          list = res.list;
          lastSaved = res.saved;
          imported += 1;
        }
      }
      const next = await handleSettingsUpdate({ cssTemplates: list });
      return { ok: true, imported, selectedId: lastSaved ? lastSaved.id : "", settings: next };
    } catch (err) {
      return { ok: false, error: (err && err.message) || "Failed to read file" };
    }
  });

  ipcMain.handle(IPC.CSS_CAPTURE_DYNAMIC, async (ev) => {
    if (!isPopoverSender(ev) || !dynamicTheme || !settingsStore) return { ok: false };
    let palette = null;
    if (lastPlaybackState && lastPlaybackState.artworkUrl) {
      palette = await dynamicTheme.extractForUrl(lastPlaybackState.artworkUrl);
    }
    if (!palette) {
      palette = dynamicTheme.getLastPalette();
    }
    if (!palette) {
      return { ok: false, error: "Play a song with artwork first to capture its colors" };
    }
    const captured = buildCapturedSongCssTemplate(palette, lastPlaybackState || {});
    if (!captured) {
      return { ok: false, error: "Could not generate CSS for this track" };
    }
    const current = settingsStore.get().cssTemplates || [];
    const { list, saved } = upsertCssTemplate(current, captured);
    if (!saved) {
      return { ok: false, error: "Could not save captured template" };
    }
    const next = await handleSettingsUpdate({ cssTemplates: list });
    return { ok: true, saved, settings: next };
  });

  ipcMain.handle(IPC.SETTINGS_EXPORT, async (ev) => {
    if (!isPopoverSender(ev) || !settingsStore) return { ok: false };
    const win = windowManager ? windowManager.getMainWindow() : null;
    const picked = await dialog.showSaveDialog(win || undefined, {
      title: "Export YTM Desktop Settings",
      defaultPath: "ytm-desktop-settings.json",
      filters: [{ name: "JSON Backup", extensions: ["json"] }],
    });
    if (picked.canceled || !picked.filePath) return { ok: false, canceled: true };
    try {
      fs.writeFileSync(picked.filePath, serializeSettingsBackup(settingsStore.get()), "utf8");
      return { ok: true };
    } catch (err) {
      return { ok: false, error: (err && err.message) || "Failed to write backup" };
    }
  });

  ipcMain.handle(IPC.SETTINGS_IMPORT, async (ev) => {
    if (!isPopoverSender(ev) || !settingsStore) return { ok: false };
    const win = windowManager ? windowManager.getMainWindow() : null;
    const picked = await dialog.showOpenDialog(win || undefined, {
      title: "Import YTM Desktop Settings",
      properties: ["openFile"],
      filters: [{ name: "JSON Backup", extensions: ["json"] }],
    });
    if (picked.canceled || !picked.filePaths || !picked.filePaths[0]) {
      return { ok: false, canceled: true };
    }
    try {
      const stat = fs.statSync(picked.filePaths[0]);
      if (stat.size > 1024 * 1024) return { ok: false, error: "File is larger than 1 MB" };
      const raw = fs.readFileSync(picked.filePaths[0], "utf8");
      const parsed = parseSettingsBackup(raw);
      if (!parsed.ok) return { ok: false, error: parsed.error };
      const next = await handleSettingsUpdate(parsed.patch);
      return { ok: true, settings: next };
    } catch (err) {
      return { ok: false, error: (err && err.message) || "Failed to import backup" };
    }
  });

  ipcMain.handle(IPC.PEAR_IMPORT, async (ev) => {
    if (!isPopoverSender(ev) || !settingsStore) return { ok: false };
    const win = windowManager ? windowManager.getMainWindow() : null;
    const pearDefault = path.join(app.getPath("appData"), "YouTube Music", "config.json");
    const picked = await dialog.showOpenDialog(win || undefined, {
      title: "Import Pear Desktop (th-ch/youtube-music) config.json",
      defaultPath: fs.existsSync(pearDefault) ? pearDefault : undefined,
      properties: ["openFile"],
      filters: [{ name: "Pear Desktop Config", extensions: ["json"] }],
    });
    if (picked.canceled || !picked.filePaths || !picked.filePaths[0]) {
      return { ok: false, canceled: true };
    }
    try {
      const stat = fs.statSync(picked.filePaths[0]);
      if (stat.size > 1024 * 1024) return { ok: false, error: "File is larger than 1 MB" };
      const raw = fs.readFileSync(picked.filePaths[0], "utf8");
      const parsed = parsePearDesktopConfig(raw);
      if (!parsed.ok) return { ok: false, error: parsed.error };
      const next = await handleSettingsUpdate(parsed.patch);
      return { ok: true, importedKeys: parsed.importedKeys, settings: next };
    } catch (err) {
      return { ok: false, error: (err && err.message) || "Failed to read Pear config" };
    }
  });

  ipcMain.handle(IPC.ADBLOCK_STATUS_GET, (ev) => {
    if (!isTrustedUiSender(ev) || !adblocker) return null;
    return adblocker.getStatus();
  });

  ipcMain.handle(IPC.ADBLOCK_REFRESH, async (ev) => {
    if (!isTrustedUiSender(ev) || !adblocker) return { ok: false, error: "Unavailable" };
    return adblocker.refreshNow();
  });

  ipcMain.on(IPC.STREAM_INFO, (ev, info) => {
    if (!isYtmSender(ev) || !info || typeof info !== "object") return;
    lastStreamInfo = {
      videoId: typeof info.videoId === "string" ? info.videoId : "",
      itag: Number(info.itag) || 0,
      codec: String(info.codec || "").slice(0, 48),
      bitrateKbps: Math.max(0, Math.round(Number(info.bitrateKbps) || 0)),
      sampleRate: Math.max(0, Math.round(Number(info.sampleRate) || 0)),
      loudnessDb: Number.isFinite(Number(info.loudnessDb)) ? Number(info.loudnessDb) : null,
    };
    windowManager.broadcastToUi(IPC.STREAM_INFO, lastStreamInfo);
  });

  ipcMain.handle(IPC.STREAM_INFO_GET, (ev) => {
    if (!isTrustedUiSender(ev)) return null;
    const track = lastPlaybackState
      ? {
          videoId: lastPlaybackState.videoId || "",
          title: lastPlaybackState.title || "",
          artist: lastPlaybackState.artist || "",
        }
      : null;
    return {
      stream: lastStreamInfo ? { ...lastStreamInfo } : null,
      track,
    };
  });

  ipcMain.handle(IPC.HOT_CUES_SET, async (ev, payload) => {
    const fromPopover = isPopoverSender(ev);
    const fromYtm = isYtmSender(ev);
    if (!fromPopover && !fromYtm) return null;
    if (!payload || typeof payload !== "object") return null;
    const cur = settingsStore.get();
    const nextMap = setTrackHotCue(cur.hotCues, payload.videoId, payload.slot, payload.cue);
    const next = await handleSettingsUpdate({ hotCues: nextMap });
    return fromPopover ? next : pickYtmSettings(next);
  });

  ipcMain.handle(IPC.HOT_CUES_CLEAR, async (ev, videoId) => {
    const fromPopover = isPopoverSender(ev);
    const fromYtm = isYtmSender(ev);
    if (!fromPopover && !fromYtm) return null;
    const cur = settingsStore.get();
    const nextMap = clearTrackHotCues(cur.hotCues, videoId);
    const next = await handleSettingsUpdate({ hotCues: nextMap });
    return fromPopover ? next : pickYtmSettings(next);
  });

  ipcMain.handle(IPC.PLAYLIST_TRUE_SHUFFLE, async (ev, videoIds) => {
    if (!isYtmSender(ev) || !Array.isArray(videoIds)) return { ok: false };
    const clean = Array.from(
      new Set(videoIds.filter((id) => typeof id === "string" && /^[a-zA-Z0-9_-]{11}$/.test(id)))
    );
    if (clean.length === 0) return { ok: false, error: "No playable tracks found" };
    const shuffled = fisherYatesShuffle(clean).slice(0, 50);
    const queueUrl = `https://www.youtube.com/watch_videos?video_ids=${shuffled.join(",")}`;
    const ytmUrl = await resolveWatchVideosToYtmUrl(queueUrl);
    const target = ytmUrl || `${YTM_URL}/watch?v=${shuffled[0]}`;
    windowManager.loadYtm(target);
    return { ok: true, count: shuffled.length, url: target };
  });

  ipcMain.handle(IPC.PLAYLIST_RECOMMEND, async (ev, payload) => {
    if (!isYtmSender(ev) || !ytLinkResolver || !payload || typeof payload !== "object") {
      return { ok: false };
    }
    const recs = await ytLinkResolver.recommendFromSeeds(payload.tracks, payload.excludeIds, 18);
    if (!recs || recs.length === 0) {
      return { ok: false, error: "Could not find fresh recommendations" };
    }
    const ids = recs.map((r) => r.videoId).filter(Boolean).slice(0, 25);
    const queueUrl = `https://www.youtube.com/watch_videos?video_ids=${ids.join(",")}`;
    const ytmUrl = await resolveWatchVideosToYtmUrl(queueUrl);
    const target = ytmUrl || `${YTM_URL}/watch?v=${ids[0]}`;
    windowManager.loadYtm(target);
    return { ok: true, count: ids.length, url: target };
  });

  ipcMain.handle(IPC.STATS_GET, (ev) => {
    if (!isTrustedUiSender(ev) || !statsStore) return null;
    return statsStore.getSummary(8);
  });

  ipcMain.handle(IPC.STATS_PLAY_MAP_GET, (ev) => {
    if (!isYtmSender(ev) || !statsStore) return { byVideoId: {}, byTitleArtist: {} };
    return statsStore.getPlayMap();
  });

  ipcMain.handle(IPC.STATS_RESET, (ev) => {
    if (!isPopoverSender(ev) || !statsStore) return null;
    return statsStore.reset();
  });

  ipcMain.handle(IPC.STATS_EXPORT, async (ev) => {
    if (!isPopoverSender(ev) || !statsStore) return { ok: false };
    const win = windowManager ? windowManager.getMainWindow() : null;
    const picked = await dialog.showSaveDialog(win || undefined, {
      title: "Export Local Listening Stats",
      defaultPath: "ytm-desktop-listening-stats.json",
      filters: [{ name: "JSON Stats", extensions: ["json"] }],
    });
    if (picked.canceled || !picked.filePath) return { ok: false, canceled: true };
    try {
      fs.writeFileSync(picked.filePath, statsStore.exportJson(), "utf8");
      return { ok: true };
    } catch (err) {
      return { ok: false, error: (err && err.message) || "Failed to export stats" };
    }
  });

  ipcMain.on(IPC.TOGGLE_FULLSCREEN, (ev) => {
    if (isTrustedUiSender(ev) && windowManager) windowManager.toggleFullscreen();
  });

  ipcMain.on(IPC.PIP_TOGGLE, (ev) => {
    if (isTrustedUiSender(ev) && windowManager) {
      windowManager.togglePictureInPicture().catch(() => {});
    }
  });

  ipcMain.on(IPC.PIP_STATE, (ev, payload) => {
    if (!isYtmSender(ev) || !windowManager) return;
    const win = windowManager.getMainWindow();
    if (win && !win.isDestroyed()) {
      win.webContents.send(IPC.PIP_STATE, { active: Boolean(payload && payload.active) });
    }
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
    return openYoutubeInputInYtm(rawInput, { allowBareId: true });
  });

  ipcMain.handle(IPC.YT_LINK_RESOLVE, async (ev, rawInput) => {
    if (!isYtmSender(ev) || !ytLinkResolver) return null;
    return ytLinkResolver.resolveInput(rawInput, { allowBareId: false });
  });

  ipcMain.handle(IPC.YT_SEARCH, async (ev, query, limit) => {
    if (!isYtmSender(ev) || !ytLinkResolver) return [];
    return ytLinkResolver.searchVideos(query, limit);
  });

  ipcMain.handle(IPC.YT_LINK_OPEN_BROWSER, (ev, payload) => {
    if (!isYtmSender(ev) || !payload || typeof payload !== "object") return false;
    const extUrl = buildExternalYoutubeWatchUrl(payload.videoId, payload.startSec);
    if (!extUrl) return false;
    shell.openExternal(extUrl);
    return true;
  });

  ipcMain.on(IPC.YTM_VIDEO_UNAVAILABLE, async (ev, payload) => {
    if (!isYtmSender(ev) || !payload || typeof payload.videoId !== "string") return;
    if (
      pendingVideoFallback &&
      pendingVideoFallback.videoId === payload.videoId &&
      Date.now() < pendingVideoFallback.expiresAt
    ) {
      const { videoId, startSec } = pendingVideoFallback;
      pendingVideoFallback = null;
      if (ytLinkResolver) ytLinkResolver.markUnavailable(videoId);
      const info = ytLinkResolver
        ? await ytLinkResolver.resolveVideo(videoId, startSec).catch(() => null)
        : null;
      const ytmView = windowManager.getYtmView();
      const nav = ytmView && !ytmView.webContents.isDestroyed() ? ytmView.webContents.navigationHistory : null;
      if (nav && nav.canGoBack()) {
        nav.goBack();
      } else {
        windowManager.loadYtm(YTM_URL);
      }
      const bannerPayload = {
        status: "unavailable",
        kind: "video",
        videoId,
        startSec: startSec || null,
        found: info ? info.found : true,
        availableOnYtm: false,
        canPlayInYtm: false,
        playableViaWebFallback: false,
        title: (info && info.title) || "",
        author: (info && info.author) || "",
        category: (info && info.category) || "",
        thumbnailUrl: (info && info.thumbnailUrl) || `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`,
        reason: "Not playable in YouTube Music",
      };
      setTimeout(() => {
        windowManager.sendToYtm(IPC.YT_LINK_BANNER, bannerPayload);
      }, 450);
    }
  });

  ipcMain.handle(IPC.YTM_URL_GET, (ev) => {
    if (!isTrustedUiSender(ev)) return null;
    return { ...ytmUrlState };
  });

  ipcMain.on(IPC.STATE_UPDATE, (ev, msg) => {
    if (!isYtmSender(ev) || !msg || typeof msg !== "object") return;
    if (msg.type === "UPDATE" && msg.data && typeof msg.data === "object") {
      const cleanVid =
        typeof msg.data.videoId === "string" && /^[a-zA-Z0-9_-]{11}$/.test(msg.data.videoId)
          ? msg.data.videoId
          : null;
      const sanitizedData = {
        ...msg.data,
        videoId: cleanVid,
        songUrl: cleanVid ? `${YTM_URL}/watch?v=${cleanVid}` : YTM_URL,
        artworkUrl: sanitizeArtworkUrl(msg.data.artworkUrl),
      };
      const prevArt = lastPlaybackState && lastPlaybackState.artworkUrl;
      const prevVid = lastPlaybackState && lastPlaybackState.videoId;
      const prevPaused = lastPlaybackState && lastPlaybackState.paused;
      lastPlaybackState = sanitizedData;
      if (sanitizedData.videoId && (sanitizedData.videoId !== prevVid || (sanitizedData.paused && !prevPaused))) {
        persistLastTrackNow(true);
      } else {
        persistLastTrackNow(false);
      }
      bridgeManager.sendUpdate(sanitizedData);
      osIntegration.updatePlaybackState(sanitizedData);
      osIntegration.showTrackNotification(sanitizedData);
      windowManager.setWindowTitle(formatWindowTitle(sanitizedData));
      if (sleepTimer) sleepTimer.onTrackUpdate(sanitizedData);
      if (statsStore) statsStore.onPlaybackState(sanitizedData);
      if (lastFmClient) lastFmClient.onPlaybackState(sanitizedData).catch(() => {});
      if (listenBrainzClient) listenBrainzClient.onPlaybackState(sanitizedData).catch(() => {});
      if (companionApi) companionApi.updateState(sanitizedData);
      if (
        dynamicTheme &&
        settingsStore.get().theme === "dynamic" &&
        sanitizedData.artworkUrl &&
        sanitizedData.artworkUrl !== prevArt
      ) {
        dynamicTheme
          .extractForUrl(sanitizedData.artworkUrl)
          .then((pal) => {
            if (pal && settingsStore.get().theme === "dynamic") {
              windowManager.applyStyles(settingsStore.get(), pal);
            }
          })
          .catch(() => {});
      }
      windowManager.sendToShell(IPC.STATE_UPDATE, sanitizedData);
      windowManager.sendToLyrics(IPC.STATE_UPDATE, sanitizedData);
    } else if (msg.type === "CLEAR") {
      lastPlaybackState = null;
      bridgeManager.sendClear();
      osIntegration.updatePlaybackState(null);
      windowManager.setWindowTitle(formatWindowTitle(null));
      if (lastFmClient) lastFmClient.reset();
      if (statsStore) statsStore.onPlaybackState(null);
      if (listenBrainzClient) listenBrainzClient.reset();
      if (companionApi) companionApi.updateState(null);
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

  ipcMain.on(IPC.RTC_FROM_YTM, (ev, msg) => {
    if (!isYtmSender(ev) || !bridgeManager || !msg || typeof msg !== "object") return;
    if (msg.type === "HOST_RTC_SIGNAL") {
      bridgeManager.sendRtcSignal(msg.to, msg.signal);
    } else if (msg.type === "HOST_RTC_UNAVAILABLE") {
      bridgeManager.sendRtcUnavailable(msg.reason);
    } else if (msg.type === "HOST_AD_STATE") {
      bridgeManager.sendHostAdState(Boolean(msg.adPlaying));
    }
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
    if (isTrustedUiSender(ev)) {
      windowManager.togglePopover();
      if (bridgeManager) bridgeManager.refreshStatus();
    }
  });
  ipcMain.on(IPC.POPOVER_CLOSE, (ev) => {
    if (isTrustedUiSender(ev)) windowManager.closePopover();
  });
}

app.whenReady().then(async () => {
  await waitForWidevineComponents();

  const userData = app.getPath("userData");
  applyDefaultSessionHardening(session.defaultSession);
  settingsStore = createSettingsStore(path.join(userData, "settings.json"), {
    cryptoBackend: safeStorage,
  });
  statsStore = createStatsStore(path.join(userData, "stats.json"));
  const initialSettings = settingsStore.get();

  sponsorBlock = createSponsorBlockClient();
  rydClient = createRydClient();
  ytLinkResolver = createYtLinkResolver();
  lyricsClient = createLyricsClient({ appVersion: pkg.version || "1.1.0" });
  sleepTimer = createSleepTimer({
    onExpire: (info) => {
      const fade = Boolean(info && info.fadeOut);
      const shouldQuit = Boolean(info && info.action === "quit");
      if (windowManager) {
        windowManager.sendToYtm(IPC.PLAYER_COMMAND, {
          type: fade ? "FADE_OUT_PAUSE" : "PAUSE",
        });
      }
      if (shouldQuit) {
        setTimeout(() => {
          isQuitting = true;
          app.quit();
        }, fade ? 3600 : 300);
      }
    },
    onStatus: (status) => {
      if (windowManager) windowManager.broadcastToUi(IPC.SLEEP_TIMER_STATUS, status);
    },
  });
  lastFmClient = createLastFmClient({
    getConfig: () => settingsStore.get().lastfm,
  });
  listenBrainzClient = createListenBrainzClient({
    getConfig: () => settingsStore.get().listenbrainz,
    appVersion: pkg.version || "1.2.4",
  });
  companionApi = createCompanionApiServer({
    onStatus: (status) => {
      if (windowManager) windowManager.broadcastToUi(IPC.COMPANION_API_STATUS, status);
    },
  });
  playlistImporter = createPlaylistImporter({
    onProgress: (progress) => {
      if (windowManager) windowManager.broadcastToUi(IPC.PLAYLIST_IMPORT_PROGRESS, progress);
    },
  });
  dynamicTheme = createDynamicThemeExtractor();
  if (app.isPackaged) {
    try {
      app.setAsDefaultProtocolClient("ytmd");
    } catch (_) {}
  }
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

  const ytmSession = session.fromPartition(YTM_PARTITION);

  let reactionTimestamps = [];
  bridgeManager = createBridgeManager({
    sourceDir: getBridgeSourceDir(),
    stageDir: path.join(userData, "bridge"),
    onStatus: (status) => {
      if (windowManager) windowManager.broadcastToUi(IPC.BRIDGE_STATUS, status);
    },
    onReaction: (emoji) => {
      const s = settingsStore && settingsStore.get();
      const tunnelActive = Boolean(
        (s && s.listenAlong) ||
          (bridgeManager && bridgeManager.getStatus().tunnelStatus === "ready")
      );
      if (!tunnelActive || (s && s.showHostReactions === false) || !windowManager) return;
      const now = Date.now();
      reactionTimestamps = reactionTimestamps.filter((t) => now - t < 1000);
      if (reactionTimestamps.length >= 10) return;
      reactionTimestamps.push(now);
      windowManager.sendToYtm(IPC.HOST_REACTION, emoji);
    },
    onRtcMessage: (msg) => {
      if (!windowManager || !msg || typeof msg !== "object") return;
      if (msg.type === "RTC_RESET") {
        windowManager.sendToYtm(IPC.RTC_TO_YTM, msg);
        return;
      }
      const s = settingsStore && settingsStore.get();
      if (s && s.rpcEnabled && s.listenAlong && s.listenAlongMode === "webrtc") {
        windowManager.sendToYtm(IPC.RTC_TO_YTM, msg);
      }
    },
    onRequestSync: () => {
      if (windowManager) windowManager.sendToYtm(IPC.PLAYER_COMMAND, { type: "FORCE_SYNC" });
    },
  });

  windowManager = createWindowManager({
    appIconPath: path.join(ASSETS_DIR, "icon.png"),
    getSettings: () => settingsStore.get(),
    isQuitting: () => isQuitting,
    shouldStartMinimized: () =>
      Boolean(launchedHiddenArg || settingsStore.get().startMinimized) && !initialDeepLinkUrl,
    onShow: () => {
      if (osIntegration) osIntegration.applyThumbar(true);
    },
    onMiniChange: () => {
      if (osIntegration) osIntegration.rebuildTrayMenu(true);
    },
    onBoundsChange: (bounds) => {
      if (settingsStore) settingsStore.update({ windowBounds: bounds });
    },
    onZoomChange: (zoomFactor) => {
      if (settingsStore) settingsStore.update({ zoomFactor });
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
        // Fallback safety net if a YouTube URL still lands on /search?q=...
        const q = (u.searchParams.get("q") || "").trim();
        const explicit = q ? parseExplicitYoutubeUrl(q) : null;
        if (
          explicit &&
          !(lastInterceptedSearch.query === q && Date.now() - lastInterceptedSearch.at < 3000)
        ) {
          lastInterceptedSearch = { query: q, at: Date.now() };
          openYoutubeInputInYtm(q, { allowBareId: false, goBackOnUnavailable: true }).catch(() => {});
          return;
        }
      }
    } catch (_) {}
    if (ytmUrlState.onYoutube !== onYoutube || ytmUrlState.videoId !== videoId) {
      ytmUrlState = { onYoutube, videoId };
      windowManager.broadcastToUi(IPC.YTM_URL_STATE, ytmUrlState);
    }
  }
  function clearPipIndicator() {
    const win = windowManager.getMainWindow();
    if (win && !win.isDestroyed()) {
      win.webContents.send(IPC.PIP_STATE, { active: false });
    }
  }
  ytmContents.on("did-navigate", (_ev, url) => {
    clearPipIndicator();
    updateYtmUrlState(url);
  });
  ytmContents.on("did-navigate-in-page", (_ev, url) => updateYtmUrlState(url));
  ytmContents.on("did-start-loading", () => {
    networkRecovery.markLoadStart();
    clearPipIndicator();
  });
  ytmContents.on("render-process-gone", () => clearPipIndicator());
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

  applySessionHardening(ytmSession, ytmView.webContents, {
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
    onToggleLyrics: () => {
      const opened = windowManager.toggleLyrics();
      if (opened && lastPlaybackState) {
        windowManager.sendToLyrics(IPC.STATE_UPDATE, lastPlaybackState);
      }
    },
    onAbLoopCmd: (cmd) => {
      if (windowManager) windowManager.sendToYtm(IPC.AB_LOOP_CMD, cmd);
    },
    onToggleRpc: () => {
      const cur = settingsStore.get();
      handleSettingsUpdate({ rpcEnabled: !cur.rpcEnabled });
    },
    onCopySongLink: (state) => {
      const url = buildCleanSongUrl(state && state.videoId);
      if (url) clipboard.writeText(url);
    },
    onResetRpc: () => {
      if (bridgeManager) bridgeManager.reset().catch(() => {});
    },
    onCheckUpdates: () => {
      if (!updateChecker) return;
      updateChecker
        .checkNow()
        .then((res) => {
          if (!res || !Notification.isSupported()) return;
          const body = res.available && res.latestVersion
            ? `v${res.latestVersion} is available — downloading in the background`
            : res.networkError
              ? "Could not reach GitHub (offline)"
              : `You're up to date (v${res.currentVersion})`;
          try {
            new Notification({
              title: "YTM Desktop by Rika",
              body,
              icon: path.join(ASSETS_DIR, "icon.png"),
              silent: true,
            }).show();
          } catch (_) {}
        })
        .catch(() => {});
    },
    onQuit: () => {
      isQuitting = true;
      app.quit();
    },
  });

  powerMonitor.on("lock-screen", () => {
    if (settingsStore && settingsStore.get().pauseOnLockScreen && windowManager) {
      windowManager.sendToYtm(IPC.PLAYER_COMMAND, { type: "PAUSE" });
    }
  });
  powerMonitor.on("resume", () => {
    if (bridgeManager) bridgeManager.onSystemResume();
  });
  powerMonitor.on("unlock-screen", () => {
    if (bridgeManager) bridgeManager.onSystemResume();
  });
  osIntegration.initTray();
  osIntegration.applyLoginItem(initialSettings.startWithWindows, initialSettings.startMinimized);
  osIntegration.applyGlobalShortcuts(
    initialSettings.globalShortcuts,
    initialSettings.globalShortcutKeys
  );

  registerIpcHandlers(ytmSession);

  // Start bridge immediately in parallel with adblocker init, then load YouTube Music
  bridgeManager.syncSettings(initialSettings);
  bridgeManager.start();
  updateChecker.start();
  if (initialSettings.companionApi && initialSettings.companionApi.enabled) {
    companionApi.applyConfig(initialSettings.companionApi).catch(() => {});
  }
  // Don't let a slow or offline ad-filter download hold up the first page load.
  await Promise.race([
    adblocker.init(ytmSession, initialSettings.adblock),
    new Promise((resolve) => setTimeout(resolve, 6000)),
  ]);
  const deepTarget = initialDeepLinkUrl ? parseDeepLinkUrl(initialDeepLinkUrl) : null;
  initialDeepLinkUrl = null;
  let bootUrl = YTM_URL;
  if (deepTarget && deepTarget.url) {
    bootUrl = deepTarget.url;
  } else if (
    initialSettings.resumeLastTrack &&
    initialSettings.lastTrack &&
    initialSettings.lastTrack.videoId
  ) {
    const t = Math.max(0, Math.floor(Number(initialSettings.lastTrack.timeSec) || 0));
    bootUrl = t > 2
      ? `${YTM_URL}/watch?v=${initialSettings.lastTrack.videoId}&t=${t}`
      : `${YTM_URL}/watch?v=${initialSettings.lastTrack.videoId}`;
  }
  windowManager.loadYtm(bootUrl);
});

let quitHandled = false;
app.on("before-quit", (ev) => {
  isQuitting = true;
  persistLastTrackNow(true);
  if (quitHandled || !bridgeManager) return;
  ev.preventDefault();
  quitHandled = true;
  if (windowManager) windowManager.flushBounds();
  if (statsStore) statsStore.flush();
  if (updateChecker) updateChecker.stop();
  if (sleepTimer) sleepTimer.destroy();
  if (networkRecovery) networkRecovery.stop();
  if (playlistImporter) playlistImporter.cancel();
  if (osIntegration) osIntegration.destroy();
  Promise.allSettled([
    companionApi ? companionApi.stop() : Promise.resolve(),
    bridgeManager.stop(),
  ]).finally(() => {
    app.quit();
  });
});

app.on("window-all-closed", () => {
  isQuitting = true;
  app.quit();
});
