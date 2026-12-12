"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { isGoogleAuthUrl } = require("./session-hardening");

function createAdblocker({ cachePath }) {
  let blocker = null;
  let activeSession = null;
  let enabled = false;

  let initPromise = null;

  function init(ytmSession, initialEnabled) {
    // A retry (e.g. after the network comes back) must not race a still-running first attempt.
    if (!initPromise) {
      initPromise = doInit(ytmSession, initialEnabled).finally(() => {
        initPromise = null;
      });
    }
    return initPromise;
  }

  async function doInit(ytmSession, initialEnabled) {
    activeSession = ytmSession;
    enabled = Boolean(initialEnabled);
    try {
      const { ElectronBlocker } = require("@ghostery/adblocker-electron");
      fs.mkdirSync(path.dirname(cachePath), { recursive: true });
      blocker = await ElectronBlocker.fromPrebuiltAdsOnly(globalThis.fetch, {
        path: cachePath,
        read: fs.promises.readFile,
        write: fs.promises.writeFile,
      });

      // Never interfere with Google Sign-In / BotGuard requests or inject cosmetic filters on auth pages
      const origBeforeRequest = blocker.onBeforeRequest.bind(blocker);
      blocker.onBeforeRequest = (details, callback) => {
        if (
          isGoogleAuthUrl(details.url) ||
          isGoogleAuthUrl(details.referrer) ||
          (details.webContents && isGoogleAuthUrl(details.webContents.getURL()))
        ) {
          callback({});
          return;
        }
        origBeforeRequest(details, callback);
      };

      const origHeadersReceived = blocker.onHeadersReceived.bind(blocker);
      blocker.onHeadersReceived = (details, callback) => {
        if (isGoogleAuthUrl(details.url) || isGoogleAuthUrl(details.referrer)) {
          callback({});
          return;
        }
        origHeadersReceived(details, callback);
      };

      const origCosmetics = blocker.onInjectCosmeticFilters.bind(blocker);
      blocker.onInjectCosmeticFilters = async (event, url, msg) => {
        if (isGoogleAuthUrl(url)) return;
        return origCosmetics(event, url, msg);
      };

      if (enabled && activeSession) {
        blocker.enableBlockingInSession(activeSession);
      }
      return true;
    } catch (err) {
      console.warn("[adblocker] initialization skipped:", err && err.message ? err.message : err);
      blocker = null;
      return false;
    }
  }

  function setEnabled(nextEnabled) {
    const target = Boolean(nextEnabled);
    if (target === enabled) return;
    enabled = target;
    if (!blocker || !activeSession) return;
    try {
      if (enabled) {
        if (!blocker.isBlockingEnabled(activeSession)) {
          blocker.enableBlockingInSession(activeSession);
        }
      } else if (blocker.isBlockingEnabled(activeSession)) {
        blocker.disableBlockingInSession(activeSession);
      }
    } catch (err) {
      console.warn("[adblocker] toggle error:", err && err.message ? err.message : err);
    }
  }

  return {
    init,
    setEnabled,
    isReady: () => blocker !== null,
    isEnabled: () => enabled,
  };
}

module.exports = { createAdblocker };
