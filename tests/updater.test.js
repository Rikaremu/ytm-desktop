"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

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
    sha256: null,
    size: null,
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

// ---------------------------------------------------------------------------
// Auto-download, verify, and install-on-exit
// ---------------------------------------------------------------------------

const INSTALLER_URL =
  "https://github.com/Rikaremu/ytm-desktop/releases/download/v1.1.0/YTM.Desktop.by.Rika.Setup.1.1.0.exe";

function sha256Hex(buf) {
  return crypto.createHash("sha256").update(buf).digest("hex");
}

function makeRelease(payload, digestOverride) {
  const asset = {
    name: "YTM.Desktop.by.Rika.Setup.1.1.0.exe",
    browser_download_url: INSTALLER_URL,
    size: payload.length,
  };
  if (digestOverride !== null) {
    asset.digest = `sha256:${digestOverride || sha256Hex(payload)}`;
  }
  return {
    tag_name: "v1.1.0",
    name: "v1.1.0",
    html_url: "https://github.com/Rikaremu/ytm-desktop/releases/tag/v1.1.0",
    assets: [asset],
  };
}

function makeFetch(release, payload, counters = { downloads: 0 }) {
  return async (url) => {
    if (url === RELEASES_API_URL) {
      return { ok: true, status: 200, json: async () => release };
    }
    counters.downloads += 1;
    assert.equal(url, INSTALLER_URL);
    const half = Math.floor(payload.length / 2);
    const stream = new ReadableStream({
      start(controller) {
        controller.enqueue(payload.subarray(0, half));
        controller.enqueue(payload.subarray(half));
        controller.close();
      },
    });
    return {
      ok: true,
      status: 200,
      headers: new Headers({ "content-length": String(payload.length) }),
      body: stream,
    };
  };
}

test("parseReleasePayload reads the GitHub asset SHA-256 digest and size", () => {
  const payload = Buffer.from("installer-bytes");
  const parsed = parseReleasePayload(makeRelease(payload));
  assert.equal(parsed.sha256, sha256Hex(payload));
  assert.equal(parsed.size, payload.length);

  const noDigest = parseReleasePayload(makeRelease(payload, null));
  assert.equal(noDigest.sha256, null);

  const badDigest = makeRelease(payload);
  badDigest.assets[0].digest = "sha256:not-hex";
  assert.equal(parseReleasePayload(badDigest).sha256, null);
});

test("createUpdateChecker auto-downloads the installer, verifies SHA-256, and becomes ready", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ytm-upd-"));
  const payload = Buffer.alloc(300_000, 0x5a);
  const statuses = [];
  try {
    const checker = createUpdateChecker({
      currentVersion: "1.0.2",
      fetchFn: makeFetch(makeRelease(payload), payload),
      downloadDir: dir,
      onStatus: (s) => statuses.push(s),
    });
    await checker.checkNow();
    await checker.waitForDownload();

    const st = checker.getStatus();
    assert.equal(st.available, true);
    assert.equal(st.ready, true);
    assert.equal(st.downloading, false);
    assert.equal(st.progress, 100);
    assert.equal(st.error, null);
    assert.equal("installerPath" in st, false, "installer path must never reach the renderer");

    const finalPath = path.join(dir, "ytm-desktop-update-1.1.0.exe");
    assert.deepEqual(fs.readFileSync(finalPath), payload);
    assert.equal(fs.existsSync(finalPath + ".part"), false);
    assert.ok(
      statuses.some((s) => s.downloading && s.progress > 0 && s.progress < 100),
      "expected at least one mid-download progress update"
    );
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("createUpdateChecker rejects a download whose SHA-256 does not match and never becomes ready", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ytm-upd-bad-"));
  const payload = Buffer.alloc(120_000, 0x11);
  try {
    const checker = createUpdateChecker({
      currentVersion: "1.0.2",
      fetchFn: makeFetch(makeRelease(payload, "0".repeat(64)), payload),
      downloadDir: dir,
    });
    await checker.checkNow();
    await checker.waitForDownload();

    const st = checker.getStatus();
    assert.equal(st.available, true);
    assert.equal(st.ready, false);
    assert.match(st.error, /checksum/i);
    assert.deepEqual(fs.readdirSync(dir), [], "no corrupt installer may be left on disk");
    assert.equal(checker.installAndQuit(), false);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("createUpdateChecker does not download when the release has no SHA-256 digest", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ytm-upd-nodigest-"));
  const payload = Buffer.alloc(50_000, 0x22);
  const counters = { downloads: 0 };
  try {
    const checker = createUpdateChecker({
      currentVersion: "1.0.2",
      fetchFn: makeFetch(makeRelease(payload, null), payload, counters),
      downloadDir: dir,
    });
    await checker.checkNow();
    await checker.waitForDownload();
    const st = checker.getStatus();
    assert.equal(st.available, true);
    assert.equal(st.ready, false);
    assert.equal(counters.downloads, 0, "must not fetch an installer it cannot verify");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("createUpdateChecker reuses an already-downloaded installer when its SHA-256 matches", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ytm-upd-reuse-"));
  const payload = Buffer.alloc(80_000, 0x33);
  const counters = { downloads: 0 };
  try {
    fs.writeFileSync(path.join(dir, "ytm-desktop-update-1.1.0.exe"), payload);
    const checker = createUpdateChecker({
      currentVersion: "1.0.2",
      fetchFn: makeFetch(makeRelease(payload), payload, counters),
      downloadDir: dir,
    });
    await checker.checkNow();
    await checker.waitForDownload();
    assert.equal(checker.getStatus().ready, true);
    assert.equal(counters.downloads, 0);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("installAndQuit quits first and only launches the installer silently once the app has exited", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ytm-upd-install-"));
  const payload = Buffer.alloc(60_000, 0x44);
  const spawned = [];
  let exitHook = null;
  let quitCalls = 0;
  try {
    const checker = createUpdateChecker({
      currentVersion: "1.0.2",
      fetchFn: makeFetch(makeRelease(payload), payload),
      downloadDir: dir,
      spawnFn: (exe, args, opts) => {
        spawned.push({ exe, args, opts });
        return { unref() {} };
      },
      scheduleOnExit: (fn) => {
        exitHook = fn;
      },
      quitApp: () => {
        quitCalls += 1;
      },
    });

    assert.equal(checker.installAndQuit(), false, "nothing downloaded yet");
    assert.equal(quitCalls, 0);

    await checker.checkNow();
    await checker.waitForDownload();

    assert.equal(checker.installAndQuit(), true);
    assert.equal(quitCalls, 1);
    assert.equal(spawned.length, 0, "installer must not start while the app is still running");

    exitHook();
    assert.equal(spawned.length, 1);
    assert.equal(spawned[0].exe, path.join(dir, "ytm-desktop-update-1.1.0.exe"));
    assert.deepEqual(spawned[0].args, ["/S", "--updated", "--force-run"]);
    assert.equal(spawned[0].opts.detached, true);
    assert.equal(spawned[0].opts.windowsHide, true);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("createUpdateChecker flags network failures, schedules a retry, and recovers when internet returns", async () => {
  let calls = 0;
  const offline = createUpdateChecker({
    currentVersion: "1.0.2",
    retryDelayMs: 30,
    fetchFn: async () => {
      calls += 1;
      if (calls === 1) throw new Error("ENOTFOUND");
      return {
        ok: true,
        status: 200,
        json: async () => ({
          tag_name: "v1.1.0",
          name: "v1.1.0",
          html_url: "https://github.com/Rikaremu/ytm-desktop/releases/tag/v1.1.0",
          assets: [],
        }),
      };
    },
  });
  assert.equal((await offline.checkNow()).networkError, true);
  await new Promise((r) => setTimeout(r, 80));
  assert.equal(calls >= 2, true, "expected updater to retry automatically after a network error");
  assert.equal(offline.getStatus().available, true);
  assert.equal(offline.getStatus().latestVersion, "1.1.0");
  offline.stop();

  const notFound = createUpdateChecker({
    currentVersion: "1.0.2",
    fetchFn: async () => ({ ok: false, status: 404, json: async () => ({}) }),
  });
  assert.equal((await notFound.checkNow()).networkError, false);
});
