# Code Signing Policy

Free code signing provided by [SignPath.io](https://about.signpath.io/), certificate by [SignPath Foundation](https://signpath.org/).

This document describes how Windows releases for **YTM Desktop by Rika** are built, reviewed, and signed.

## Signed Artifacts

Code signing applies only to the first-party Windows NSIS installer built from this repository:

- `YTM Desktop by Rika Setup <version>.exe` (Windows per-user NSIS installer)

The following components are **not** re-signed and retain their original upstream or sibling-project provenance:

- `YTM Desktop by Rika.exe` (upstream castLabs Electron for Content Security binary — kept byte-for-byte unmodified via `signAndEditExecutable: false` and `disableAsarIntegrity: true` to preserve castLabs' Widevine Verified Media Path signature, verified by SHA-256 parity in CI)
- `ytm_bridge.exe` (first-party companion bridge built from the public GPL-3.0 repository [Rikaremu/ytm-rpc](https://github.com/Rikaremu/ytm-rpc))
- `cloudflared.exe` (not bundled; downloaded on demand from Cloudflare's official GitHub Releases only if the user opts into Listen Along, retaining Cloudflare's original signature)

## Team Roles and Responsibilities

- **Committers and Reviewers:** [@Rikaremu](https://github.com/Rikaremu) (project maintainer). Only the maintainer has direct write access to `main`. External contributions are submitted via pull requests and reviewed before merging.
- **Approvers:** [@Rikaremu](https://github.com/Rikaremu). Signing requests require maintainer approval.
- **Account Security:** Multi-Factor Authentication (MFA) is enforced on both GitHub and SignPath.io for all accounts with repository write or signing approval access.

## Build and Provenance

Signed release installers are built exclusively from this public GitHub repository (`Rikaremu/ytm-desktop`) on GitHub-hosted Windows Actions runners (`windows-latest`) using [`.github/workflows/build-release.yml`](.github/workflows/build-release.yml). Binaries compiled locally on developer machines are not submitted for signing.

## Privacy Policy

This program will not transfer any information to other networked systems unless specifically requested by the user.

- The app loads `https://music.youtube.com` directly in an isolated local Chromium session (`persist:ytm`) and communicates locally with Discord Desktop via `ytm_bridge.exe`.
- Optional features that contact external services (**Listen Along** over Cloudflare Quick Tunnel is disabled by default; **Adblocker**, **SponsorBlock** 4-char k-anonymity lookups, and **Return YouTube Dislike** can each be toggled in Settings; and unauthenticated public GitHub release checks look up `releases/latest` with no user data) are disclosed in full in [PRIVACY_POLICY.md](PRIVACY_POLICY.md).
