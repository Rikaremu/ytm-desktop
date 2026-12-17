"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.resolve(__dirname, "..");

test("package.json pins CastLabs ECS +wvcus and disables rcedit VMP mutation", () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, "package.json"), "utf8"));
  assert.equal(pkg.license, "GPL-3.0-or-later");
  const licenseText = fs.readFileSync(path.join(ROOT, "LICENSE"), "utf8");
  assert.match(licenseText, /GNU GENERAL PUBLIC LICENSE/);
  assert.match(licenseText, /Version 3, 29 June 2007/);
  assert.equal(pkg.build.appId, "com.rikaremu.ytm-desktop");
  assert.equal(pkg.build.productName, "YTM Desktop by Rika");
  assert.match(pkg.devDependencies.electron, /castlabs\/electron-releases#v\d+\.\d+\.\d+\+wvcus/);
  assert.equal(pkg.build.win.signAndEditExecutable, false);
  assert.equal(pkg.build.disableAsarIntegrity, true);
  assert.equal(pkg.build.nsis.oneClick, true);
  assert.equal(pkg.build.nsis.perMachine, false);
  assert.equal(pkg.build.nsis.include, "build/installer.nsh");
  assert.ok(
    pkg.build.extraResources.some((r) => r.from === "assets/icon.ico" && r.to === "icon.ico"),
    "Expected assets/icon.ico in extraResources for custom shortcut icons"
  );
  const bridgeRes = pkg.build.extraResources.find((r) => r.from === "resources/bridge");
  assert.ok(
    bridgeRes && Array.isArray(bridgeRes.filter) && bridgeRes.filter.includes("_internal/**/*"),
    "Expected _internal/**/* in bridge extraResources filter for onedir ytm_bridge runtime"
  );
  assert.equal(
    pkg.build.electronDownload.mirror,
    "https://github.com/castlabs/electron-releases/releases/download/"
  );
});

test("required assets, frozen bridge, and legal files exist", () => {
  for (const rel of [
    "LICENSE",
    "PRIVACY_POLICY.md",
    "CHANGELOG.md",
    "THIRD_PARTY_LICENSES.txt",
    ".github/FUNDING.yml",
    "build/installer.nsh",
    "assets/icon.ico",
    "assets/icon.png",
    "assets/thumbar/prev.png",
    "assets/thumbar/play.png",
    "assets/thumbar/pause.png",
    "assets/thumbar/next.png",
    "resources/bridge/ytm_bridge.exe",
    "resources/bridge/_internal",
    "resources/bridge/config.json",
  ]) {
    assert.ok(fs.existsSync(path.join(ROOT, rel)), `Missing ${rel}`);
  }
  assert.equal(fs.existsSync(path.join(ROOT, "docs")), false, "Internal planning docs should not be shipped");
  const cfg = JSON.parse(fs.readFileSync(path.join(ROOT, "resources/bridge/config.json"), "utf8"));
  assert.ok(cfg.client_id && cfg.client_id !== "YOUR_DISCORD_APPLICATION_ID_HERE");
  assert.equal(cfg.sync_port, 28453);
});
