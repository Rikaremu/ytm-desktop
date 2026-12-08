"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const {
  FIREFOX_AUTH_UA,
  buildCleanUserAgent,
  sanitizeRequestHeadersForUrl,
  isGoogleAuthUrl,
  classifyWindowOpenUrl,
  isAllowedNavigationUrl,
  applySessionHardening,
} = require("../src/main/session-hardening");

test("buildCleanUserAgent produces Windows Chrome UA with zero Electron or app markers", () => {
  const ua = buildCleanUserAgent("156.0.8078.109");
  assert.equal(
    ua,
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/156.0.8078.109 Safari/537.36"
  );
  assert.doesNotMatch(ua, /Electron/i);
  assert.doesNotMatch(ua, /YTM Desktop/i);
});

test("sanitizeRequestHeadersForUrl uses Firefox UA and strips all sec-ch-ua* headers on accounts.google.com", () => {
  const headers = {
    "User-Agent": "Mozilla/5.0 ... Electron/45.5.0 Chrome/156.0.8078.109 Safari/537.36",
    "sec-ch-ua": '"Not:A-Brand";v="8", "Chromium";v="156"',
    "sec-ch-ua-mobile": "?0",
    "sec-ch-ua-platform": '"Windows"',
    "sec-ch-ua-full-version-list": '"Chromium";v="156.0.8078.109"',
    Accept: "text/html",
  };
  const out = sanitizeRequestHeadersForUrl(
    "https://accounts.google.com/v3/signin/identifier",
    headers,
    "156.0.8078.109"
  );
  assert.equal(out["User-Agent"], FIREFOX_AUTH_UA);
  assert.match(out["User-Agent"], /Firefox\/\d+/);
  for (const key of Object.keys(out)) {
    assert.ok(!key.toLowerCase().startsWith("sec-ch-ua"), `Header ${key} should be stripped`);
  }
  assert.equal(out.Accept, "text/html");
});

test("sanitizeRequestHeadersForUrl sets clean Chrome UA on music.youtube.com without forging Google Chrome sec-ch-ua", () => {
  const headers = {
    "User-Agent": "Mozilla/5.0 ... Electron/45.5.0 Chrome/156.0.8078.109 Safari/537.36",
    "sec-ch-ua": '"Not:A-Brand";v="8", "Chromium";v="156"',
  };
  const out = sanitizeRequestHeadersForUrl(
    "https://music.youtube.com/youtubei/v1/player",
    headers,
    "156.0.8078.109"
  );
  assert.equal(out["User-Agent"], buildCleanUserAgent("156.0.8078.109"));
  assert.equal(out["sec-ch-ua"], '"Not:A-Brand";v="8", "Chromium";v="156"');
  assert.doesNotMatch(out["sec-ch-ua"], /Google Chrome/);
});

test("isGoogleAuthUrl identifies Google sign-in, consent, and youtube /signin handoff URLs", () => {
  assert.equal(isGoogleAuthUrl("https://accounts.google.com/ServiceLogin"), true);
  assert.equal(isGoogleAuthUrl("https://accounts.youtube.com/accounts/SetSID"), true);
  assert.equal(isGoogleAuthUrl("https://consent.google.com/m"), true);
  assert.equal(
    isGoogleAuthUrl("https://www.youtube.com/signin?action_handle_signin=true&next=https%3A%2F%2Fmusic.youtube.com%2F"),
    true
  );
  assert.equal(isGoogleAuthUrl("https://www.youtube.com/watch?v=dQw4w9WgXcQ"), false);
  assert.equal(isGoogleAuthUrl("https://music.youtube.com/"), false);
  assert.equal(isGoogleAuthUrl("not-a-url"), false);
});

test("classifyWindowOpenUrl routes Google auth popups, external links, and unsafe schemes", () => {
  assert.equal(classifyWindowOpenUrl("https://accounts.google.com/v3/signin"), "auth");
  assert.equal(classifyWindowOpenUrl("https://accounts.youtube.com/accounts/SetSID"), "auth");
  assert.equal(classifyWindowOpenUrl("https://consent.google.com/m"), "auth");
  assert.equal(classifyWindowOpenUrl("https://myaccount.google.com/security"), "auth");
  assert.equal(classifyWindowOpenUrl("https://github.com/Rikaremu/ytm-rpc"), "external");
  assert.equal(classifyWindowOpenUrl("http://example.com/path"), "external");
  assert.equal(classifyWindowOpenUrl("javascript:alert(1)"), "deny");
  assert.equal(classifyWindowOpenUrl("file:///C:/Windows/win.ini"), "deny");
  assert.equal(classifyWindowOpenUrl("not-a-url"), "deny");
});

test("isAllowedNavigationUrl allows only http/https navigations and rejects file/javascript/data", () => {
  assert.equal(isAllowedNavigationUrl("https://music.youtube.com/"), true);
  assert.equal(isAllowedNavigationUrl("https://accounts.google.com/signin"), true);
  assert.equal(isAllowedNavigationUrl("http://localhost:3000"), true);
  assert.equal(isAllowedNavigationUrl("file:///C:/Windows/win.ini"), false);
  assert.equal(isAllowedNavigationUrl("javascript:alert(1)"), false);
  assert.equal(isAllowedNavigationUrl("data:text/html,<h1>x</h1>"), false);
  assert.equal(isAllowedNavigationUrl(""), false);
});

test("applySessionHardening never calls setUserAgent during will-navigate or will-redirect (prevents Electron ERR_ABORTED bounce)", () => {
  const listeners = new Map();
  let setUaCalls = 0;
  const fakeApp = { userAgentFallback: "" };
  const fakeSession = {
    setUserAgent: () => {},
    webRequest: { onBeforeSendHeaders: () => {} },
  };
  const fakeWebContents = {
    setUserAgent: () => {
      setUaCalls += 1;
    },
    setWindowOpenHandler: () => {},
    on: (ev, fn) => {
      listeners.set(ev, fn);
    },
  };

  applySessionHardening(fakeApp, fakeSession, fakeWebContents, { openExternal: () => {} });
  assert.equal(setUaCalls, 1);

  const fakeEv = { preventDefault: () => {} };
  listeners.get("will-navigate")(fakeEv, "https://accounts.google.com/ServiceLogin");
  listeners.get("will-redirect")(fakeEv, "https://accounts.google.com/v3/signin/identifier", false, true);
  assert.equal(setUaCalls, 1, "setUserAgent must not be called mid-navigation");
});
