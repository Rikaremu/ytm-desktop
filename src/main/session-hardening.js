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

function isGoogleAuthUrl(rawUrl) {
  if (!rawUrl || typeof rawUrl !== "string") return false;
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== "https:") return false;
    const host = parsed.hostname.toLowerCase();
    if (AUTH_HOST_SET.has(host)) return true;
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
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    return "deny";
  }
  if (parsed.protocol === "https:" && AUTH_HOST_SET.has(parsed.hostname.toLowerCase())) {
    return "auth";
  }
  return "external";
}

function isAllowedNavigationUrl(rawUrl) {
  if (!rawUrl || typeof rawUrl !== "string") return false;
  try {
    const parsed = new URL(rawUrl);
    return parsed.protocol === "https:" || parsed.protocol === "http:";
  } catch (_) {
    return false;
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
    if (action === "external" && typeof openExternal === "function") {
      openExternal(url);
    }
    return { action: "deny" };
  }

  function guardNavigation(webContents) {
    webContents.on("will-navigate", (ev, url) => {
      if (!isAllowedNavigationUrl(url)) {
        ev.preventDefault();
      }
    });
    webContents.on("will-redirect", (ev, url) => {
      if (!isAllowedNavigationUrl(url)) {
        ev.preventDefault();
      }
    });
  }

  guardNavigation(ytmWebContents);
  ytmWebContents.setWindowOpenHandler(handleWindowOpen);

  ytmWebContents.on("did-create-window", (childWin) => {
    guardNavigation(childWin.webContents);
    childWin.webContents.setWindowOpenHandler(handleWindowOpen);
  });

  return { firefoxAuthUa: FIREFOX_AUTH_UA };
}

module.exports = {
  FIREFOX_AUTH_UA,
  AUTH_HEADER_URL_FILTERS,
  isGoogleAuthUrl,
  sanitizeRequestHeadersForUrl,
  classifyWindowOpenUrl,
  isAllowedNavigationUrl,
  applySessionHardening,
};
