"use strict";

const path = require("node:path");
const { Tray, Menu, Notification, globalShortcut, nativeImage } = require("electron");
const { normalizeHotkeys } = require("../shared/hotkeys-core");

function createOsIntegration({
  app,
  assetsDir,
  getMainWindow,
  getSettings,
  isMiniMode,
  onPlayerCommand,
  onToggleShow,
  onToggleMini,
  onToggleLyrics,
  onAbLoopCmd,
  onToggleRpc,
  onCopySongLink,
  onResetRpc,
  onCheckUpdates,
  onQuit,
}) {
  let tray = null;
  let lastState = null;
  let lastNotifiedKey = "";
  let lastThumbarPlaying = null;
  let lastTraySig = "";
  let thumbarTimers = [];
  let registeredHotkeys = [];

  const iconApp = nativeImage.createFromPath(path.join(assetsDir, "icon.png"));
  const iconPrev = nativeImage.createFromPath(path.join(assetsDir, "thumbar", "prev.png"));
  const iconPlay = nativeImage.createFromPath(path.join(assetsDir, "thumbar", "play.png"));
  const iconPause = nativeImage.createFromPath(path.join(assetsDir, "thumbar", "pause.png"));
  const iconNext = nativeImage.createFromPath(path.join(assetsDir, "thumbar", "next.png"));

  function clearThumbarTimers() {
    for (const t of thumbarTimers) clearTimeout(t);
    thumbarTimers = [];
  }

  function setThumbarNow() {
    const win = getMainWindow();
    if (!win || win.isDestroyed() || process.platform !== "win32") return false;
    const isPlaying = Boolean(lastState && !lastState.paused);
    lastThumbarPlaying = isPlaying;
    try {
      return Boolean(
        win.setThumbarButtons([
          {
            tooltip: "Previous Track",
            icon: iconPrev,
            click: () => onPlayerCommand({ type: "PREV" }),
          },
          {
            tooltip: isPlaying ? "Pause" : "Play",
            icon: isPlaying ? iconPause : iconPlay,
            click: () => onPlayerCommand({ type: "PLAYPAUSE" }),
          },
          {
            tooltip: "Next Track",
            icon: iconNext,
            click: () => onPlayerCommand({ type: "NEXT" }),
          },
        ])
      );
    } catch (_) {
      return false;
    }
  }

  // Windows creates the taskbar thumbnail toolbar asynchronously after show/restore
  function applyThumbar(retry = false) {
    const ok = setThumbarNow();
    if (retry || !ok) {
      clearThumbarTimers();
      for (const delayMs of [250, 800]) {
        thumbarTimers.push(setTimeout(() => setThumbarNow(), delayMs));
      }
    }
  }

  function computeTraySignature(settings) {
    const title = (lastState && lastState.title) || "";
    const artist = (lastState && lastState.artist) || "";
    const paused = Boolean(!lastState || lastState.paused);
    const hasLink = Boolean(lastState && lastState.videoId);
    const rpcOn = Boolean(settings && settings.rpcEnabled);
    const mini = Boolean(typeof isMiniMode === "function" && isMiniMode());
    return `${title}\0${artist}\0${paused ? 1 : 0}\0${hasLink ? 1 : 0}\0${rpcOn ? 1 : 0}\0${mini ? 1 : 0}`;
  }

  function rebuildTrayMenu(force = true) {
    if (!tray) return;
    const settings = getSettings();
    const sig = computeTraySignature(settings);
    if (!force && sig === lastTraySig) return;
    lastTraySig = sig;

    const isPlaying = Boolean(lastState && !lastState.paused);
    const hasLink = Boolean(lastState && lastState.videoId);
    const nowPlaying = lastState && lastState.title
      ? `${lastState.title}${lastState.artist ? " — " + lastState.artist : ""}`.slice(0, 56)
      : "Not playing";

    const menu = Menu.buildFromTemplate([
      { label: nowPlaying, enabled: false },
      { type: "separator" },
      { label: isPlaying ? "Pause" : "Play", click: () => onPlayerCommand({ type: "PLAYPAUSE" }) },
      { label: "Next Track", click: () => onPlayerCommand({ type: "NEXT" }) },
      { label: "Previous Track", click: () => onPlayerCommand({ type: "PREV" }) },
      {
        label: "Copy Song Link",
        enabled: hasLink,
        click: () => {
          if (typeof onCopySongLink === "function" && lastState) onCopySongLink(lastState);
        },
      },
      { type: "separator" },
      { label: "Show / Hide Window", click: onToggleShow },
      {
        label: isMiniMode() ? "Exit Mini-Player" : "Mini-Player",
        click: onToggleMini,
      },
      {
        label: "Discord Rich Presence",
        type: "checkbox",
        checked: Boolean(settings.rpcEnabled),
        click: () => onToggleRpc(),
      },
      {
        label: "Reset Discord RPC",
        click: () => {
          if (typeof onResetRpc === "function") onResetRpc();
        },
      },
      {
        label: "Check for Updates",
        click: () => {
          if (typeof onCheckUpdates === "function") onCheckUpdates();
        },
      },
      { type: "separator" },
      { label: "Quit YTM Desktop by Rika", click: onQuit },
    ]);
    tray.setContextMenu(menu);
    tray.setToolTip(
      lastState && lastState.title
        ? `YTM Desktop by Rika — ${lastState.title}`
        : "YTM Desktop by Rika"
    );
  }

  function initTray() {
    if (tray) return;
    const trayIcon =
      process.platform === "win32"
        ? path.join(assetsDir, "icon.ico")
        : iconApp.resize({ width: 16, height: 16 });
    tray = new Tray(trayIcon);
    tray.on("click", onToggleShow);
    rebuildTrayMenu(true);
  }

  function updatePlaybackState(state) {
    lastState = state && state.type === "STATE" ? state : null;
    const isPlaying = Boolean(lastState && !lastState.paused);
    if (isPlaying !== lastThumbarPlaying) {
      applyThumbar();
    }
    rebuildTrayMenu(false);
  }

  function showTrackNotification(state) {
    if (!state || state.type !== "STATE" || state.paused || !state.title) return;
    const settings = getSettings();
    if (!settings || !settings.trackNotifications) return;
    const key = `${state.videoId || ""}::${state.title}::${state.artist || ""}`;
    if (key === lastNotifiedKey) return;
    lastNotifiedKey = key;

    const win = getMainWindow();
    if (win && !win.isDestroyed() && win.isVisible() && !win.isMinimized() && win.isFocused()) {
      return;
    }
    try {
      if (!Notification.isSupported()) return;
      const n = new Notification({
        title: String(state.title).slice(0, 120),
        body: String(state.artist || "YouTube Music").slice(0, 120),
        icon: path.join(assetsDir, "icon.png"),
        silent: true,
      });
      n.on("click", () => {
        if (win && !win.isDestroyed()) {
          if (win.isMinimized()) win.restore();
          win.show();
          win.focus();
        }
      });
      n.show();
    } catch (_) {}
  }

  function unregisterHotkeys() {
    for (const acc of registeredHotkeys) {
      try {
        globalShortcut.unregister(acc);
      } catch (_) {}
    }
    registeredHotkeys = [];
  }

  function applyGlobalShortcuts(enabled, customKeys) {
    unregisterHotkeys();
    if (!enabled) return;
    const keys = normalizeHotkeys(customKeys);
    const bindings = [
      { accelerator: keys.playPause, fn: () => onPlayerCommand({ type: "PLAYPAUSE" }) },
      { accelerator: keys.next, fn: () => onPlayerCommand({ type: "NEXT" }) },
      { accelerator: keys.prev, fn: () => onPlayerCommand({ type: "PREV" }) },
      { accelerator: keys.volUp, fn: () => onPlayerCommand({ type: "VOLUME_DELTA", delta: 1 }) },
      { accelerator: keys.volDown, fn: () => onPlayerCommand({ type: "VOLUME_DELTA", delta: -1 }) },
      { accelerator: keys.mute, fn: () => onPlayerCommand({ type: "MUTE_TOGGLE" }) },
      { accelerator: keys.like, fn: () => onPlayerCommand({ type: "LIKE" }) },
      { accelerator: keys.dislike, fn: () => onPlayerCommand({ type: "DISLIKE" }) },
      { accelerator: keys.seekBack, fn: () => onPlayerCommand({ type: "SEEK_DELTA", delta: -10 }) },
      { accelerator: keys.seekForward, fn: () => onPlayerCommand({ type: "SEEK_DELTA", delta: 10 }) },
      { accelerator: keys.toggleMini, fn: () => onToggleMini && onToggleMini() },
      { accelerator: keys.toggleLyrics, fn: () => onToggleLyrics && onToggleLyrics() },
      { accelerator: keys.abSetA, fn: () => onAbLoopCmd && onAbLoopCmd({ action: "setA" }) },
      { accelerator: keys.abSetB, fn: () => onAbLoopCmd && onAbLoopCmd({ action: "setB" }) },
    ];
    const seen = new Set();
    for (const { accelerator, fn } of bindings) {
      if (!accelerator || seen.has(accelerator)) continue;
      seen.add(accelerator);
      try {
        if (globalShortcut.register(accelerator, fn)) {
          registeredHotkeys.push(accelerator);
        }
      } catch (_) {}
    }
  }

  function applyLoginItem(startWithWindows, startMinimized = false) {
    try {
      if (!app.isPackaged) return;
      app.setLoginItemSettings({
        openAtLogin: Boolean(startWithWindows),
        args: startWithWindows && startMinimized ? ["--hidden"] : [],
      });
    } catch (_) {}
  }

  function destroy() {
    clearThumbarTimers();
    unregisterHotkeys();
    if (tray) {
      tray.destroy();
      tray = null;
    }
  }

  return {
    initTray,
    applyThumbar,
    rebuildTrayMenu,
    updatePlaybackState,
    showTrackNotification,
    applyGlobalShortcuts,
    applyLoginItem,
    destroy,
  };
}

module.exports = { createOsIntegration };
