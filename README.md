# YTM Desktop by Rika

All-in-one Windows desktop app for YouTube Music with Widevine DRM playback, built-in adblocking, SponsorBlock, YouTube NonStop, Return YouTube Dislike, a 10-band equalizer, custom themes, a Mini-Player, and integrated [ytm-rpc](https://github.com/Rikaremu/ytm-rpc) Discord Rich Presence and Listen Along.

## What it does

- Plays YouTube Music in a frameless dark desktop window backed by castLabs Electron for Content Security (`+wvcus`) so Widevine DRM tracks and AAC/Opus audio work out of the box.
- Signs into Google accounts cleanly inside an isolated persistent session (`persist:ytm`) using Firefox headers strictly on Google Auth endpoints, an adblocker bypass on sign-in pages, and a one-click Reset Login Session button if Google ever asks for a fresh login.
- Blocks audio, video, and banner ads with two layers: `@ghostery/adblocker-electron` (`fromPrebuiltAdsOnly`) at the network level and a main-world pruner that strips ad slots from `/youtubei/v1/player` and `/youtubei/v1/next` responses.
- Skips non-music intros, outros, sponsors, and self-promo via SponsorBlock's k-anonymity 4-character SHA-256 prefix API, with a corner toast and an Undo button if a skip jumps too far.
- Keeps long listening sessions playing with YouTube NonStop (refreshes YouTube's internal idle timestamp and auto-confirms "Video paused. Continue watching?" prompts) and restores community dislike counts on the player bar through Return YouTube Dislike.
- Integrates Rika's companion bridge (`ytm_bridge.exe`) directly into the app so Discord Rich Presence works immediately with no browser extension or separate installer. Tracks stay synced even when minimized to the taskbar or Windows system tray, and Listen Along over Cloudflare Quick Tunnel (opt-in, off by default, with optional Room Password) downloads `cloudflared.exe` on demand the first time you turn it on.
- Adds desktop controls and comforts: a docked **Synced Karaoke Lyrics** drawer powered by LRCLIB (click any line to seek), DRM-safe **Smooth Fade Transitions** between tracks, an **A–B Section Loop** (`Set A` / `Set B`), **Open Any YouTube Video or Search** (play niche YouTube uploads inside YTM or browse YouTube and jump straight into YTM with one click), a **Sleep Timer** (`15m`–`60m` or end of track), opt-in **Last.fm Scrobbling**, silent **Track Notifications**, optional **Global Hotkeys** (`Ctrl+Alt+Space/Left/Right`), Windows taskbar hover controls (Previous, Play/Pause, Next), an always-on-top `360×116` Mini-Player, a 4-tab settings popover, an opt-in DRM-aware 10-band graphic equalizer, theme presets (Default YTM, Pure OLED, Emerald Dark, Midnight Blue) plus Custom CSS, hardware media keys, minimize to system tray, Start with Windows, and automatic GitHub release updates (downloaded and SHA-256 verified in the background, installed with one click on **Restart & update**; click the version number in Settings to check manually).

## Security and privacy

Your YouTube Music session, settings, and Discord Rich Presence run locally on your machine. There are no developer servers, analytics, or telemetry.

- Google cookies and login state stay inside Electron's local `persist:ytm` partition under `%APPDATA%\ytm-desktop`. Nothing is uploaded or synced externally.
- The bundled `ytm_bridge.exe` runs isolated in `%APPDATA%\ytm-desktop\bridge` on dedicated UDP port `28453` so it never collides with a standalone browser `ytm-rpc` install. Listen Along is disabled by default; turning it off kills `cloudflared.exe` and clears active room state.
- Preload and IPC channels validate sender identity, navigation protocols (`http:`/`https:` only), artwork hosts, external footer links, and frame sizes (1 MB cap). The main-world script only injects on `music.youtube.com` and never touches Google sign-in pages.
- The app does not download, rip, or cache audio streams to disk, and does not bypass Widevine DRM (castLabs binary integrity is preserved intact, and the equalizer stays off by default so DRM playback is never tampered with). Users remain responsible for complying with YouTube's Terms of Service.
- Optional third-party lookups (Ghostery ad filter list, SponsorBlock 4-char hash prefixes, Return YouTube Dislike counts, and on-demand `cloudflared.exe` from Cloudflare's GitHub release) can each be turned off in Settings. Full details are in [PRIVACY_POLICY.md](PRIVACY_POLICY.md).

## Installation (Windows)

1. Download the latest `YTM.Desktop.by.Rika.Setup.*.exe` from [GitHub Releases](https://github.com/Rikaremu/ytm-desktop/releases/latest).
2. Run the installer. It installs per-user under `%LOCALAPPDATA%\Programs\YTM Desktop by Rika` with a Desktop and Start Menu shortcut, and bundles `ytm_bridge.exe` automatically.
3. Launch YTM Desktop by Rika, sign in to YouTube Music if you want your library and playlists, and start playing. Discord Rich Presence connects automatically if Discord Desktop is running.

### Verifying downloads

You can verify the installer hash against [SHA256SUMS.txt](SHA256SUMS.txt) in PowerShell before running it:

```powershell
Get-FileHash -Algorithm SHA256 ".\YTM.Desktop.by.Rika.Setup.1.1.1.exe"
```

<!-- LATEST_VERIFICATION_START -->
- Latest release (`v1.1.1`, `YTM.Desktop.by.Rika.Setup.1.1.1.exe`)
  - SHA-256: `50059877488378b40ba6e0917dd987fb10e059f0572bdfedd542d7119b036077`
  - VirusTotal: [View report](https://www.virustotal.com/gui/file/50059877488378b40ba6e0917dd987fb10e059f0572bdfedd542d7119b036077)
<!-- LATEST_VERIFICATION_END -->

The Windows installer is unsigned, so Windows SmartScreen may show an "Unknown publisher" prompt on first run (click **More info** -> **Run anyway**). Packaging leaves castLabs' Electron executable unmutated (`signAndEditExecutable: false`, `disableAsarIntegrity: true`) so Widevine Verified Media Path (VMP) verification stays intact.

## Building from source

Requires Windows x64 and Node.js 22+ (tested on Node.js 26 LTS).

```powershell
npm install
npm test
npm start
npm run dist
```

- `npm install` fetches castLabs ECS (`v45.5.0+wvcus`) automatically via `postinstall`.
- `npm test` runs the full Node unit test suite (`tests/*.test.js`).
- `npm run dist` builds the per-user NSIS installer (`dist/YTM Desktop by Rika Setup <version>.exe`) and unpacked directory (`dist/win-unpacked/`).

## Project layout

```text
ytm-desktop/
├── src/
│   ├── main/                 # Electron main process, window/tray manager, session hardening,
│   │                         # adblocker, bridge manager, cloudflared, SponsorBlock, RYD, lyrics, Last.fm, sleep timer, updater
│   ├── preload/              # Isolated preloads for YTM, shell titlebar, popover, and lyrics drawer
│   ├── renderer/             # Frameless titlebar + Mini-Player (shell/), settings UI (popover/), lyrics drawer (lyrics/)
│   └── shared/               # Pure shared modules (settings schema, tracker, EQ, fade, lyrics, Last.fm, ad-pruner, NonStop, RYD, updater)
├── resources/bridge/         # Bundled frozen ytm_bridge.exe and isolated config.json (port 28453)
├── build/                    # NSIS installer hook for custom shortcut icons
├── assets/                   # Original app icons (.ico, .png) and Windows taskbar thumbar glyphs
├── scripts/                  # Pure-Node icon generator (generate-icons.js)
├── tests/                    # Unit and packaging smoke tests
├── PRIVACY_POLICY.md         # Local storage and network disclosures
├── CHANGELOG.md              # Release history
├── SHA256SUMS.txt            # Installer SHA-256 verification hash
├── LICENSE                   # GNU General Public License v3.0 (GPL-3.0-or-later)
└── THIRD_PARTY_LICENSES.txt  # Upstream open-source and API notices
```

## Planned

### Playback & Audio (DRM-Safe)
- **Precise & Exponential Volume Control:** Smooth logarithmic volume curve (fixing YTM's loud low-end slider) plus 1–2% fine steps via mouse wheel and hotkeys.
- **Playback Speed & Pitch Control:** Adjustable `0.5×`–`2.0×` playback rate with optional pitch preservation (`video.playbackRate`, no Web Audio conflict).
- **Skip Disliked Songs:** Automatically skip previously disliked tracks when they appear in mixes, radio, or autoplay.
- **Audio Output Device Picker:** Switch speakers, headphones, or virtual audio cables directly from Settings via Chromium's native `setSinkId`.
- **Disable Autoplay on Launch:** Option to restore the last session paused instead of auto-playing immediately.

### Playlists & Discovery
- **Search & Sort Inside Playlists:** In-page filter bar to search tracks inside large playlists by title/artist and sort loaded entries without scrolling endlessly.
- **Playlist Importer:** Migrate playlists from CSV / Exportify / public playlists into YouTube Music.

### UI, Desktop & Integrations
- **Dynamic Album Color Theme:** Optional theme mode that adapts titlebar and accent colors to the currently playing album art.
- **Mini-Player Live Synced Lyrics & Scroll Volume:** Optional single-line live karaoke lyric strip and scroll-wheel volume inside the always-on-top Mini-Player.
- **Start Minimized to Tray & Custom Global Hotkeys:** Boot silently into the system tray on Windows sign-in and customize global keybindings.
- **ListenBrainz Scrobbling:** Open-source scrobbling alternative to Last.fm (single user token, no app registration required).
- **OBS / Streamer Overlay & Local Companion API (Opt-In):** Localhost-only (`127.0.0.1`) now-playing endpoint and clean OBS Browser Source overlay for streamers and Stream Deck.
- **Deep Links (`ytmd://`):** Open YouTube Music tracks and playlists directly inside the desktop app from external links.

### Platform
- **Linux Support:** AppImage / `.deb` builds, Linux `ytm_bridge` binary, on-demand Linux `cloudflared`, and native MPRIS media controls.

## Contributing

Bug reports, feature ideas, and pull requests are welcome.

- Found a bug or a YouTube Music layout change? Open an [Issue](https://github.com/Rikaremu/ytm-desktop/issues).
- Want to submit a fix or improvement? Fork this repo on GitHub and open a pull request back to `Rikaremu/ytm-desktop`. Contributions are accepted under the same [GNU GPL v3.0](LICENSE) license.
- If you find YTM Desktop useful and want to leave an optional tip, you can support development on [Buy Me a Coffee](https://buymeacoffee.com/rikarem). Tips are strictly voluntary personal support and are never payment for YouTube, SponsorBlock, or any third-party service.

## License

Copyright (c) 2026 Rika (`Rikaremu`). Licensed under the **GNU General Public License v3.0 or later** (`GPL-3.0-or-later`).

You are free to use, study, share, and modify this software under the terms of [LICENSE](LICENSE). Any modified or redistributed versions must remain open source under GPLv3, include corresponding source code, and preserve original copyright notices. See [THIRD_PARTY_LICENSES.txt](THIRD_PARTY_LICENSES.txt) for upstream open-source and external API notices.

YTM Desktop by Rika is an independent, unofficial desktop wrapper and is not affiliated with or endorsed by Google LLC, YouTube, Discord Inc., Cloudflare, Inc., Ghostery, SponsorBlock, or Return YouTube Dislike. Provided "as is" without warranty of any kind.
