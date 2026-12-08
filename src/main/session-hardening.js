"use strict";

const { GOOGLE_AUTH_HOSTS } = require("../shared/constants");

const AUTH_HOST_SET = new Set(GOOGLE_AUTH_HOSTS);
const FIREFOX_AUTH_UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:136.0) Gecko/20100101 Firefox/136.0";

function buildCleanUserAgent(chromeVersion) {
  const ver =
    typeof chromeVersion === "string" && /^\d+(\.\d+){1,3}$/.test(chromeVersion.trim())
      ? chromeVersion.trim()
      : "142.0.0.0";
  return `Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${ver} Safari/537.36`;
}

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

function sanitizeRequestHeadersForUrl(rawUrl, headers, chromeVersion) {
  const out = { ...headers };
  const useFirefox = isGoogleAuthUrl(rawUrl);
  const targetUa = useFirefox ? FIREFOX_AUTH_UA : buildCleanUserAgent(chromeVersion);

  let hasUaKey = false;
  for (const key of Object.keys(out)) {
    const lower = key.toLowerCase();
    if (lower === "user-agent") {
      out[key] = targetUa;
      hasUaKey = true;
    } else if (useFirefox && lower.startsWith("sec-ch-ua")) {
      // Firefox never sends Chromium Client Hints; strip all sec-ch-ua* on Google auth hosts
      delete out[key];
    }
  }
  if (!hasUaKey) {
    out["User-Agent"] = targetUa;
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

function initAppUserAgent(app) {
  const chromeVersion = process.versions.chrome || "142.0.0.0";
  const cleanUa = buildCleanUserAgent(chromeVersion);
  app.userAgentFallback = cleanUa;
  return cleanUa;
}

function applySessionHardening(app, ytmSession, ytmWebContents, { openExternal }) {
  const chromeVersion = process.versions.chrome || "142.0.0.0";
  const cleanUa = initAppUserAgent(app);

  ytmSession.setUserAgent(cleanUa);
  ytmWebContents.setUserAgent(cleanUa);

  ytmSession.webRequest.onBeforeSendHeaders(
    {
      urls: [
        "https://*.google.com/*",
        "https://*.youtube.com/*",
        "https://*.googleapis.com/*",
      ],
    },
    (details, callback) => {
      callback({
        requestHeaders: sanitizeRequestHeadersForUrl(
          details.url,
          details.requestHeaders,
          chromeVersion
        ),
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
    childWin.webContents.setUserAgent(cleanUa);
    guardNavigation(childWin.webContents);
    childWin.webContents.setWindowOpenHandler(handleWindowOpen);
  });

  return { cleanUa, firefoxAuthUa: FIREFOX_AUTH_UA };
}

module.exports = {
  FIREFOX_AUTH_UA,
  buildCleanUserAgent,
  isGoogleAuthUrl,
  sanitizeRequestHeadersForUrl,
  classifyWindowOpenUrl,
  isAllowedNavigationUrl,
  initAppUserAgent,
  applySessionHardening,
};
