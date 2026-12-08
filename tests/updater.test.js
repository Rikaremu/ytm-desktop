"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const {
  RELEASES_API_URL,
  parseSemver,
  isNewerVersion,
  parseReleasePayload,
} = require("../src/shared/updater-core");
const { createUpdateChecker } = require("../src/main/updater");

test("parseSemver and isNewerVersion compare semantic versions accurately", () => {
  assert.deepEqual(parseSemver("v1.2.3"), [1, 2, 3]);
  assert.deepEqual(parseSemver("1.0.0"), [1, 0, 0]);
  assert.equal(parseSemver("v1.2.0-beta.1"), null);
  assert.equal(parseSemver("not-a-version"), null);

  assert.equal(isNewerVersion("1.0.0", "1.0.1"), true);
  assert.equal(isNewerVersion("1.0.0", "1.1.0"), true);
  assert.equal(isNewerVersion("1.9.9", "2.0.0"), true);
  assert.equal(isNewerVersion("1.0.0", "v1.0.0"), false);
  assert.equal(isNewerVersion("1.2.0", "1.1.9"), false);
  assert.equal(isNewerVersion("1.0.0", "bad"), false);
});

test("parseReleasePayload validates GitHub release URLs and skips drafts/prereleases", () => {
  assert.equal(parseReleasePayload({ draft: true, tag_name: "v1.1.0" }), null);
  assert.equal(parseReleasePayload({ prerelease: true, tag_name: "v1.1.0" }), null);
  assert.equal(
    parseReleasePayload({
      tag_name: "v1.1.0",
      html_url: "https://evil.example.com/release",
    }),
    null
  );

  const parsed = parseReleasePayload({
    tag_name: "v1.1.0",
    name: "v1.1.0 — Auto Updates",
    html_url: "https://github.com/Rikaremu/ytm-desktop/releases/tag/v1.1.0",
    assets: [
      {
        name: "YTM Desktop by Rika Setup 1.1.0.exe",
        browser_download_url:
          "https://github.com/Rikaremu/ytm-desktop/releases/download/v1.1.0/YTM.Desktop.by.Rika.Setup.1.1.0.exe",
      },
    ],
  });
  assert.deepEqual(parsed, {
    version: "1.1.0",
    name: "v1.1.0 — Auto Updates",
    releaseUrl: "https://github.com/Rikaremu/ytm-desktop/releases/tag/v1.1.0",
    downloadUrl:
      "https://github.com/Rikaremu/ytm-desktop/releases/download/v1.1.0/YTM.Desktop.by.Rika.Setup.1.1.0.exe",
  });
});

test("createUpdateChecker detects newer GitHub releases and handles 404/offline silently", async () => {
  let seenUrl = null;
  let seenSignal = null;
  const statuses = [];
  const checker = createUpdateChecker({
    currentVersion: "1.0.0",
    onStatus: (s) => statuses.push(s),
    fetchFn: async (url, opts) => {
      seenUrl = url;
      seenSignal = opts && opts.signal;
      return {
        ok: true,
        status: 200,
        json: async () => ({
          tag_name: "v1.0.1",
          name: "v1.0.1",
          html_url: "https://github.com/Rikaremu/ytm-desktop/releases/tag/v1.0.1",
          assets: [],
        }),
      };
    },
  });

  const res = await checker.checkNow();
  assert.equal(seenUrl, RELEASES_API_URL);
  assert.ok(seenSignal instanceof AbortSignal);
  assert.equal(res.available, true);
  assert.equal(res.latestVersion, "1.0.1");
  assert.equal(res.releaseUrl, "https://github.com/Rikaremu/ytm-desktop/releases/tag/v1.0.1");
  assert.ok(statuses.length >= 1);

  // 404 (no releases / private repo) returns clean up-to-date without throwing
  const privateChecker = createUpdateChecker({
    currentVersion: "1.0.0",
    fetchFn: async () => ({ ok: false, status: 404, json: async () => ({}) }),
  });
  const privRes = await privateChecker.checkNow();
  assert.equal(privRes.available, false);
  assert.equal(privRes.error, null);

  // Network failure fails silently without throwing
  const offlineChecker = createUpdateChecker({
    currentVersion: "1.0.0",
    fetchFn: async () => {
      throw new Error("ENOTFOUND");
    },
  });
  const offRes = await offlineChecker.checkNow();
  assert.equal(offRes.available, false);
  assert.equal(offRes.checked, true);
});
