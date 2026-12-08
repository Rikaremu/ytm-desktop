"use strict";

const fs = require("node:fs");
const path = require("node:path");

const CLOUDFLARED_DOWNLOAD_URL =
  "https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-windows-amd64.exe";
const MIN_BINARY_BYTES = 1_000_000;

function getCloudflaredPath(stageDir) {
  return path.join(stageDir, "cloudflared.exe");
}

function hasCloudflared(stageDir) {
  try {
    const st = fs.statSync(getCloudflaredPath(stageDir));
    return st.isFile() && st.size >= MIN_BINARY_BYTES;
  } catch (_) {
    return false;
  }
}

async function ensureCloudflared(stageDir, { onProgress, fetchFn = globalThis.fetch } = {}) {
  fs.mkdirSync(stageDir, { recursive: true });
  const destPath = getCloudflaredPath(stageDir);
  if (hasCloudflared(stageDir)) {
    return destPath;
  }

  const tmpPath = destPath + ".tmp";
  let fileStream = null;
  let streamErr = null;

  try {
    const res = await fetchFn(CLOUDFLARED_DOWNLOAD_URL, {
      redirect: "follow",
      signal: AbortSignal.timeout(120_000),
    });
    if (!res || !res.ok || !res.body) {
      throw new Error(`Failed to download cloudflared (HTTP ${res ? res.status : "network"})`);
    }

    const total = Number(res.headers.get("content-length")) || 0;
    let received = 0;
    fileStream = fs.createWriteStream(tmpPath);
    fileStream.on("error", (err) => {
      streamErr = err;
    });

    const reader = res.body.getReader();
    while (true) {
      if (streamErr) throw streamErr;
      const { done, value } = await reader.read();
      if (done) break;
      const buf = Buffer.from(value);
      received += buf.length;
      if (!fileStream.write(buf)) {
        await new Promise((resolve, reject) => {
          if (streamErr) return reject(streamErr);
          const onDrain = () => {
            fileStream.removeListener("error", onErr);
            resolve();
          };
          const onErr = (err) => {
            fileStream.removeListener("drain", onDrain);
            reject(err);
          };
          fileStream.once("drain", onDrain);
          fileStream.once("error", onErr);
        });
      }
      if (typeof onProgress === "function") {
        const percent = total > 0 ? Math.min(100, Math.round((received / total) * 100)) : null;
        onProgress({ received, total, percent });
      }
    }

    if (streamErr) throw streamErr;
    await new Promise((resolve, reject) => {
      fileStream.once("error", reject);
      fileStream.end(resolve);
    });
    fileStream = null;

    if (received < MIN_BINARY_BYTES) {
      throw new Error(`Downloaded cloudflared binary looks truncated (${received} bytes)`);
    }

    fs.renameSync(tmpPath, destPath);
    if (typeof onProgress === "function") {
      onProgress({ received, total: received, percent: 100 });
    }
    return destPath;
  } catch (err) {
    if (fileStream) {
      try {
        fileStream.destroy();
      } catch (_) {}
    }
    try {
      if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
    } catch (_) {}
    throw err;
  }
}

module.exports = {
  CLOUDFLARED_DOWNLOAD_URL,
  getCloudflaredPath,
  hasCloudflared,
  ensureCloudflared,
};
