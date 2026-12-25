# YTM Desktop by Rika

All-in-one Windows desktop app for YouTube Music with Widevine DRM playback, built-in adblocking, SponsorBlock, YouTube NonStop, Return YouTube Dislike, a 10-band equalizer, custom themes, a Mini-Player, and integrated [ytm-rpc](https://github.com/Rikaremu/ytm-rpc) Discord Rich Presence and Listen Along.

## What it does

- Plays YouTube Music in a frameless dark desktop window backed by castLabs Electron for Content Security (`+wvcus`) so Widevine DRM tracks and AAC/Opus audio work out of the box.
- Signs into Google accounts cleanly inside an isolated persistent session (`persist:ytm`) using Firefox headers strictly on Google Auth endpoints, an adblocker bypass on sign-in pages, and a one-click Reset Login Session button if Google ever asks for a fresh login.
- Blocks audio, video, and banner ads with two layers: `@ghostery/adblocker-electron` (`fromPrebuiltAdsOnly`) at the network level and a main-world pruner that strips ad slots from `/youtubei/v1/player` and `/youtubei/v1/next` responses.
- Skips non-music intros, outros, sponsors, and self-promo via SponsorBlock's k-anonymity 4-character SHA-256 prefix API, with a corner toast and an Undo button if a skip jumps too far.
- Keeps long listening sessions playing with YouTube NonStop (refreshes YouTube's internal idle timestamp and auto-confirms "Video paused. Continue watching?" prompts) and restores community dislike counts on the player bar through Return YouTube Dislike.
- Integrates Rika's companion bridge (`ytm_bridge.exe`, `ytm-rpc` v1.5.2 onedir runtime) directly into the app so Discord Rich Presence works immediately with speed-scaled progress bars, a toggleable **Playback Speed Badge** (`1.25×`), customizable **Sidebar Display** (`Song Title` / `Artist Name` / `App Name`), **Discord App Name** (`YT Music` / `YouTube`), automatic **Album Name** metadata, opt-in **Clean Track Titles**, clickable track/artwork links, hardened Master-to-Slave failover, live Discord & Listen Along status (including inline Tunnel Retry and 1-click Reset RPC), customizable Discord status toggles (Session Timer, Show When Paused with 10m idle timeout, Search Lyrics button), and zero separate installer. Tracks stay synced even when minimized to the taskbar or Windows system tray, and Listen Along (opt-in, off by default, offering **YT Sync** with 0.05× native speed + smooth ±0.05× PLL drift sync & RTT/2 ping compensation OR optional **Live Audio WebRTC P2P** Hi-Fi stereo Opus streaming at `96`/`128`/`192` kbps with 0 ms ad muting, editable **Max Listeners**, HTTP/2 over TCP 443 for ISP/CGNAT reliability, Cloudflare DoH DNS warmup checks before revealing the link, 429 cooldown protection, dynamic blurred album-art ambient backdrop, live floating reactions on both listener & host screens, optional Host Display Name, Up Next queue preview, optional Room Password, and optional Custom Cloudflare Tunnel) downloads `cloudflared.exe` on demand the first time you turn it on.
- Adds desktop controls and comforts: a docked **Synced Karaoke Lyrics** drawer powered by LRCLIB with automatic **YouTube Music built-in Lyrics fallback** for niche/indie/Vocaloid tracks (click any synced line to seek, `-0.5s`/`+0.5s` timing offset controls, and JP/KR **Lyrics Romanization**), native **Picture-in-Picture** floating video button in the titlebar, DRM-safe **Smooth Fade Transitions** between tracks, **Precise & Exponential Volume** (logarithmic low-end curve + scroll-wheel fine steps), **Custom Playback Speed & Pitch Control** (`0.0625×`–`16×` with optional pitch shift), **Skip Disliked Songs**, **Artist / Track Blocklist ("Trash Bin")**, **Disable Autoplay on Launch**, **Resume Last Track & Timestamp**, **Auto-Pause on Lock Screen (`Win+L`)**, **Fullscreen Focus Mode (`F11`)**, **Add Songs to Top of Playlist**, **Audio Output Device Picker** (`setSinkId`), **Audio Stream Info** readout, a **Precision A–B Section Loop** (`mm:ss.mmm` + manual inputs), **0–9 Hot-Cue Sampler & Pitch Pads**, **Playlist Tools** (`Ctrl+F` filter, **Reverse / Latest–Oldest**, **Most Played / Least Played / Recently Played** powered by the 100% local **Listening Stats Tracker**, **True Fisher–Yates Shuffle**, **Discovery Shuffle**, **Duplicate Detector**, and **Like All**), **Playlist Importer** (CSV / Exportify / M3U / text), **Open Any YouTube / Spotify / SoundCloud / Apple Music / Bandcamp Link** (play niche and non-music YouTube uploads natively inside YTM — with repaired real thumbnails on non-music playlist rows, live YouTube results in the search dropdown, a scrollable 20-result **More from YouTube** shelf, and **Up Next** queue merging — plus instant cross-platform link matching), a **Custom Sleep Timer** (`1–480m`, **After N tracks**, optional fade-out, and **Pause** vs. **Quit**), expandable per-addon config panels (SponsorBlock, RYD format/ratio bar, Adblocker cache refresh, Captions Selector & Video Quality Lock), opt-in **Last.fm** & **ListenBrainz** scrobbling, an opt-in loopback-only **OBS Browser Source Overlay & Local Companion API** (`127.0.0.1`, silky 60fps monotonic progress bar), `ytmd://` **Deep Links**, silent **Track Notifications**, expanded customizable **Global Hotkeys** (14 actions), **Settings Backup/Restore & Pear Desktop Migration**, live window title with **1-click Copy Song Link**, saved window bounds & persistent zoom (`Ctrl +/-/0`), Windows taskbar hover controls (Previous, Play/Pause, Next), an always-on-top **Mini-Player** with Shuffle/Repeat controls, drag-to-scrub progress bar, optional live synced lyrics, and scroll-wheel volume, a 5-tab settings popover with Quick Search, an opt-in DRM-aware **10-Band Equalizer + Audio FX Rack** (100%–1000% Volume Booster with Soft Limiter, Reverb, De-esser, Dynamics Compressor, Stereo Width/Mono, Skip Dead Silence, Real-Time Visualizer, and presets), theme presets (Default YTM, Pure OLED, Emerald Dark, Midnight Blue, and **Dynamic Album** artwork-adaptive colors), **UI & Visual Addons** (Song-Only / Hide Video, Ambient Glow, Blur Navbar, Compact Sidebar, Hide Podcasts, Low-Power Mode, Unobtrusive Player), **Custom CSS & Reusable Templates** (with built-in starters, 1-click **Save Current Song Colors**, and JSON/CSS export & import), hardware media keys, minimize to system tray, Start with Windows + Start Minimized to Tray, and automatic SHA-256 verified GitHub release updates.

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
Get-FileHash -Algorithm SHA256 ".\YTM.Desktop.by.Rika.Setup.1.4.0.exe"
```

- Latest release (`v1.4.0`, `YTM.Desktop.by.Rika.Setup.1.4.0.exe`)
  - SHA-256: `9ce3b6f036508ca92f05fb820c3aa470da9c36c517188bc0e77a5c3270013c38`
  - VirusTotal: [View report](https://www.virustotal.com/gui/file/9ce3b6f036508ca92f05fb820c3aa470da9c36c517188bc0e77a5c3270013c38)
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
