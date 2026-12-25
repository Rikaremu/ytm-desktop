"use strict";

const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const {
  RELEASES_API_URL,
  isNewerVersion,
  parseReleasePayload,
} = require("../shared/updater-core");

const INSTALLER_ARGS = ["/S", "--updated", "--force-run"];

function sha256File(filePath) {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash("sha256");
    const stream = fs.createReadStream(filePath);
    stream.on("error", reject);
    stream.on("data", (chunk) => hash.update(chunk));
    stream.on("end", () => resolve(hash.digest("hex")));
  });
}

function createUpdateChecker({
  currentVersion,
  fetchFn = globalThis.fetch,
  onStatus,
  downloadDir = null,
  spawnFn = null,
  scheduleOnExit = null,
  quitApp = null,
  initialDelayMs = 12_000,
  intervalMs = 6 * 60 * 60 * 1000,
  retryDelayMs = 5 * 60 * 1000,
}) {
  let startTimer = null;
  let pollTimer = null;
  let retryTimer = null;
  let checkInFlight = null;
  let downloadInFlight = null;
  let installerPath = null; // kept private: the renderer never sees filesystem paths
  let readyVersion = null;
  let lastRelease = null;
  let installScheduled = false;

  const state = {
    currentVersion: String(currentVersion || "1.0.0"),
    available: false,
    latestVersion: null,
    releaseUrl: null,
    downloadUrl: null,
    checking: false,
    checked: false,
    networkError: false,
    downloading: false,
    progress: null,
    ready: false,
    error: null,
  };

  function emit() {
    if (typeof onStatus === "function") {
      onStatus({ ...state });
    }
  }

  function clearRetry() {
    if (retryTimer) {
      clearTimeout(retryTimer);
      retryTimer = null;
    }
  }

  function scheduleRetry() {
    clearRetry();
    retryTimer = setTimeout(() => {
      retryTimer = null;
      checkNow();
    }, retryDelayMs);
    if (typeof retryTimer.unref === "function") retryTimer.unref();
  }

  function removeQuietly(filePath) {
    try {
      fs.rmSync(filePath, { force: true });
    } catch (_) {}
  }

  function cleanStaleInstallers(keepPath) {
    try {
      for (const name of fs.readdirSync(downloadDir)) {
        const full = path.join(downloadDir, name);
        if (full !== keepPath && /^ytm-desktop-update-.*\.(exe|part)$/.test(name)) {
          removeQuietly(full);
        }
      }
    } catch (_) {}
  }

  async function downloadAndVerify(release) {
    const finalPath = path.join(downloadDir, `ytm-desktop-update-${release.version}.exe`);
    const partPath = `${finalPath}.part`;
    fs.mkdirSync(downloadDir, { recursive: true });
    cleanStaleInstallers(finalPath);

    if (fs.existsSync(finalPath)) {
      if ((await sha256File(finalPath)) === release.sha256) return finalPath;
      removeQuietly(finalPath);
    }

    const res = await fetchFn(release.downloadUrl, {
      redirect: "follow",
      signal: AbortSignal.timeout(10 * 60 * 1000),
    });
    if (!res || !res.ok || !res.body) {
      throw new Error(`Update download failed (HTTP ${res ? res.status : "network"})`);
    }

    const total = Number(res.headers && res.headers.get("content-length")) || release.size || 0;
    const hash = crypto.createHash("sha256");
    const handle = await fs.promises.open(partPath, "w");
    let received = 0;
    let lastPercent = -1;
    try {
      const reader = res.body.getReader();
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        const buf = Buffer.from(value);
        hash.update(buf);
        await handle.write(buf);
        received += buf.length;
        if (total > 0) {
          const percent = Math.min(99, Math.floor((received / total) * 100));
          if (percent !== lastPercent) {
            lastPercent = percent;
            state.progress = percent;
            emit();
          }
        }
      }
    } catch (err) {
      await handle.close().catch(() => {});
      removeQuietly(partPath);
      throw err;
    }
    await handle.close();

    if (hash.digest("hex") !== release.sha256 || (release.size && received !== release.size)) {
      removeQuietly(partPath);
      throw new Error("Update checksum mismatch; the download was discarded");
    }
    fs.renameSync(partPath, finalPath);
    return finalPath;
  }

  function startDownload(release) {
    if (downloadInFlight) return downloadInFlight;
    state.downloading = true;
    state.progress = 0;
    state.ready = false;
    state.error = null;
    emit();

    downloadInFlight = (async () => {
      try {
        installerPath = await downloadAndVerify(release);
        readyVersion = release.version;
        state.ready = true;
        state.progress = 100;
        clearRetry();
      } catch (err) {
        installerPath = null;
        state.ready = false;
        state.progress = null;
        state.error = err && err.message ? err.message : "Update download failed";
        scheduleRetry();
      } finally {
        state.downloading = false;
        downloadInFlight = null;
        emit();
      }
    })();
    return downloadInFlight;
  }

  async function runCheck() {
    state.checking = true;
    state.error = null;
    state.networkError = false;
    emit();

    let release = null;
    try {
      const res = await fetchFn(RELEASES_API_URL, {
        headers: {
          Accept: "application/vnd.github+json",
          "User-Agent": `ytm-desktop/${state.currentVersion}`,
        },
        signal: AbortSignal.timeout(8000),
      });
      if (res && res.ok) {
        release = parseReleasePayload(await res.json());
      }
      // 404 (no public releases yet) or transient API errors stay quiet
    } catch (_) {
      state.networkError = true;
    }

    if (release && isNewerVersion(state.currentVersion, release.version)) {
      lastRelease = release;
      state.available = true;
      state.latestVersion = release.version;
      state.releaseUrl = release.releaseUrl;
      state.downloadUrl = release.downloadUrl;
    } else if (!state.networkError) {
      lastRelease = null;
      state.available = false;
      state.latestVersion = release ? release.version : null;
      state.releaseUrl = release ? release.releaseUrl : null;
      state.downloadUrl = release ? release.downloadUrl : null;
      state.ready = false;
      installerPath = null;
    }
    if (state.ready && readyVersion !== state.latestVersion) {
      // A newer release than the one we downloaded appeared; the old installer is stale.
      state.ready = false;
      installerPath = null;
    }
    state.checked = true;
    state.checking = false;

    if (state.networkError) {
      scheduleRetry();
    } else {
      clearRetry();
    }

    const canAutoDownload = Boolean(
      downloadDir && release && state.available && release.downloadUrl && release.sha256
    );
    emit();
    if (canAutoDownload && !state.ready) {
      startDownload(release);
    }
    return { ...state };
  }

  function checkNow() {
    if (!checkInFlight) {
      checkInFlight = runCheck().finally(() => {
        checkInFlight = null;
      });
    }
    return checkInFlight;
  }

  async function waitForDownload() {
    if (downloadInFlight) await downloadInFlight;
  }

  function retryDownload() {
    if (downloadInFlight) return true;
    if (state.ready) return false;
    if (
      downloadDir &&
      lastRelease &&
      state.available &&
      lastRelease.downloadUrl &&
      lastRelease.sha256
    ) {
      startDownload(lastRelease);
      return true;
    }
    return false;
  }

  // Quits the app first and launches the installer only after the process has exited, so the
  // installer never has to fight a running copy of the app for its files.
  function installAndQuit() {
    if (installScheduled) return true;
    if (
      !state.ready ||
      !installerPath ||
      !fs.existsSync(installerPath) ||
      typeof spawnFn !== "function" ||
      typeof scheduleOnExit !== "function" ||
      typeof quitApp !== "function"
    ) {
      return false;
    }
    installScheduled = true;
    const exe = installerPath;
    scheduleOnExit(() => {
      try {
        const child = spawnFn(exe, INSTALLER_ARGS, {
          detached: true,
          stdio: "ignore",
          windowsHide: true,
        });
        if (child && typeof child.unref === "function") child.unref();
      } catch (_) {}
    });
    quitApp();
    return true;
  }

  function start() {
    stop();
    startTimer = setTimeout(() => {
      startTimer = null;
      checkNow();
      pollTimer = setInterval(() => checkNow(), intervalMs);
    }, initialDelayMs);
  }

  function stop() {
    for (const t of [startTimer, retryTimer]) {
      if (t) clearTimeout(t);
    }
    startTimer = null;
    retryTimer = null;
    if (pollTimer) {
      clearInterval(pollTimer);
      pollTimer = null;
    }
  }

  return {
    start,
    stop,
    checkNow,
    retryDownload,
    waitForDownload,
    installAndQuit,
    getStatus: () => ({ ...state }),
  };
}

module.exports = { createUpdateChecker, INSTALLER_ARGS };
