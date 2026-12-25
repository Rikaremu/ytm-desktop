"use strict";

const { GOOGLE_AUTH_HOSTS } = require("../shared/constants");

const AUTH_HOST_SET = new Set(GOOGLE_AUTH_HOSTS);
const FIREFOX_AUTH_UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:136.0) Gecko/20100101 Firefox/136.0";

// Restrict header rewriting strictly to Google auth endpoints. Spoofing or stripping Electron
// from the User-Agent on music.youtube.com / googleapis.com triggers YouTube SABR stream
// protection rejections (ump.spsrejectfailure -> "Something went wrong") ~30-45s into playback.
const AUTH_HEADER_URL_FILTERS = Object.freeze([
  ...GOOGLE_AUTH_HOSTS.map((host) => `https://${host}/*`),
  "https://www.youtube.com/signin*",
  "https://music.youtube.com/signin*",
]);

const ALLOWED_YTM_NAV_HOSTS = new Set([
  "music.youtube.com",
  "www.youtube.com",
  "m.youtube.com",
  "youtube.com",
  "youtu.be",
  "www.google.com",
  "policies.google.com",
  "support.google.com",
  ...GOOGLE_AUTH_HOSTS,
]);

const ALLOWED_YTM_PERMISSIONS = new Set([
  "mediaKeySystem",
  "fullscreen",
  "clipboard-sanitized-write",
]);

function isGoogleAuthUrl(rawUrl) {
  if (!rawUrl || typeof rawUrl !== "string") return false;
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== "https:") return false;
    const host = parsed.hostname.toLowerCase();
    if (AUTH_HOST_SET.has(host)) return true;
    if (host.startsWith("accounts.google.")) return true;
    if (
      (host === "www.youtube.com" || host === "music.youtube.com") &&
      parsed.pathname.toLowerCase().startsWith("/signin")
    ) {
      return true;
    }
    return false;
  } catch (_) {
    return false;
  }
}

function sanitizeRequestHeadersForUrl(rawUrl, headers) {
  const out = { ...headers };
  if (!isGoogleAuthUrl(rawUrl)) {
    return out;
  }

  let hasUaKey = false;
  for (const key of Object.keys(out)) {
    const lower = key.toLowerCase();
    if (lower === "user-agent") {
      out[key] = FIREFOX_AUTH_UA;
      hasUaKey = true;
    } else if (lower.startsWith("sec-ch-ua")) {
      // Firefox never sends Chromium Client Hints; strip all sec-ch-ua* on Google auth hosts
      delete out[key];
    }
  }
  if (!hasUaKey) {
    out["User-Agent"] = FIREFOX_AUTH_UA;
  }
  return out;
}

function classifyWindowOpenUrl(rawUrl) {
  if (!rawUrl || typeof rawUrl !== "string") return "deny";
  let parsed;
  try {
    parsed = new URL(rawUrl);
  } catch (_) {
    return "deny";
  }
  if (parsed.protocol !== "https:") {
    return "deny";
  }
  const host = parsed.hostname.toLowerCase();
  if (AUTH_HOST_SET.has(host) || host.startsWith("accounts.google.")) {
    return "auth";
  }
  return "external";
}

function isAllowedNavigationUrl(rawUrl) {
  if (!rawUrl || typeof rawUrl !== "string") return false;
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== "https:") return false;
    const host = parsed.hostname.toLowerCase();
    if (ALLOWED_YTM_NAV_HOSTS.has(host)) return true;
    if (host.startsWith("accounts.google.")) return true;
    return false;
  } catch (_) {
    return false;
  }
}

function isAllowedYtmPermission(permission, originUrl) {
  if (!ALLOWED_YTM_PERMISSIONS.has(permission)) return false;
  if (typeof originUrl !== "string") return false;
  try {
    const u = new URL(originUrl);
    return (
      u.protocol === "https:" &&
      (u.hostname === "music.youtube.com" || u.hostname === "www.youtube.com")
    );
  } catch (_) {
    return false;
  }
}

function applyDefaultSessionHardening(defaultSession) {
  if (!defaultSession) return;
  if (typeof defaultSession.setPermissionRequestHandler === "function") {
    defaultSession.setPermissionRequestHandler((_wc, _perm, callback) => callback(false));
  }
  if (typeof defaultSession.setPermissionCheckHandler === "function") {
    defaultSession.setPermissionCheckHandler(() => false);
  }
}

function applySessionHardening(ytmSession, ytmWebContents, { openExternal }) {
  ytmSession.webRequest.onBeforeSendHeaders(
    { urls: [...AUTH_HEADER_URL_FILTERS] },
    (details, callback) => {
      callback({
        requestHeaders: sanitizeRequestHeadersForUrl(details.url, details.requestHeaders),
      });
    }
  );

  // Deny all browser permissions by default (camera, mic, geolocation, clipboard-read, HID/USB/serial)
  // except Widevine EME (mediaKeySystem), fullscreen, and sanitized clipboard write on YouTube origins.
  if (typeof ytmSession.setPermissionRequestHandler === "function") {
    ytmSession.setPermissionRequestHandler((wc, permission, callback, details) => {
      const origin = (details && details.requestingUrl) || (wc && !wc.isDestroyed() ? wc.getURL() : "");
      callback(isAllowedYtmPermission(permission, origin));
    });
  }
  if (typeof ytmSession.setPermissionCheckHandler === "function") {
    ytmSession.setPermissionCheckHandler((_wc, permission, requestingOrigin) =>
      isAllowedYtmPermission(permission, requestingOrigin)
    );
  }

  // Rate-limit external browser launches so a hostile page cannot tab-bomb the user
  let extOpenTimestamps = [];
  function safeOpenExternal(url) {
    if (typeof openExternal !== "function") return;
    const now = Date.now();
    extOpenTimestamps = extOpenTimestamps.filter((t) => now - t < 5000);
    if (extOpenTimestamps.length >= 3) return;
    extOpenTimestamps.push(now);
    openExternal(url);
  }

  function handleWindowOpen({ url }) {
    const action = classifyWindowOpenUrl(url);
    if (action === "auth") {
      return {
        action: "allow",
        overrideBrowserWindowOptions: {
          width: 520,
          height: 680,
          autoHideMenuBar: true,
          backgroundColor: "#ffffff",
          webPreferences: {
            session: ytmSession,
            contextIsolation: true,
            nodeIntegration: false,
            sandbox: true,
          },
        },
      };
    }
    if (action === "external") {
      safeOpenExternal(url);
    }
    return { action: "deny" };
  }

  function guardWebContents(webContents) {
    webContents.on("will-navigate", (ev, url) => {
      if (!isAllowedNavigationUrl(url)) {
        ev.preventDefault();
        if (classifyWindowOpenUrl(url) === "external") {
          safeOpenExternal(url);
        }
      }
    });
    webContents.on("will-redirect", (ev, url) => {
      if (!isAllowedNavigationUrl(url)) {
        ev.preventDefault();
      }
    });
    webContents.setWindowOpenHandler(handleWindowOpen);
    webContents.on("did-create-window", (childWin) => {
      if (childWin && childWin.webContents) {
        guardWebContents(childWin.webContents);
      }
    });
  }

  guardWebContents(ytmWebContents);

  return { firefoxAuthUa: FIREFOX_AUTH_UA };
}

module.exports = {
  FIREFOX_AUTH_UA,
  AUTH_HEADER_URL_FILTERS,
  isGoogleAuthUrl,
  sanitizeRequestHeadersForUrl,
  classifyWindowOpenUrl,
  isAllowedNavigationUrl,
  isAllowedYtmPermission,
  applyDefaultSessionHardening,
  applySessionHardening,
};
