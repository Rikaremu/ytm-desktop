"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { isGoogleAuthUrl } = require("./session-hardening");

const DEFAULT_CACHE_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000; // 7 days

function createAdblocker({
  cachePath,
  cacheMaxAgeMs = DEFAULT_CACHE_MAX_AGE_MS,
  fetchFn = globalThis.fetch,
  now = Date.now,
  blockerClass = null,
}) {
  let blocker = null;
  let activeSession = null;
  let enabled = false;

  let initPromise = null;

  function fetchWithTimeout(url, opts = {}) {
    const signal = opts && opts.signal ? opts.signal : AbortSignal.timeout(12_000);
    return fetchFn(url, { ...opts, signal });
  }

  async function loadOrRefreshBlocker(ElectronBlocker) {
    fs.mkdirSync(path.dirname(cachePath), { recursive: true });
    let isStale = false;
    if (fs.existsSync(cachePath)) {
      try {
        const ageMs = now() - fs.statSync(cachePath).mtimeMs;
        isStale = ageMs > cacheMaxAgeMs;
      } catch (_) {}
    }

    if (isStale) {
      const tmp = `${cachePath}.tmp`;
      try {
        const fresh = await ElectronBlocker.fromPrebuiltAdsOnly(fetchWithTimeout);
        const serialized = fresh.serialize();
        await fs.promises.writeFile(tmp, serialized);
        await fs.promises.rename(tmp, cachePath);
        return fresh;
      } catch (_) {
        try {
          fs.rmSync(tmp, { force: true });
        } catch (__) {}
        // Offline or CDN timeout — fall back safely to the existing cached filter list
      }
    }

    return ElectronBlocker.fromPrebuiltAdsOnly(fetchWithTimeout, {
      path: cachePath,
      read: fs.promises.readFile,
      write: fs.promises.writeFile,
    });
  }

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
      const ElectronBlocker =
        blockerClass || require("@ghostery/adblocker-electron").ElectronBlocker;
      blocker = await loadOrRefreshBlocker(ElectronBlocker);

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
        try {
          return await origCosmetics(event, url, msg);
        } catch (_) {
          // YouTube enforces Trusted Types CSP which rejects inline cosmetic script injections
        }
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
