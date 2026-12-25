"use strict";

const REPO_SLUG = "Rikaremu/ytm-desktop";
const RELEASES_API_URL = `https://api.github.com/repos/${REPO_SLUG}/releases/latest`;
const RELEASES_PAGE_PREFIX = `https://github.com/${REPO_SLUG}/releases/`;

function parseSemver(raw) {
  if (typeof raw !== "string") return null;
  const match = raw.trim().match(/^v?(\d+)\.(\d+)\.(\d+)$/);
  if (!match) return null;
  return [Number(match[1]), Number(match[2]), Number(match[3])];
}

function isNewerVersion(current, candidate) {
  const cur = parseSemver(current);
  const next = parseSemver(candidate);
  if (!cur || !next) return false;
  for (let i = 0; i < 3; i++) {
    if (next[i] > cur[i]) return true;
    if (next[i] < cur[i]) return false;
  }
  return false;
}

function isAllowedReleaseUrl(rawUrl) {
  if (typeof rawUrl !== "string") return false;
  try {
    const u = new URL(rawUrl.trim());
    if (u.protocol !== "https:") return false;
    if (u.hostname.toLowerCase() !== "github.com") return false;
    if (u.port || u.username || u.password) return false;
    return u.pathname.startsWith(`/${REPO_SLUG}/releases/`);
  } catch (_) {
    return false;
  }
}

function parseAssetDigest(raw) {
  if (typeof raw !== "string") return null;
  const match = raw.trim().match(/^sha256:([0-9a-fA-F]{64})$/);
  return match ? match[1].toLowerCase() : null;
}

function parseReleasePayload(data) {
  if (!data || typeof data !== "object" || data.draft || data.prerelease) return null;
  const parsed = parseSemver(data.tag_name);
  if (!parsed) return null;
  if (!isAllowedReleaseUrl(data.html_url)) return null;

  let downloadUrl = null;
  let sha256 = null;
  let size = null;
  if (Array.isArray(data.assets)) {
    const exeAsset = data.assets.find(
      (a) =>
        a &&
        typeof a.name === "string" &&
        a.name.toLowerCase().endsWith(".exe") &&
        isAllowedReleaseUrl(a.browser_download_url)
    );
    if (exeAsset) {
      downloadUrl = exeAsset.browser_download_url;
      sha256 = parseAssetDigest(exeAsset.digest);
      size = Number.isFinite(exeAsset.size) && exeAsset.size > 0 ? exeAsset.size : null;
    }
  }

  return {
    version: parsed.join("."),
    name: typeof data.name === "string" && data.name.trim() ? data.name.trim() : `v${parsed.join(".")}`,
    releaseUrl: data.html_url,
    downloadUrl,
    sha256,
    size,
  };
}

module.exports = {
  REPO_SLUG,
  RELEASES_API_URL,
  RELEASES_PAGE_PREFIX,
  parseSemver,
  isNewerVersion,
  isAllowedReleaseUrl,
  parseReleasePayload,
};
