"use strict";

const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { execFile } = require("node:child_process");

const CLOUDFLARED_API_URL =
  "https://api.github.com/repos/cloudflare/cloudflared/releases/latest";
const CLOUDFLARED_DOWNLOAD_URL =
  "https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-windows-amd64.exe";
const MIN_BINARY_BYTES = 1_000_000;
const MAX_BINARY_BYTES = 128 * 1024 * 1024;
const ALLOWED_CF_HOSTS = new Set([
  "github.com",
  "objects.githubusercontent.com",
  "release-assets.githubusercontent.com",
]);

function isAllowedCfDownloadUrl(rawUrl) {
  if (typeof rawUrl !== "string") return false;
  try {
    const u = new URL(rawUrl);
    if (u.protocol !== "https:" || u.port || u.username || u.password) return false;
    return ALLOWED_CF_HOSTS.has(u.hostname.toLowerCase());
  } catch (_) {
    return false;
  }
}

function getSystemPowerShellPath() {
  const sysRoot = process.env.SystemRoot || "C:\\Windows";
  return path.join(sysRoot, "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
}

function verifyCloudflaredAuthenticode(filePath) {
  if (process.platform !== "win32") return Promise.resolve(true);
  return new Promise((resolve) => {
    const ps = getSystemPowerShellPath();
    const script =
      "$sig = Get-AuthenticodeSignature -LiteralPath $env:YTM_CF_PATH; " +
      "if ($sig -and $sig.Status -eq 'Valid' -and $sig.SignerCertificate -and $sig.SignerCertificate.Subject -match 'Cloudflare') { 'VALID' } else { 'INVALID' }";
    try {
      execFile(
        ps,
        ["-NoProfile", "-NonInteractive", "-Command", script],
        {
          windowsHide: true,
          timeout: 8000,
          env: { ...process.env, YTM_CF_PATH: path.resolve(filePath) },
        },
        (err, stdout) => {
          resolve(!err && String(stdout || "").trim() === "VALID");
        }
      );
    } catch (_) {
      resolve(false);
    }
  });
}

async function fetchCfWithSafeRedirects(fetchFn, startUrl, signal, maxHops = 5) {
  let currentUrl = startUrl;
  for (let hop = 0; hop <= maxHops; hop++) {
    if (!isAllowedCfDownloadUrl(currentUrl)) {
      throw new Error("Blocked cloudflared redirect to untrusted host");
    }
    const res = await fetchFn(currentUrl, { redirect: "manual", signal });
    if (!res) throw new Error("Failed to download cloudflared (network)");
    if (res.status >= 300 && res.status < 400) {
      const loc = res.headers && typeof res.headers.get === "function" ? res.headers.get("location") : null;
      if (!loc || hop === maxHops) {
        throw new Error(`Failed to download cloudflared (HTTP ${res.status})`);
      }
      currentUrl = new URL(loc, currentUrl).toString();
      continue;
    }
    return res;
  }
  throw new Error("Too many redirects downloading cloudflared");
}

async function resolveCloudflaredRelease(fetchFn) {
  try {
    const res = await fetchFn(CLOUDFLARED_API_URL, {
      headers: { Accept: "application/vnd.github+json", "User-Agent": "ytm-desktop" },
      signal: AbortSignal.timeout(10_000),
    });
    if (!res || !res.ok || typeof res.json !== "function") return null;
    const data = await res.json();
    if (!data || !Array.isArray(data.assets)) return null;
    const asset = data.assets.find(
      (a) =>
        a &&
        a.name === "cloudflared-windows-amd64.exe" &&
        typeof a.browser_download_url === "string" &&
        a.browser_download_url.startsWith("https://github.com/cloudflare/cloudflared/releases/")
    );
    if (!asset) return null;
    const digestMatch =
      typeof asset.digest === "string"
        ? asset.digest.trim().match(/^sha256:([0-9a-fA-F]{64})$/)
        : null;
    return {
      downloadUrl: asset.browser_download_url,
      sha256: digestMatch ? digestMatch[1].toLowerCase() : null,
      size: Number.isFinite(asset.size) && asset.size > 0 ? asset.size : null,
    };
  } catch (_) {
    return null;
  }
}

function getCloudflaredPath(stageDir) {
  return path.join(stageDir, "cloudflared.exe");
}

function hasCloudflared(stageDir) {
  try {
    const st = fs.lstatSync(getCloudflaredPath(stageDir));
    return st.isFile() && st.size >= MIN_BINARY_BYTES && st.size <= MAX_BINARY_BYTES;
  } catch (_) {
    return false;
  }
}

async function ensureCloudflared(
  stageDir,
  { onProgress, fetchFn = globalThis.fetch, verifySignatureFn = null } = {}
) {
  fs.mkdirSync(stageDir, { recursive: true });
  const destPath = getCloudflaredPath(stageDir);
  const runSigCheck =
    typeof verifySignatureFn === "function"
      ? verifySignatureFn
      : fetchFn === globalThis.fetch
        ? verifyCloudflaredAuthenticode
        : async () => true;

  if (hasCloudflared(stageDir)) {
    const validExisting = await runSigCheck(destPath).catch(() => false);
    if (validExisting) return destPath;
    try {
      fs.unlinkSync(destPath);
    } catch (_) {}
  }

  const tmpPath = `${destPath}.${crypto.randomBytes(6).toString("hex")}.tmp`;
  let handle = null;

  try {
    const meta = fetchFn === globalThis.fetch ? await resolveCloudflaredRelease(fetchFn) : null;
    const downloadUrl = (meta && meta.downloadUrl) || CLOUDFLARED_DOWNLOAD_URL;
    const expectedSha = meta ? meta.sha256 : null;
    const expectedSize = meta ? meta.size : null;

    const res = await fetchCfWithSafeRedirects(
      fetchFn,
      downloadUrl,
      AbortSignal.timeout(120_000)
    );
    if (!res || !res.ok || !res.body) {
      throw new Error(`Failed to download cloudflared (HTTP ${res ? res.status : "network"})`);
    }

    const total = Number(res.headers && res.headers.get("content-length")) || expectedSize || 0;
    if (total > MAX_BINARY_BYTES) {
      throw new Error("cloudflared download exceeds maximum allowed size");
    }
    const maxAllowed = expectedSize ? Math.min(expectedSize, MAX_BINARY_BYTES) : MAX_BINARY_BYTES;

    let received = 0;
    const hash = crypto.createHash("sha256");
    handle = await fs.promises.open(tmpPath, "wx");

    const reader = res.body.getReader();
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      const buf = Buffer.from(value);
      received += buf.length;
      if (received > maxAllowed) {
        await reader.cancel().catch(() => {});
        throw new Error("cloudflared download exceeded size cap");
      }
      hash.update(buf);
      await handle.write(buf);
      if (typeof onProgress === "function") {
        const percent = total > 0 ? Math.min(100, Math.round((received / total) * 100)) : null;
        onProgress({ received, total, percent });
      }
    }

    await handle.close();
    handle = null;

    if (received < MIN_BINARY_BYTES) {
      throw new Error(`Downloaded cloudflared binary looks truncated (${received} bytes)`);
    }
    if (expectedSha && hash.digest("hex") !== expectedSha) {
      throw new Error("Downloaded cloudflared SHA-256 mismatch");
    }
    if (expectedSize && received !== expectedSize) {
      throw new Error("Downloaded cloudflared size mismatch");
    }

    const sigOk = await runSigCheck(tmpPath).catch(() => false);
    if (!sigOk) {
      throw new Error("Downloaded cloudflared failed Authenticode signature verification");
    }

    fs.renameSync(tmpPath, destPath);
    if (typeof onProgress === "function") {
      onProgress({ received, total: received, percent: 100 });
    }
    return destPath;
  } catch (err) {
    if (handle) {
      await handle.close().catch(() => {});
    }
    try {
      if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
    } catch (_) {}
    throw err;
  }
}

module.exports = {
  CLOUDFLARED_API_URL,
  CLOUDFLARED_DOWNLOAD_URL,
  isAllowedCfDownloadUrl,
  verifyCloudflaredAuthenticode,
  getCloudflaredPath,
  hasCloudflared,
  ensureCloudflared,
};
