"use strict";

const path = require("node:path");
const { pathToFileURL } = require("node:url");
const { BrowserWindow, WebContentsView, screen } = require("electron");
const {
  YTM_URL,
  YTM_PARTITION,
  IPC,
  THEME_PRESETS,
  AD_COSMETIC_CSS,
} = require("../shared/constants");
const { pickYtmSettings } = require("../shared/settings-schema");
const { buildDynamicThemeCss } = require("../shared/theme-color-core");
const {
  DEFAULT_WIDTH,
  DEFAULT_HEIGHT,
  MIN_WIDTH,
  MIN_HEIGHT,
  clampZoomFactor,
  fitBoundsToWorkArea,
} = require("../shared/window-bounds-core");

const TITLEBAR_HEIGHT = 36;
const MINI_WIDTH = 360;
const MINI_HEIGHT = 116;
const MINI_HEIGHT_LYRICS = 142;

const SHELL_HTML_PATH = path.join(__dirname, "../renderer/shell/index.html");
const POPOVER_HTML_PATH = path.join(__dirname, "../renderer/popover/index.html");
const LYRICS_HTML_PATH = path.join(__dirname, "../renderer/lyrics/index.html");
const UI_URLS = Object.freeze({
  shell: pathToFileURL(SHELL_HTML_PATH).href,
  popover: pathToFileURL(POPOVER_HTML_PATH).href,
  lyrics: pathToFileURL(LYRICS_HTML_PATH).href,
});

function isExactYtmOrigin(rawUrl) {
  if (typeof rawUrl !== "string") return false;
  try {
    return new URL(rawUrl).origin === "https://music.youtube.com";
  } catch (_) {
    return false;
  }
}

function lockUiWebContents(wc, expectedUrl) {
  const normExpected = String(expectedUrl || "").toLowerCase();
  wc.setWindowOpenHandler(() => ({ action: "deny" }));
  wc.on("will-navigate", (ev, targetUrl) => {
    if (String(targetUrl || "").toLowerCase() !== normExpected) {
      ev.preventDefault();
    }
  });
  wc.on("will-redirect", (ev) => {
    ev.preventDefault();
  });
}

function buildUiTweaksCss(uiTweaks, dynamicPalette = null) {
  if (!uiTweaks || typeof uiTweaks !== "object") return "";
  const chunks = [];
  if (uiTweaks.hideVideo) {
    chunks.push(
      `ytmusic-player[player-ui-state="PLAYER_PAGE_OPEN"] #song-video,
       ytmusic-player #song-video .html5-video-container,
       ytmusic-player[is-mweb-player-bar-modernization-enabled] #song-video {
         opacity: 0 !important;
         pointer-events: none !important;
       }
       ytmusic-player #song-image {
         display: block !important;
         opacity: 1 !important;
         visibility: visible !important;
       }`
    );
  }
  if (uiTweaks.ambientMode) {
    const rawAccent = dynamicPalette && typeof dynamicPalette.accent === "string" ? dynamicPalette.accent.trim() : "";
    const glow = /^#[0-9a-fA-F]{6}$/.test(rawAccent) ? rawAccent : "#ff4458";
    chunks.push(
      `ytmusic-player-page {
         background: radial-gradient(circle at 30% 25%, ${glow}33 0%, transparent 58%), #030303 !important;
       }
       ytmusic-player #song-image img,
       ytmusic-player #song-video {
         box-shadow: 0 24px 90px ${glow}44 !important;
       }`
    );
  }
  if (uiTweaks.blurNavBar) {
    chunks.push(
      `ytmusic-nav-bar, #nav-bar-background.ytmusic-app-layout {
         background: rgba(10, 10, 14, 0.72) !important;
         backdrop-filter: blur(18px) saturate(145%) !important;
       }`
    );
  }
  if (uiTweaks.compactSidebar) {
    chunks.push(
      `ytmusic-app-layout {
         --ytmusic-guide-width: 72px !important;
       }
       ytmusic-guide-renderer #sections ytmusic-guide-section-renderer #items ytmusic-guide-entry-renderer .title {
         display: none !important;
       }
       ytmusic-guide-renderer #divider,
       ytmusic-guide-renderer ytmusic-guide-section-renderer:nth-of-type(n+2) {
         display: none !important;
       }`
    );
  }
  if (uiTweaks.hidePodcasts) {
    chunks.push(
      `ytmusic-chip-cloud-chip-renderer:has(a[href*="podcast"]),
       ytmusic-carousel-shelf-renderer:has(a[href*="podcast"]),
       ytmusic-shelf-renderer:has(a[href*="podcast"]) {
         display: none !important;
       }`
    );
  }
  if (uiTweaks.performanceMode) {
    chunks.push(
      `*, *::before, *::after {
         animation-duration: 0.001ms !important;
         animation-iteration-count: 1 !important;
         transition-duration: 0.001ms !important;
         backdrop-filter: none !important;
       }`
    );
  }
  if (uiTweaks.unobtrusivePlayer) {
    chunks.push(
      `ytmusic-player-bar {
         opacity: 0.34 !important;
         transition: opacity 0.2s ease !important;
       }
       ytmusic-player-bar:hover,
       ytmusic-player-bar:focus-within {
         opacity: 1 !important;
       }`
    );
  }
  return chunks.join("\n");
}

function createWindowManager({
  appIconPath,
  getSettings,
  isQuitting,
  shouldStartMinimized,
  onShow,
  onMiniChange,
  onBoundsChange,
  onZoomChange,
}) {
  let mainWindow = null;
  let ytmView = null;
  let popoverView = null;
  let lyricsView = null;
  let popoverOpen = false;
  let lyricsOpen = false;
  let miniMode = false;
  let savedNormalBounds = null;
  let savedMaximized = false;
  let boundsSaveTimer = null;
  let currentWindowTitle = "YTM Desktop by Rika";
  let currentZoomFactor = clampZoomFactor((getSettings() && getSettings().zoomFactor) ?? 1);

  let themeCssKey = null;
  let customCssKey = null;
  let adCssKey = null;
  let uiTweaksCssKey = null;
  let latestDynamicPalette = null;
  let styleApplyQueue = Promise.resolve();

  function captureNormalBounds() {
    if (!mainWindow || mainWindow.isDestroyed() || miniMode) return null;
    const b = mainWindow.getNormalBounds();
    return {
      width: b.width,
      height: b.height,
      x: b.x,
      y: b.y,
      maximized: mainWindow.isMaximized(),
    };
  }

  function flushBounds() {
    if (boundsSaveTimer) {
      clearTimeout(boundsSaveTimer);
      boundsSaveTimer = null;
    }
    const next = captureNormalBounds();
    if (next && typeof onBoundsChange === "function") {
      onBoundsChange(next);
    }
  }

  function scheduleBoundsSave() {
    if (miniMode || typeof onBoundsChange !== "function") return;
    if (boundsSaveTimer) clearTimeout(boundsSaveTimer);
    boundsSaveTimer = setTimeout(() => {
      boundsSaveTimer = null;
      flushBounds();
    }, 400);
  }

  function applyZoomFactor(nextZoom, persist = true) {
    const clamped = clampZoomFactor(nextZoom);
    currentZoomFactor = clamped;
    if (ytmView && !ytmView.webContents.isDestroyed()) {
      try {
        ytmView.webContents.setZoomFactor(clamped);
      } catch (_) {}
    }
    if (persist && typeof onZoomChange === "function") {
      onZoomChange(clamped);
    }
    return clamped;
  }

  function toggleFullscreen() {
    if (!mainWindow || mainWindow.isDestroyed()) return false;
    if (miniMode) toggleMiniMode();
    const next = !mainWindow.isFullScreen();
    mainWindow.setFullScreen(next);
    layoutViews();
    return next;
  }

  function handleWindowShortcuts(ev, input) {
    if (!input || input.type !== "keyDown") return;
    if (input.key === "F11" && !input.control && !input.meta && !input.alt && !input.shift) {
      ev.preventDefault();
      toggleFullscreen();
      return;
    }
    if (input.alt) return;
    if (!input.control && !input.meta) return;
    if (input.key === "=" || input.key === "+") {
      ev.preventDefault();
      applyZoomFactor(currentZoomFactor + 0.1, true);
    } else if (input.key === "-" || input.key === "_") {
      ev.preventDefault();
      applyZoomFactor(currentZoomFactor - 0.1, true);
    } else if (input.key === "0") {
      ev.preventDefault();
      applyZoomFactor(1, true);
    }
  }

  function setWindowTitle(nextTitle) {
    const clean = typeof nextTitle === "string" && nextTitle ? nextTitle : "YTM Desktop by Rika";
    if (clean === currentWindowTitle) return;
    currentWindowTitle = clean;
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.setTitle(clean);
    }
  }

  function currentMiniHeight() {
    const s = getSettings();
    return s && s.miniPlayerLyrics ? MINI_HEIGHT_LYRICS : MINI_HEIGHT;
  }

  function syncMiniSize() {
    if (!miniMode || !mainWindow || mainWindow.isDestroyed()) return;
    const h = currentMiniHeight();
    const b = mainWindow.getBounds();
    if (b.height !== h) {
      mainWindow.setMinimumSize(MINI_WIDTH, h);
      mainWindow.setBounds({ x: b.x, y: b.y, width: MINI_WIDTH, height: h });
    }
  }

  function emitModeChanged() {
    if (!mainWindow || mainWindow.isDestroyed()) return;
    const payload = {
      miniMode,
      popoverOpen,
      lyricsOpen,
      maximized: mainWindow.isMaximized(),
    };
    mainWindow.webContents.send(IPC.MODE_CHANGED, payload);
    if (lyricsView && !lyricsView.webContents.isDestroyed()) {
      lyricsView.webContents.send(IPC.MODE_CHANGED, payload);
    }
  }

  const lastViewBounds = new WeakMap();

  function setBoundsIfChanged(view, b) {
    if (!view) return;
    const prev = lastViewBounds.get(view);
    if (prev && prev.x === b.x && prev.y === b.y && prev.width === b.width && prev.height === b.height) {
      return;
    }
    lastViewBounds.set(view, b);
    view.setBounds(b);
  }

  function layoutViews() {
    if (!mainWindow || mainWindow.isDestroyed() || !ytmView) return;
    const [width, height] = mainWindow.getContentSize();
    const contentH = Math.max(0, height - TITLEBAR_HEIGHT);
    if (miniMode) {
      setBoundsIfChanged(ytmView, { x: 0, y: 0, width: 0, height: 0 });
      if (lyricsView) {
        lyricsView.setVisible(false);
        setBoundsIfChanged(lyricsView, { x: 0, y: 0, width: 0, height: 0 });
      }
      if (popoverView) popoverView.setVisible(false);
      return;
    }

    // Keep ytmView at full window width so toggling Lyrics never triggers a heavy YTM page reflow
    setBoundsIfChanged(ytmView, { x: 0, y: TITLEBAR_HEIGHT, width: Math.max(0, width), height: contentH });

    if (lyricsView) {
      if (lyricsOpen) {
        const lyricsW = Math.min(350, Math.max(260, Math.floor(width * 0.32)));
        setBoundsIfChanged(lyricsView, {
          x: Math.max(0, width - lyricsW),
          y: TITLEBAR_HEIGHT,
          width: lyricsW,
          height: contentH,
        });
      }
      lyricsView.setVisible(lyricsOpen);
    }

    if (popoverView) {
      if (popoverOpen) {
        const popW = Math.min(368, Math.max(280, width - 16));
        const popH = Math.min(540, Math.max(260, contentH - 16));
        setBoundsIfChanged(popoverView, {
          x: Math.max(8, width - popW - 8),
          y: TITLEBAR_HEIGHT + 6,
          width: popW,
          height: popH,
        });
      }
      popoverView.setVisible(popoverOpen);
    }
  }

  function closePopover() {
    if (!popoverOpen || !mainWindow || mainWindow.isDestroyed() || !popoverView) return;
    popoverOpen = false;
    popoverView.setVisible(false);
    emitModeChanged();
  }

  function togglePopover() {
    if (!mainWindow || mainWindow.isDestroyed() || !popoverView || miniMode) return;
    if (popoverOpen) {
      closePopover();
      return;
    }
    popoverOpen = true;
    layoutViews();
    popoverView.webContents.focus();
    emitModeChanged();
  }

  function toggleLyrics() {
    if (!mainWindow || mainWindow.isDestroyed() || !lyricsView || miniMode) return false;
    closePopover();
    lyricsOpen = !lyricsOpen;
    layoutViews();
    emitModeChanged();
    return lyricsOpen;
  }

  function toggleMiniMode() {
    if (!mainWindow || mainWindow.isDestroyed()) return;
    closePopover();
    if (!miniMode) {
      if (lyricsView) lyricsView.setVisible(false);
      savedMaximized = mainWindow.isMaximized();
      savedNormalBounds = mainWindow.getNormalBounds();
      if (savedMaximized) mainWindow.unmaximize();
      miniMode = true;
      const miniH = currentMiniHeight();
      mainWindow.setMinimumSize(MINI_WIDTH, miniH);
      mainWindow.setBounds({
        x: savedNormalBounds.x + Math.max(0, savedNormalBounds.width - MINI_WIDTH),
        y: savedNormalBounds.y,
        width: MINI_WIDTH,
        height: miniH,
      });
      mainWindow.setResizable(false);
      mainWindow.setAlwaysOnTop(true, "floating");
    } else {
      miniMode = false;
      mainWindow.setAlwaysOnTop(false);
      mainWindow.setResizable(true);
      mainWindow.setMinimumSize(780, 520);
      if (savedNormalBounds) {
        mainWindow.setBounds(savedNormalBounds);
      } else {
        mainWindow.setSize(1240, 820);
      }
      if (savedMaximized) {
        mainWindow.maximize();
      }
    }
    layoutViews();
    emitModeChanged();
    if (typeof onMiniChange === "function") onMiniChange(miniMode);
  }

  function applyStyles(settings, dynamicPalette = undefined) {
    const run = async () => {
      if (dynamicPalette !== undefined) {
        latestDynamicPalette = dynamicPalette;
      }
      const isDynamic = settings && settings.theme === "dynamic";
      const accentPayload =
        isDynamic && latestDynamicPalette
          ? { accent: latestDynamicPalette.accent, bg: latestDynamicPalette.bg }
          : { accent: null, bg: null };
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send(IPC.THEME_ACCENT_CHANGED, accentPayload);
      }
      if (lyricsView && !lyricsView.webContents.isDestroyed()) {
        lyricsView.webContents.send(IPC.THEME_ACCENT_CHANGED, accentPayload);
      }

      if (!ytmView || ytmView.webContents.isDestroyed()) return;
      const wc = ytmView.webContents;
      const url = wc.getURL() || "";
      if (!isExactYtmOrigin(url)) return;

      try {
        if (themeCssKey) {
          await wc.removeInsertedCSS(themeCssKey).catch(() => {});
          themeCssKey = null;
        }
        if (isDynamic) {
          const dynCss = buildDynamicThemeCss(latestDynamicPalette);
          if (dynCss) themeCssKey = await wc.insertCSS(dynCss);
        } else {
          const preset = THEME_PRESETS[settings.theme] || THEME_PRESETS.default;
          if (preset && preset.css) {
            themeCssKey = await wc.insertCSS(preset.css);
          }
        }

        if (customCssKey) {
          await wc.removeInsertedCSS(customCssKey).catch(() => {});
          customCssKey = null;
        }
        if (settings.customCss && settings.customCss.trim()) {
          customCssKey = await wc.insertCSS(settings.customCss);
        }

        if (adCssKey) {
          await wc.removeInsertedCSS(adCssKey).catch(() => {});
          adCssKey = null;
        }
        if (settings.adblock) {
          adCssKey = await wc.insertCSS(AD_COSMETIC_CSS);
        }

        if (uiTweaksCssKey) {
          await wc.removeInsertedCSS(uiTweaksCssKey).catch(() => {});
          uiTweaksCssKey = null;
        }
        const tweaksCss = buildUiTweaksCss(settings.uiTweaks, latestDynamicPalette);
        if (tweaksCss) {
          uiTweaksCssKey = await wc.insertCSS(tweaksCss);
        }
      } catch (_) {}
    };
    styleApplyQueue = styleApplyQueue.then(run, run);
    return styleApplyQueue;
  }

  function create() {
    const initialSettings = getSettings() || {};
    currentZoomFactor = clampZoomFactor(initialSettings.zoomFactor ?? 1);
    let initialBounds = {
      width: DEFAULT_WIDTH,
      height: DEFAULT_HEIGHT,
      x: null,
      y: null,
      maximized: false,
    };
    if (initialSettings.windowBounds) {
      try {
        const probe = {
          x: initialSettings.windowBounds.x ?? 0,
          y: initialSettings.windowBounds.y ?? 0,
          width: initialSettings.windowBounds.width || DEFAULT_WIDTH,
          height: initialSettings.windowBounds.height || DEFAULT_HEIGHT,
        };
        const disp = screen.getDisplayMatching(probe) || screen.getPrimaryDisplay();
        initialBounds = fitBoundsToWorkArea(initialSettings.windowBounds, disp && disp.workArea);
      } catch (_) {}
    }

    const winOpts = {
      width: initialBounds.width,
      height: initialBounds.height,
      minWidth: MIN_WIDTH,
      minHeight: MIN_HEIGHT,
      frame: false,
      show: false,
      title: "YTM Desktop by Rika",
      icon: appIconPath,
      backgroundColor: "#030303",
      webPreferences: {
        preload: path.join(__dirname, "../preload/shell-preload.js"),
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: false,
        backgroundThrottling: false,
      },
    };
    if (initialBounds.x !== null && initialBounds.y !== null) {
      winOpts.x = initialBounds.x;
      winOpts.y = initialBounds.y;
    }

    mainWindow = new BrowserWindow(winOpts);
    lockUiWebContents(mainWindow.webContents, UI_URLS.shell);

    ytmView = new WebContentsView({
      webPreferences: {
        partition: YTM_PARTITION,
        preload: path.join(__dirname, "../preload/ytm-preload.js"),
        additionalArguments: [`--ytm-adblock=${getSettings().adblock ? "1" : "0"}`],
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: false,
        backgroundThrottling: false,
      },
    });
    ytmView.setBackgroundColor("#030303");
    mainWindow.contentView.addChildView(ytmView);

    lyricsView = new WebContentsView({
      webPreferences: {
        preload: path.join(__dirname, "../preload/lyrics-preload.js"),
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: false,
      },
    });
    lyricsView.setBackgroundColor("#0a0a0a");
    lyricsView.setVisible(false);
    lockUiWebContents(lyricsView.webContents, UI_URLS.lyrics);
    mainWindow.contentView.addChildView(lyricsView);

    popoverView = new WebContentsView({
      webPreferences: {
        preload: path.join(__dirname, "../preload/popover-preload.js"),
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: false,
      },
    });
    popoverView.setBackgroundColor("#00000000");
    popoverView.setVisible(false);
    lockUiWebContents(popoverView.webContents, UI_URLS.popover);
    mainWindow.contentView.addChildView(popoverView);

    mainWindow.loadFile(SHELL_HTML_PATH);
    popoverView.webContents.loadFile(POPOVER_HTML_PATH);
    lyricsView.webContents.loadFile(LYRICS_HTML_PATH);

    mainWindow.on("resize", () => {
      layoutViews();
      scheduleBoundsSave();
    });
    mainWindow.on("move", scheduleBoundsSave);
    mainWindow.on("maximize", () => {
      layoutViews();
      emitModeChanged();
      scheduleBoundsSave();
    });
    mainWindow.on("unmaximize", () => {
      layoutViews();
      emitModeChanged();
      scheduleBoundsSave();
    });

    mainWindow.on("close", (ev) => {
      flushBounds();
      const settings = getSettings();
      if (!isQuitting() && settings.closeToTray) {
        ev.preventDefault();
        closePopover();
        mainWindow.hide();
      }
    });

    mainWindow.once("ready-to-show", () => {
      if (initialBounds.maximized) {
        mainWindow.maximize();
      }
      layoutViews();
      const hidden = typeof shouldStartMinimized === "function" && shouldStartMinimized();
      if (!hidden) {
        mainWindow.show();
        if (typeof onShow === "function") onShow();
      }
    });

    mainWindow.on("show", () => {
      layoutViews();
      if (typeof onShow === "function") onShow();
    });

    mainWindow.on("restore", () => {
      layoutViews();
      if (typeof onShow === "function") onShow();
    });

    // Clicking back into YouTube Music dismisses the floating popover cleanly
    ytmView.webContents.on("focus", () => {
      if (popoverOpen) closePopover();
    });
    lyricsView.webContents.on("focus", () => {
      if (popoverOpen) closePopover();
    });
    popoverView.webContents.on("before-input-event", (_ev, input) => {
      if (input.type === "keyDown" && input.key === "Escape") {
        closePopover();
      }
    });

    mainWindow.webContents.on("before-input-event", handleWindowShortcuts);
    ytmView.webContents.on("before-input-event", handleWindowShortcuts);
    // YouTube Music attaches a beforeunload prompt while audio is playing, which silently aborts
    // programmatic navigation (Home button, URL open, Playlist Importer, reload, deep links, quit).
    ytmView.webContents.on("will-prevent-unload", (ev) => {
      ev.preventDefault();
    });
    ytmView.webContents.on("dom-ready", () => {
      applyZoomFactor(currentZoomFactor, false);
    });

    ytmView.webContents.on("did-finish-load", () => {
      const s = getSettings();
      applyZoomFactor(s.zoomFactor ?? currentZoomFactor, false);
      applyStyles(s);
      ytmView.webContents.send(IPC.YTM_SETTINGS_CHANGED, pickYtmSettings(s));
    });

    return { mainWindow, ytmView, popoverView, lyricsView };
  }

  function loadYtm(url = YTM_URL) {
    if (ytmView && !ytmView.webContents.isDestroyed()) {
      return ytmView.webContents.loadURL(url).catch(() => {});
    }
    return Promise.resolve();
  }

  function focusYtm() {
    if (ytmView && !ytmView.webContents.isDestroyed()) {
      ytmView.webContents.focus();
    }
  }

  // Used by offline recovery: after a failed load the view sits on an error page, so reloading
  // it would just re-render the error. Navigate to the URL that actually failed instead.
  function reloadYtm(failedUrl) {
    if (!ytmView || ytmView.webContents.isDestroyed()) return;
    const wc = ytmView.webContents;
    if (isExactYtmOrigin(wc.getURL())) {
      wc.reload();
    } else {
      wc.loadURL(typeof failedUrl === "string" && failedUrl ? failedUrl : YTM_URL).catch(() => {});
    }
  }

  function showAndFocus() {
    if (!mainWindow || mainWindow.isDestroyed()) return;
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.show();
    mainWindow.focus();
  }

  function handleWindowAction(action) {
    if (!mainWindow || mainWindow.isDestroyed()) return;
    if (action === "minimize") mainWindow.minimize();
    else if (action === "maximize") {
      if (miniMode) toggleMiniMode();
      else if (mainWindow.isMaximized()) mainWindow.unmaximize();
      else mainWindow.maximize();
    } else if (action === "close") mainWindow.close();
  }

  function handleNavAction(dir) {
    if (!ytmView || ytmView.webContents.isDestroyed()) return;
    const nav = ytmView.webContents.navigationHistory;
    if (dir === "back" && nav.canGoBack()) nav.goBack();
    else if (dir === "forward" && nav.canGoForward()) nav.goForward();
    else if (dir === "reload") ytmView.webContents.reload();
  }

  function sendToShell(channel, payload) {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send(channel, payload);
    }
  }

  function sendToPopover(channel, payload) {
    if (popoverView && !popoverView.webContents.isDestroyed()) {
      popoverView.webContents.send(channel, payload);
    }
  }

  function broadcastToUi(channel, payload) {
    sendToShell(channel, payload);
    sendToPopover(channel, payload);
  }

  function sendToYtm(channel, payload) {
    if (ytmView && !ytmView.webContents.isDestroyed()) {
      ytmView.webContents.send(channel, payload);
    }
  }

  // Native Chromium Picture-in-Picture via userGesture=true so titlebar clicks satisfy
  // Chromium's transient user-activation requirement inside the separate YTM WebContentsView.
  async function togglePictureInPicture() {
    if (!ytmView || ytmView.webContents.isDestroyed()) return { ok: false, reason: "no-view" };
    const script = `(async () => {
      if (document.pictureInPictureElement) {
        await document.exitPictureInPicture();
        return { ok: true, active: false };
      }
      const preferred = document.querySelectorAll("#movie_player video, ytmusic-player video, video.html5-main-video");
      let v = null;
      for (const el of preferred) { if (!el.paused && el.readyState > 0) { v = el; break; } }
      if (!v) for (const el of preferred) { if (el.currentSrc || el.readyState > 0) { v = el; break; } }
      if (!v) v = document.querySelector("video");
      if (!v || !v.currentSrc) return { ok: false, reason: "no-media" };
      if (!v.videoWidth || !v.videoHeight) return { ok: false, reason: "audio-only" };
      try { v.disablePictureInPicture = false; } catch (_) {}
      await v.requestPictureInPicture();
      return { ok: true, active: true };
    })()`;
    try {
      const res = await ytmView.webContents.executeJavaScript(script, true);
      if (res && res.ok && mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send(IPC.PIP_STATE, { active: Boolean(res.active) });
      }
      if (res && !res.ok) {
        const text =
          res.reason === "audio-only"
            ? "No video stream — switch track to Video mode for PiP"
            : "Play a video first to use Picture-in-Picture";
        sendToYtm(IPC.PLAYER_COMMAND, { type: "SHOW_TOAST", text });
      }
      return res || { ok: false };
    } catch (_) {
      sendToYtm(IPC.PLAYER_COMMAND, {
        type: "SHOW_TOAST",
        text: "Picture-in-Picture unavailable for this track",
      });
      return { ok: false, reason: "error" };
    }
  }

  return {
    create,
    loadYtm,
    focusYtm,
    reloadYtm,
    showAndFocus,
    toggleMiniMode,
    toggleFullscreen,
    togglePictureInPicture,
    syncMiniSize,
    togglePopover,
    toggleLyrics,
    closePopover,
    handleWindowAction,
    handleNavAction,
    applyStyles,
    applyZoomFactor,
    setWindowTitle,
    flushBounds,
    broadcastToUi,
    sendToShell,
    sendToPopover,
    sendToYtm,
    sendToLyrics: (channel, payload) => {
      if (lyricsView && !lyricsView.webContents.isDestroyed()) {
        lyricsView.webContents.send(channel, payload);
      }
    },
    getUiUrls: () => UI_URLS,
    isMiniMode: () => miniMode,
    isLyricsOpen: () => lyricsOpen,
    getMainWindow: () => mainWindow,
    getYtmView: () => ytmView,
    getPopoverView: () => popoverView,
    getLyricsView: () => lyricsView,
  };
}

module.exports = { createWindowManager, buildUiTweaksCss };
