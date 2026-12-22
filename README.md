# YTM Desktop by Rika

All-in-one Windows desktop app for YouTube Music with Widevine DRM playback, built-in adblocking, SponsorBlock, YouTube NonStop, Return YouTube Dislike, a 10-band equalizer, custom themes, a Mini-Player, and integrated [ytm-rpc](https://github.com/Rikaremu/ytm-rpc) Discord Rich Presence and Listen Along.

## What it does

- Plays YouTube Music in a frameless dark desktop window backed by castLabs Electron for Content Security (`+wvcus`) so Widevine DRM tracks and AAC/Opus audio work out of the box.
- Signs into Google accounts cleanly inside an isolated persistent session (`persist:ytm`) using Firefox headers strictly on Google Auth endpoints, an adblocker bypass on sign-in pages, and a one-click Reset Login Session button if Google ever asks for a fresh login.
- Blocks audio, video, and banner ads with two layers: `@ghostery/adblocker-electron` (`fromPrebuiltAdsOnly`) at the network level and a main-world pruner that strips ad slots from `/youtubei/v1/player` and `/youtubei/v1/next` responses.
- Skips non-music intros, outros, sponsors, and self-promo via SponsorBlock's k-anonymity 4-character SHA-256 prefix API, with a corner toast and an Undo button if a skip jumps too far.
- Keeps long listening sessions playing with YouTube NonStop (refreshes YouTube's internal idle timestamp and auto-confirms "Video paused. Continue watching?" prompts) and restores community dislike counts on the player bar through Return YouTube Dislike.
- Integrates Rika's companion bridge (`ytm_bridge.exe`, `ytm-rpc` v1.4.1 onedir runtime) directly into the app so Discord Rich Presence works immediately with `"Listening to [Song Title]"` sidebar display, clickable track/artwork links, live Discord & Listen Along status (including Master/Slave sync and 1-click Reset RPC), customizable Discord status toggles (Session Timer, Show When Paused, Search Lyrics button), and zero separate installer. Tracks stay synced even when minimized to the taskbar or Windows system tray, and Listen Along (opt-in, off by default, with live reactions, Up Next queue preview, optional Room Password, and optional Custom Cloudflare Tunnel) downloads `cloudflared.exe` on demand the first time you turn it on.
- Adds desktop controls and comforts: a docked **Synced Karaoke Lyrics** drawer powered by LRCLIB (click any line to seek, plus `-0.5s`/`+0.5s` timing offset controls), DRM-safe **Smooth Fade Transitions** between tracks, **Precise & Exponential Volume** (logarithmic low-end curve + scroll-wheel fine steps), **Playback Speed & Pitch Control** (`0.5×`–`2.0×` with optional pitch shift), **Skip Disliked Songs**, **Disable Autoplay on Launch**, **Audio Output Device Picker** (`setSinkId`), an **A–B Section Loop** (`Set A` / `Set B`), **Search & Sort Inside Playlists** (`Ctrl+F` filter bar), **Playlist Importer** (CSV / Exportify / M3U / text — opens matched queues directly inside YouTube Music), **Open Any YouTube Video or Search** (play niche and non-music YouTube uploads natively inside YTM — from pasted link preview cards, live YouTube results inside the search dropdown and `/search` page, greyed-out non-music rows inside playlists, or the **Up Next** queue sidebar), a **Sleep Timer** (`15m`–`60m` or end of track), opt-in **Last.fm** & **ListenBrainz** scrobbling, an opt-in loopback-only **OBS Overlay & Local Companion API** (`127.0.0.1`), `ytmd://` **Deep Links**, silent **Track Notifications**, customizable **Global Hotkeys**, live window title with **1-click Copy Song Link**, saved window bounds & persistent zoom (`Ctrl +/-/0`), Windows taskbar hover controls (Previous, Play/Pause, Next), an always-on-top **Mini-Player** with optional live synced lyrics and scroll-wheel volume, a 4-tab settings popover, an opt-in DRM-aware 10-band graphic equalizer, theme presets (Default YTM, Pure OLED, Emerald Dark, Midnight Blue, and **Dynamic Album** artwork-adaptive colors) plus Custom CSS, hardware media keys, minimize to system tray (with Copy Song Link, Reset Discord RPC, and Check for Updates quick actions), Start with Windows + Start Minimized to Tray, and automatic GitHub release updates (downloaded and SHA-256 verified in the background, installed with one click on **Restart & update**, plus a refresh button beside the version label in Settings).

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

<!-- LATEST_VERIFICATION_START -->
```powershell
Get-FileHash -Algorithm SHA256 ".\YTM.Desktop.by.Rika.Setup.1.2.8.exe"
```

- Latest release (`v1.2.8`, `YTM.Desktop.by.Rika.Setup.1.2.8.exe`)
  - SHA-256: `64b83e40342fd37e21ab78896e499a454c11653b9e641304ad77d0d9bcb67b3f`
  - VirusTotal: [View report](https://www.virustotal.com/gui/file/64b83e40342fd37e21ab78896e499a454c11653b9e641304ad77d0d9bcb67b3f)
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

- **Smooth Real-Time Progress Bars (Bug Fix):** Eliminate jitter / backward-forward jumps on the OBS overlay and other synced progress bars by smoothly interpolating playback time between updates (using monotonic elapsed time + drift threshold clamping, snapping only on real seeks, track changes, or pauses).
- **Add Songs to Top of Playlist:** Option to insert newly added tracks at the top of a YouTube Music playlist (instead of wherever YouTube Music appends them).
- **Local Audio Stem Splitter (Maybe / DRM-Safe Only):** Optional offline stem separation strictly for user-supplied local audio files (e.g. `.mp3`/`.wav`/`.flac`) — never ripping or capturing YouTube Music streams. Will be dropped if it risks conflicting with DRM or YouTube's Terms of Service.
- **Custom CSS Templates:** Save, name, switch between, and export/import reusable Custom CSS snippets as templates, and include the built-in theme presets as starter templates users can duplicate and customize.
- **UI Copy & OBS Setup Hint Polish:** Clean up the `"More from YouTube"` shelf subtitle (replace `"Niche & non-music uploads playable right here"` with shorter, cleaner copy) and add explicit OBS instructions in Settings (add as a **Browser** source in OBS: `Sources → + → Browser`, paste the Overlay URL, recommended size `420 × 110`).
- **Scrollable "More from YouTube" Results:** Allow scrolling / loading more YouTube video results inside the **More from YouTube** shelf on `/search` (instead of capping at 5) so extra-niche uploads are easier to find.
- **Mini-Player Shuffle & Loop Controls:** Add Shuffle and Repeat/Loop toggle buttons directly to the Mini-Player.
- **Linux Support:** AppImage / `.deb` builds, Linux `ytm_bridge` binary, on-demand Linux `cloudflared`, and native MPRIS media controls.

## Contributing

Bug reports, feature ideas, and pull requests are welcome.

- Found a bug or a YouTube Music layout change? Open an [Issue](https://github.com/Rikaremu/ytm-desktop/issues).
- Want to submit a fix or improvement? Fork this repo on GitHub and open a pull request back to `Rikaremu/ytm-desktop`. Contributions are accepted under the same [GNU GPL v3.0](LICENSE) license.
- If you find YTM Desktop useful and want to leave an optional tip, you can support development on [Buy Me a Coffee](https://buymeacoffee.com/rikarem). Tips are strictly voluntary personal support and are never payment for YouTube, SponsorBlock, or any third-party service.

## License

Copyright (c) 2026 Rika (`Rikaremu`). Licensed under the **GNU General Public License v3.0 or later** (`GPL-3.0-or-later`).

You are free to use, study, share, and modify this software under the terms of [LICENSE](LICENSE). Any modified or redistributed versions must remain open source under GPLv3, include corresponding source code, and preserve original copyright notices. See [THIRD_PARTY_LICENSES.txt](THIRD_PARTY_LICENSES.txt) for upstream open-source and external API notices.

YTM Desktop by Rika is an independent, unofficial desktop wrapper and is not affiliated with or endorsed by Google LLC, YouTube, Discord Inc., Cloudflare, Inc., Ghostery, SponsorBlock, Return YouTube Dislike, LRCLIB, Last.fm, or ListenBrainz / MetaBrainz Foundation. Provided "as is" without warranty of any kind.
