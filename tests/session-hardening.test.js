"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const {
  FIREFOX_AUTH_UA,
  AUTH_HEADER_URL_FILTERS,
  sanitizeRequestHeadersForUrl,
  isGoogleAuthUrl,
  classifyWindowOpenUrl,
  isAllowedNavigationUrl,
  applySessionHardening,
} = require("../src/main/session-hardening");

test("sanitizeRequestHeadersForUrl uses Firefox UA and strips all sec-ch-ua* headers on accounts.google.com", () => {
  const headers = {
    "User-Agent": "Mozilla/5.0 ... Chrome/156.0.8078.109 Electron/45.5.0 Safari/537.36",
    "sec-ch-ua": '"Not:A-Brand";v="8", "Chromium";v="156"',
    "sec-ch-ua-mobile": "?0",
    "sec-ch-ua-platform": '"Windows"',
    "sec-ch-ua-full-version-list": '"Chromium";v="156.0.8078.109"',
    Accept: "text/html",
  };
  const out = sanitizeRequestHeadersForUrl(
    "https://accounts.google.com/v3/signin/identifier",
    headers
  );
  assert.equal(out["User-Agent"], FIREFOX_AUTH_UA);
  assert.match(out["User-Agent"], /Firefox\/\d+/);
  for (const key of Object.keys(out)) {
    assert.ok(!key.toLowerCase().startsWith("sec-ch-ua"), `Header ${key} should be stripped`);
  }
  assert.equal(out.Accept, "text/html");
});

test("sanitizeRequestHeadersForUrl leaves YouTube, googlevideo, and attestation headers untouched", () => {
  const nativeUa =
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) ytm-desktop/1.2.1 Chrome/156.0.8078.109 Electron/45.5.0 Safari/537.36";
  const headers = {
    "User-Agent": nativeUa,
    "sec-ch-ua": '"Not:A-Brand";v="8", "Chromium";v="156"',
    "sec-ch-ua-platform": '"Windows"',
  };
  for (const url of [
    "https://music.youtube.com/youtubei/v1/player",
    "https://www.youtube.com/watch?v=obLSGG-oEyw",
    "https://jnn-pa.googleapis.com/$rpc/google.internal.waa.v1.Waa/GenerateIT",
    "https://rr7---sn-test.googlevideo.com/videoplayback",
  ]) {
    const out = sanitizeRequestHeadersForUrl(url, headers);
    assert.deepEqual(out, headers, `Headers must stay untouched for ${url}`);
  }
});

test("AUTH_HEADER_URL_FILTERS scopes header interception strictly to Google auth endpoints", () => {
  assert.ok(AUTH_HEADER_URL_FILTERS.includes("https://accounts.google.com/*"));
  assert.ok(AUTH_HEADER_URL_FILTERS.includes("https://www.youtube.com/signin*"));
  assert.ok(AUTH_HEADER_URL_FILTERS.includes("https://music.youtube.com/signin*"));
  for (const pattern of AUTH_HEADER_URL_FILTERS) {
    assert.doesNotMatch(pattern, /googleapis\.com|googlevideo\.com|\*\.youtube\.com/);
  }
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

test("classifyWindowOpenUrl routes Google auth popups, HTTPS external links, and rejects http/unsafe schemes", () => {
  assert.equal(classifyWindowOpenUrl("https://accounts.google.com/v3/signin"), "auth");
  assert.equal(classifyWindowOpenUrl("https://accounts.youtube.com/accounts/SetSID"), "auth");
  assert.equal(classifyWindowOpenUrl("https://consent.google.com/m"), "auth");
  assert.equal(classifyWindowOpenUrl("https://myaccount.google.com/security"), "auth");
  assert.equal(classifyWindowOpenUrl("https://github.com/Rikaremu/ytm-rpc"), "external");
  assert.equal(classifyWindowOpenUrl("http://example.com/path"), "deny");
  assert.equal(classifyWindowOpenUrl("javascript:alert(1)"), "deny");
  assert.equal(classifyWindowOpenUrl("file:///C:/Windows/win.ini"), "deny");
  assert.equal(classifyWindowOpenUrl("not-a-url"), "deny");
});

test("isAllowedNavigationUrl allows only HTTPS YouTube/Google navigations and rejects third-party/http/file/javascript/data", () => {
  assert.equal(isAllowedNavigationUrl("https://music.youtube.com/"), true);
  assert.equal(isAllowedNavigationUrl("https://accounts.google.com/signin"), true);
  assert.equal(isAllowedNavigationUrl("https://www.youtube.com/watch?v=dQw4w9WgXcQ"), true);
  assert.equal(isAllowedNavigationUrl("http://localhost:3000"), false);
  assert.equal(isAllowedNavigationUrl("https://evil.example.com/"), false);
  assert.equal(isAllowedNavigationUrl("https://music.youtube.com.evil.com/"), false);
  assert.equal(isAllowedNavigationUrl("file:///C:/Windows/win.ini"), false);
  assert.equal(isAllowedNavigationUrl("javascript:alert(1)"), false);
  assert.equal(isAllowedNavigationUrl("data:text/html,<h1>x</h1>"), false);
  assert.equal(isAllowedNavigationUrl(""), false);
});

test("applySessionHardening never overrides session or webContents User-Agent (prevents ump.spsrejectfailure and ERR_ABORTED)", () => {
  const listeners = new Map();
  let setUaCalls = 0;
  let capturedFilter = null;
  const fakeSession = {
    setUserAgent: () => {
      setUaCalls += 1;
    },
    webRequest: {
      onBeforeSendHeaders: (filter) => {
        capturedFilter = filter;
      },
    },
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

  applySessionHardening(fakeSession, fakeWebContents, { openExternal: () => {} });
  assert.equal(setUaCalls, 0, "setUserAgent must never be called on session or webContents");
  assert.deepEqual(capturedFilter.urls, [...AUTH_HEADER_URL_FILTERS]);

  const fakeEv = { preventDefault: () => {} };
  listeners.get("will-navigate")(fakeEv, "https://accounts.google.com/ServiceLogin");
  listeners.get("will-redirect")(fakeEv, "https://accounts.google.com/v3/signin/identifier", false, true);
  assert.equal(setUaCalls, 0);
});
