# YTM Desktop by Rika Changelog

## Date: 2026-12-25 (v1.4.1 — ytm-rpc v1.5.2 Bridge: 0.05× Smooth PLL Sync, Optional WebRTC Live Audio P2P Mode, YTM Built-In Lyrics Fallback, Picture-in-Picture & Full Security Hardening)

### Bundled Companion Bridge (`ytm-rpc` v1.5.2)
- **Upgraded Bundled `ytm_bridge.exe` Runtime to `ytm-rpc` v1.5.2:**
  - **0.05× Native Playback Speed & Smooth PLL Drift Sync (YT Sync):** Listen Along rooms now lock YouTube's 0.05× speed steps natively (e.g. `1.15×`, `1.65×`), smoothly nudge in-between speeds (e.g. `1.69×`) with ±0.05× PLL micro-adjustments, compensate for WebSocket RTT/2 network latency, and include listener **Sync Offset** + **Beat Glow** controls and faster Cloudflare tunnel startup.
  - **Speed-Scaled Discord Rich Presence Progress Bars & Playback Speed Badge:** Discord progress bars now advance at your actual playback speed (`0.25×`–`2×+`), with a new **Playback Speed Badge** toggle under **Settings → Social → Discord** (on by default) to show or hide the `1.25×` speed tag when not at `1×`.
  - **Tunnel & Bridge Security Hardening (`v1.5.2`):** Includes per-client sliding-window WebRTC signaling rate limits (`RTC_JOIN`/`RTC_FAILED`/`RTC_SIGNAL`), strict SDP & ICE candidate validation, separated unauthenticated pending-socket cap (`20` with `30s` auth timeout) + WebSocket reject deadlock fix, `CF-Ray`-verified `CF-Connecting-IP` handling, and automatic stale ad-muted state clearing on page refresh/navigation.
  - **Slave→Master Failover Hardening:** Secondary (`Slave`) bridge instances no longer overwrite an active Master's Listen Along tunnel or active Discord presence on startup `READY`, and cleanly replay local RPC/Listen Along settings if promoted to Master.

### Added
- **Optional Live Audio Mode (WebRTC P2P Streaming · Beta):** Added a **Sync Mode** selector under **Settings → Social → Listen Along** to choose between **YT Sync (0.05× + PLL · Recommended)** and **Live Audio (WebRTC P2P · Beta)**. Live Audio captures the app's active player audio (`captureStream()`) and broadcasts Hi-Fi stereo Opus (`96` / `128` / `192` kbps, `contentHint = "music"`, FEC enabled, DTX off) across a 1→4→16 P2P tree signaled over `ytm_bridge.exe`, with clean MSE track-change recapture, silence watchdog, instant 0 ms ad muting (`HOST_AD_STATE`), and automatic YT Sync fallback for strict CGNAT listeners.
- **Editable Max Listeners:** Added a **Max Listeners** control under **Settings → Social → Listen Along** (auto-capped at `200` on Cloudflare YT Sync, or customizable up to `10,000` in Live Audio P2P mode), with smart-number parsing for typo-proof numeric input.
- **YouTube Music Built-In Lyrics Fallback:** When LRCLIB has no match for an indie, Vocaloid, or remix track, the Lyrics drawer (and Mini-Player lyrics strip) automatically falls back to YouTube Music's own built-in Lyrics tab with zero API keys and shows the lyrics source in the drawer footer.
- **Picture-in-Picture Floating Video:** Added a native Chromium Picture-in-Picture button to the top titlebar (next to Lyrics & Mini-Player) that pops out any playing music video into an always-on-top floating window (`video.requestPictureInPicture()`) and highlights while active.

### Security
- **Comprehensive Security Hardening Sweep:**
  - **Encrypted Local Secrets at Rest (Windows DPAPI):** Optional credentials (`roomPassword`, `customTunnelToken`, Last.fm secret/session key, ListenBrainz token) in `settings.json` are now encrypted via Electron `safeStorage` (Windows DPAPI) with automatic transparent migration of existing plaintext files.
  - **Least-Privilege IPC & Strict Frame/URL Isolation:** Split IPC authorization strictly across `popover`, `shell`, `lyrics`, and `ytmView` with `mainFrame` + exact URL/origin verification; eliminated plaintext credential leaks on rejected updates and Hot-Cue saves; locked `mainWindow`, `popoverView`, and `lyricsView` against `file://`/external/drag-and-drop navigations; and switched `ytm-preload` ↔ `ytm-main-world` to a private one-time `MessageChannel` with closed Shadow DOM roots and `ev.isTrusted` input checks.
  - **Session Permission & Navigation Lockdown:** Denied all browser permissions by default (camera, mic, geolocation, clipboard-read, HID/USB/serial) on both `persist:ytm` and default Electron sessions, allowing only Widevine EME (`mediaKeySystem`), `fullscreen`, and sanitized clipboard write on YouTube origins; restricted in-app navigation to HTTPS YouTube/Google origins and guarded auth popups recursively.
  - **Verified Downloads & SSRF / DoS Defense:** Hardened `cloudflared.exe` downloads with GitHub Release SHA-256 + Windows Authenticode (`Cloudflare`) verification, manual HTTPS redirect pinning, `"wx"` randomized temp files, and size caps; fixed updater URL path-traversal normalization + pre-launch SHA-256 TOCTOU re-verification; blocked cross-domain/loopback SSRF redirects and unbounded response buffering on external music link lookups & album artwork fetches; hardened OBS Companion API against DNS rebinding (`Host` validation), removed wildcard CORS, and added a strict CSP (`/overlay.js`); gated inbound WebRTC signaling (`RTC_ASSIGN`) to active WebRTC mode with peer/SDP/ICE validation; rejected IPv4 literals in tunnel URLs and pruned planted top-level DLLs in the bridge staging directory; sanitized untrusted settings backups and Custom CSS (`@import` / remote `url()`); and fixed prototype-key collisions in local stats & hot-cues plus CI workflow shell quoting.

### Fixed
- **Full-Sweep Stability & Edge-Case Fixes:** Fixed Slave bridge instances getting stuck in `"warming"` when reading Master's active Quick Tunnel; gated hidden Lyrics drawer lookups so LRCLIB/YTM lyrics requests only fire when the Lyrics drawer or Mini-Player lyrics strip is actually open (and stopped permanently caching transient HTTP 5xx/429/network errors); restored Mini-Player unsynced-lyrics click & album-art double-click inside `-webkit-app-region: drag`; hardened WebRTC track-swap recaptures & silence watchdog cancellation; prevented Skip Dead Silence from fast-forwarding Widevine DRM tracks; kept Hot-Cue speed/pitch overrides active until track change or manual speed change; isolated Sleep Timer fade-out from Smooth Fade; skipped hidden conditional blocks in Settings Search; serialized concurrent CSS injections; guarded `ytmd://search/` against malformed percent-encoding, double-clicked Restart-to-Update installs, and destroyed `webContents` in the adblocker.

## Date: 2026-12-23 (v1.4.0 — ytm-rpc v1.5.0 Bridge, Audio FX Rack & 1000% Volume Booster, 0–9 Hot-Cues, True Shuffle & Discovery, Cross-Platform Links, UI Tweaks, Lyrics Romanization & Per-Addon Settings)

### Bundled Companion Bridge (`ytm-rpc` v1.5.0)
- **Upgraded Bundled `ytm_bridge.exe` Runtime to `ytm-rpc` v1.5.0:** Includes automatic Master-to-Slave failover, the false-429 checksum hotfix (`v1.4.2.1`), 10-minute idle paused-presence auto-timeout, Listen Along ambient blurred artwork backdrop with improved contrast, background-tab drift sync (`1500ms`), and one-click Resync (`R`) + listener keyboard shortcuts (`M`/`V`/`R`/`1–6`).
- **Richer Discord & Listen Along Controls:** Added **Sidebar Display** (`Song Title` / `Artist Name` / `App Name`), **Discord App Name** (`YT Music` / `YouTube` via dedicated `youtube_client_id`), **Clean Track Titles** toggle, automatic **Album Name** (`large_text`) extraction from MediaSession, **Host Display Name** (`with <Name>`), and **Host On-Screen Reaction Toasts** floating friends' emoji reactions inside the app.

### Fixed
- **Non-Music Playlist Thumbnails (`(!)` Placeholder Fix):** Replaced YouTube Music's `(!)` error placeholder on non-music playlist rows with their real `i.ytimg.com` YouTube thumbnail and a subtle dark hover play badge (`▶`).
- **Listen Along "Warming Up Link…" DNS Propagation Check:** Polls Cloudflare DoH (`cloudflare-dns.com/dns-query`) until newly minted `*.trycloudflare.com` quick tunnels resolve before revealing the clickable link, preventing premature `"Server not found"` (`NXDOMAIN`) caching for friends.
- **Custom CSS Template Save/Capture Handler:** Fixed two internal settings update calls in the Custom CSS template import and capture handlers.

### Added
- **Volume Booster (100%–1000%) & Expanded Audio FX Rack:** Added opt-in DRM-aware Web Audio DSP effects under the Equalizer tab — Volume Booster with Soft Limiter, procedural Hall/Concert Reverb (room size & wet mix), 6.5 kHz vocal De-esser, Dynamics Compressor, Stereo Width / Mono downmix, Skip Dead Silence, Real-Time Audio Visualizer bars above the player bar, and built-in FX presets.
- **0–9 Hot-Cue Sampler & Pitch Pads:** Toggleable per-track hot cues (`Shift+0–9` saves current timestamp & speed/pitch; press `0–9` while listening to jump/trigger live, plus a 0–9 pad grid in Settings).
- **Precision A–B Section Loop (`mm:ss.mmm`) & Manual Timestamp Inputs:** Upgraded A–B section looping to millisecond precision with manual `A` / `B` timestamp inputs alongside `Set A` / `Set B` / `Clear`.
- **Custom Playback Speed (`0.0625×`–`16×`) & Custom Sleep Timer:** Added a manual speed input beyond the slider range, plus custom sleep timer minutes (`1–480m`), **After N tracks** (`1–20`), optional smooth **Fade out**, and **Pause** vs. **Quit app** actions.
- **True Fisher–Yates Playlist Shuffler, Duplicate Detector, Discovery Shuffle, Extra Sort Modes & Album Like All:** Upgraded the Playlist Tools bar with **🔀 True Shuffle** (unbiased Fisher–Yates full queue), **✨ Discover** (seed-based fresh track recommendations), a **`N dupes`** duplicate-filter chip, **♡ Like All** on playlists and albums, and expanded sort options (**Reverse order / Latest–Oldest**, **Most Played**, **Least Played / Unplayed**, **Recently Played**, and **Artist Z–A**).
- **Local Listening Stats Tracker (`stats.json`):** 100% local listening tracker recording play counts, listen duration, Top Tracks, and Top Artists (with Refresh, Export JSON, and Reset) inside **Settings → Tools** — also powering **Most Played / Least Played / Recently Played** sorting inside playlists.
- **Reorganized 5-Tab Settings & Upgraded Search:** Reorganized Settings into 5 clear tabs — **Social**, **Audio** (renaming Equalizer to cover EQ + FX Rack + Volume Booster + Speed + Fade + Output), **Tools** (Stats, Sleep Timer, A–B Loop, Hot-Cues, Blocklist, Links, Importer), **App** (Adblock/Enhancements, Behavior, Hotkeys, System, Backup/Migration), and **Themes** — with live match counts, auto-expanding `<details>` sections, and a clear button in Settings Search.
- **Cross-Platform Link Lookup (Spotify, SoundCloud, Apple Music, Bandcamp):** Paste links from Spotify, SoundCloud, Apple Music, or Bandcamp into YTM's search bar (or Settings URL box) to fetch public metadata via oEmbed / Open Graph and get an instant **`▶ Play Match in YTM`** card.
- **Dedicated Per-Addon Configuration Panels:** Added expandable settings under Adblocker (cache status + **Refresh Now**), SponsorBlock (auto-skip vs. manual prompt + Undo toast toggle), Return YouTube Dislike (`Compact` / `Exact` / `Like Ratio %` + mini ratio bar), plus **Captions Selector** (`Default` / `Always Off` / language) and **Video Quality Lock** (`Auto` / `144p`–`1080p`).
- **Artist / Track Blocklist ("Trash Bin"):** Permanently auto-skip blocked artists (including collaborations), track titles, or video IDs, with a 1-click **Block Current Artist** button.
- **Lyrics Romanization (JP/KR):** Added a **`Rom`** toggle in the Lyrics drawer header rendering Hepburn romaji / Revised Romanization sub-lines below Japanese Kana and Korean Hangul synced & plain lyrics.
- **Audio Stream Info ("Stats for Nerds" Lite):** Live codec, bitrate, sample rate, and loudness readout inside Settings → Playback.
- **Song-Only / Hide Video & Clean UI Toggles:** Added optional visual toggles under Settings → Themes — Song-Only / Hide Video, Ambient Glow Mode, Translucent Blur Navbar, Compact Icon Sidebar, Hide Podcasts, Low-Power Performance Mode, and Unobtrusive Player Bar.
- **Resume Last Track, Lock-Screen Auto-Pause, Fullscreen Focus (`F11`) & Expanded Global Hotkeys:** Added Resume Last Track & Timestamp on launch, Auto-Pause on Windows Lock Screen (`Win+L`), `F11` Fullscreen Focus Mode, and 11 additional optional global shortcuts (Volume Up/Down, Mute, Like/Dislike, Seek ±10s, Mini-Player, Lyrics, A–B Set A/B).
- **Settings Backup/Restore & Pear Desktop Migration:** Export/import full app settings JSON (automatically stripping passwords and API tokens) and safely migrate toggles from Pear Desktop (`th-ch/youtube-music`) `config.json`.

## Date: 2026-12-23 (v1.3.1 — ytm-rpc v1.4.2 Bridge with HTTP/2 Tunnels & 429 Protection, Settings Search & Grouped Layout, Mini-Player Drag-Scrub & Idle CPU Optimizations)

### Bundled Companion Bridge (`ytm-rpc` v1.4.2)
- **Cloudflare HTTP/2 Transport, Strict Registration & CGNAT 429 Cooldown:** Upgraded the bundled `ytm_bridge.exe` onedir runtime to `ytm-rpc` v1.4.2 (`--protocol http2` over TCP 443 + `TUNNEL_TRANSPORT_PROTOCOL=http2` env fallback, non-blocking registration wait that never publishes a dead `ENOTFOUND` URL, 90s Quick Tunnel 429 cooldown, and an inline **Retry** button on the Listen Along error banner).

### Fixed
- **Cloudflare Quick Tunnel Reliability Behind Strict ISPs / CGNAT (HTTP/2 Transport):** Passed `TUNNEL_TRANSPORT_PROTOCOL=http2` to the bundled bridge environment so `cloudflared.exe` connects over standard outbound TCP 443 (HTTPS) instead of UDP 7844 (QUIC), which is frequently dropped by CGNAT / residential ISPs.
- **Settings `Esc` Shortcut Actually Works:** Bound `Escape` to close the Settings popover (and Lyrics drawer), matching the existing `(Esc)` tooltip.
- **Idle CPU Optimizations:** Paused the Lyrics drawer highlight timer completely when the drawer is closed or hidden, added a fast early-return guard to the 100ms fade/A–B loop timer in `ytm-preload.js` when those features are off, and skipped the Mini-Player fallback interval while `requestAnimationFrame` is running.

### Improved
- **Cleaner Settings Organization & Quick Search:** Grouped Settings into clear section headers (`Discord`, `Listen Along`, `Scrobbling`, `OBS & Local API`, `Adblock & Enhancements`, `Audio & Playback`, `Tools & Playlists`, `Window & System`) and added a compact **Search settings…** bar at the top that filters across all tabs instantly.
- **Mini-Player Tactile Controls:** Added smooth **pointer drag-to-scrub** on the Mini-Player progress bar, **double-click album art** to expand back to the full window, and **click unsynced lyrics notice** to jump straight into the Lyrics drawer.
- **Lyrics Drawer Polish:** Matched active synced lyric highlight to your active Dynamic Album accent color and added a 1-click **Copy** button in the Lyrics header.
- **Playlist Filter Bar Reset Button:** Added a compact **Reset** button that appears whenever a playlist filter or non-original sort is active.

## Date: 2026-12-23 (v1.3.0 — Smooth Real-Time Progress Bars, Custom CSS Templates, Add to Top of Playlist, Scrollable YouTube Search & Mini-Player Shuffle/Loop)

### Fixed
- **Smooth Real-Time Progress Bars (OBS Overlay, Mini-Player & Synced Lyrics):** Fixed backward/forward jitter on the OBS Browser Source overlay (which previously reset its elapsed timer on every 1.2s poll) and added a shared monotonic `createProgressSmoother()` + `requestAnimationFrame` `scaleX()` renderer across the OBS overlay, Mini-Player, and synced Lyrics drawer. Progress bars now move as a smooth 60fps line and only snap on track changes, pause/resume, playback speed changes, or real seeks (`> 1.25s`).
- **UI Copy & OBS Setup Hint Polish:** Replaced the verbose `"Niche & non-music uploads playable right here"` subtitle on the **More from YouTube** shelf with a clean video count, and added explicit OBS Browser Source setup instructions (`Sources → + → Browser`, paste Overlay URL, recommended `420 × 110`) right inside Settings.
- **Avoid Extra Cloudflare Rate-Limit Retries:** Stopped the bridge tunnel poller immediately when Cloudflare reports a tunnel error (such as HTTP 429 rate-limiting) instead of firing an extra `TUNNEL_ON` retry into the cooldown window.

### Added
- **Add Songs to Top of Playlist:** Added an opt-in **Add Songs to Top of Playlist** toggle in Settings → Playback that prepends YouTube's native `ACTION_SET_ADD_TO_TOP` action when saving songs to a playlist so newly added tracks land at the top.
- **Custom CSS Templates (+ Built-in Theme Starters & Save Current Song Colors):** Added a template manager in Settings → Themes to save, name, switch, delete, and export/import (`.json` / `.css`) Custom CSS snippets, including the built-in theme presets (`Pure OLED`, `Emerald Dark`, `Midnight Blue`, plus a blank starter) and a 1-click **Save Current Song Colors** button to capture the active song's auto-adjusted Dynamic Album palette as a reusable template.
- **Scrollable "More from YouTube" Results:** Raised YouTube search results from 5 to up to 20 matches inside a compact scrollable container on `/search?q=...` so extra-niche uploads are easy to find without cluttering the page.
- **Mini-Player Shuffle & Repeat/Loop Controls:** Added Shuffle and Repeat (`Off` / `All` / `One`) buttons directly to the Mini-Player, synced live with YouTube Music's player bar.

## Date: 2026-12-23 (v1.2.8 — Non-Music Playlist Uploads in the Up Next Queue Sidebar)

### Fixed
- **Non-Music Uploads Missing from the Up Next Queue Sidebar:** YouTube Music's `WEB_REMIX /youtubei/v1/next` endpoint strips non-music YouTube uploads out of the **UP NEXT** queue panel even when they appear on the playlist page. The app now merges missing playlist items from a parallel same-origin `WEB /youtubei/v1/next` lookup (supporting private/unlisted playlists via `credentials: "include"`) in their exact playlist order while leaving every native YouTube Music entry untouched. Clicking any merged row plays it natively inside YouTube Music via the existing `WEB`-client fallback.

## Date: 2026-12-23 (v1.2.7 — YouTube Search Results in Menu, Playable Non-Music Playlist Rows, SPA Playlist Bar Fix & Cloudflared Orphan Sweep)

### Added
- **YouTube Video Search Results in Search Dropdown & Search Page:** Typing any regular search query in YouTube Music's top search bar now shows up to 4 playable regular YouTube matches right inside the search dropdown (under **YouTube Videos · Playable here**), and submitting a search prepends a collapsible **More from YouTube** shelf (up to 5 results) on `/search?q=...`. Clicking any result plays even niche or non-music uploads natively inside YouTube Music via the existing `WEB`-client fallback. Pasted YouTube URLs keep using the instant link preview card.
- **Playable Non-Music Videos in Playlists:** Non-music YouTube uploads (e.g. `People & Blogs`) inside playlists are no longer stuck greyed-out and unclickable on `music.youtube.com`. The app un-dims them and lets you click the thumbnail/title (or double-click the row) to play them natively inside YouTube Music via the same `WEB`-client fallback used for pasted links, while leaving the 3-dot menu, like buttons, and artist links untouched.

### Fixed
- **Playlist Tools Bar Missing After SPA Navigation:** `ytm-playlist-tools.js` now scans all `ytmusic-playlist-shelf-renderer` elements and attaches to the currently visible shelf (cleaning up any stray hidden bars) instead of picking a stale hidden shelf left behind by YouTube Music's SPA router.
- **Orphaned `cloudflared.exe` Cleanup:** Extended the path-scoped orphan process sweep in `bridge-manager.js` to also terminate any leftover `%APPDATA%\ytm-desktop\bridge\cloudflared.exe` on startup, Reset RPC, and after stopping a Listen Along session — matched strictly by exact executable path so standalone browser `ytm-rpc` tunnels are never affected.

## Date: 2026-12-21 (v1.2.6 — Fix Newly Saved Songs Not Showing in Playlists)

### Fixed
- **Songs Added to a Playlist Appeared to Be Missing:** The Playlist Tools bar (filter/sort) was physically re-sorting YouTube Music's own playlist rows, which pushed a freshly saved track from where YouTube Music placed it to the very bottom of the loaded list (often below the fold or not yet loaded in long playlists), even though YouTube Music had saved it successfully. Sorting is now purely visual (CSS `order`) and **Original order leaves YouTube Music's list completely untouched**, so newly saved songs show up exactly where YouTube Music puts them.

## Date: 2026-12-20 (v1.2.5 — ytm-rpc v1.4.1 Bridge, Stuck-RPC Recovery, Playback Navigation Fix & Daily QoL)

### Bundled Companion Bridge (`ytm-rpc` v1.4.1)
- **Live Discord & Listen Along Status (Master + Slave Sync):** Upgraded the bundled `ytm_bridge.exe` onedir runtime to `ytm-rpc` v1.4.1 (including Master→Slave UDP `GET_STATUS` sync). The titlebar pill and Settings now show **`No Discord`** / **`Waiting for Discord`** when Discord isn't running, display live Listen Along listener counts (**`Live · N`** / **`N listening`**), wait for Cloudflare tunnel registration before showing the link, and surface real tunnel errors (such as Cloudflare 429 rate-limiting or invalid custom tunnel tokens) immediately.
- **Listen Along Web Page Polish:** Includes YouTube IFrame Error 153 `Referrer-Policy` fix, live listener count badge, and MediaSession lock-screen metadata for guests.

### Fixed
- **Stuck / Orphaned Discord RPC & Sleep/Wake Drift:** Automatically cleans up orphaned `ytm-desktop\bridge\ytm_bridge.exe` processes on startup/reset (strictly matched by executable path so browser-extension bridges are never touched), adds a paused/stale idle `CLEAR` watchdog, resyncs on Windows sleep/wake & screen unlock, and adds a 1-click **Reset RPC** button in Settings and the System Tray.
- **Navigation Silently Blocked While Music Is Playing (`will-prevent-unload`):** Handled `ytmView`'s `will-prevent-unload` event so YouTube Music's active-playback `beforeunload` prompt can no longer silently abort the Home button, Reload, URL/YouTube link open, Playlist Importer queue launch, `ytmd://` deep links, or EQ recovery reloads.
- **Playlist Importer Stays Inside YouTube Music:** Added a 10s per-track search timeout so stalled searches can't hang imports, and resolved `watch_videos` (`TLGG...`) redirects directly into native `music.youtube.com/watch?v=...&list=...` queues instead of opening `www.youtube.com`.
- **ListenBrainz False-Scrobble & Retry Fixes:** Stopped counting paused time toward scrobble thresholds, skipped livestreams, rolled back failed scrobble attempts so transient blips retry cleanly, and pulled the app version dynamically for `User-Agent`.
- **Adblocker Filter List Auto-Refresh + CSP Safety:** Automatically refreshes `%APPDATA%\ytm-desktop\adblocker-ads.bin` every 7 days (falling back safely to the existing cache if offline) and catches Ghostery cosmetic Trusted Types CSP rejections.
- **Lyrics Drawer Duration Retry:** Retries LRCLIB once real track duration loads if the first playback tick fired with `duration: 0`.
- **In-App Update Download Retry:** Clicking **Retry download** after a transient failure retries the verified in-app download cleanly instead of opening the browser immediately.
- **Reduced Tray & Taskbar Churn:** Diffs `(title, artist, paused, videoId, rpcEnabled, miniMode)` so native Windows tray menus and taskbar thumbnail buttons only rebuild when state actually changes.

### Added
- **Update Check Refresh Button:** Added a spinning looping-arrow check-for-updates icon button right next to the version label in the Settings footer.
- **Remember Window Bounds & Maximized State:** Saves window size, position, and maximized state across restarts, clamped safely to active displays if monitors change.
- **Live Window Title & 1-Click Copy Song Link:** Window title updates to `Song — Artist · YTM Desktop by Rika`; click the center titlebar track label (or Tray → **Copy Song Link**) to copy a clean `music.youtube.com/watch?v=...` link.
- **System Tray Quick Actions:** Added **Copy Song Link**, **Reset Discord RPC**, and **Check for Updates**.
- **Lyrics Timing Offset (`-0.5s` / `0.0s` / `+0.5s`):** Adjust synced karaoke lyrics timing directly in the Lyrics drawer footer for music videos with intros/outros.
- **Persistent Zoom (`Ctrl +` / `Ctrl -` / `Ctrl 0`):** Zoom YouTube Music cleanly (`70%`–`150%`) and remember the zoom level across restarts.

## Date: 2026-12-18 (v1.2.4 — Native Playback for Non-Music YouTube Videos Inside YTM)

### Added
- **Play Non-Music YouTube Videos Directly Inside YouTube Music:** Public YouTube uploads outside the `Music` category (such as `People & Blogs`, `Gaming`, or `Film & Animation` remixes/loops) now play natively inside YouTube Music via a transparent same-session `WEB`-client fallback retry — with full YTM player controls, adblocking, Discord Rich Presence, Mini-Player, SponsorBlock, Fade, Speed, A–B Loop, and EQ, without ever opening `youtube.com`.
- **Search-Bar Card Play Button for Non-Music Videos:** Pasting any public YouTube video link into YTM's search bar now shows **`▶ Play in YTM`** (plus **`Open in Browser ↗`**) and plays straight inside YTM on click or Enter; genuinely private/deleted videos still fall back cleanly to the unavailable card.

## Date: 2026-12-18 (v1.2.3 — Live YTM Search-Bar Link Preview Card, Stay-in-YTM Non-Music Handling & Trusted Types Toast Fix)

### Added
- **Live YouTube Link Preview Card in YTM Search Bar:** Pasting or typing any YouTube/youtu.be link into YouTube Music's top search bar now shows an instant preview card right below the search box with the thumbnail, real title, channel, and one-click **`▶ Play in YTM`** (or press Enter to open automatically with an `"Opening in YouTube Music…"` banner).
- **Clickable Home Brand Button:** Clicking **YTM Desktop by Rika** in the top-left titlebar returns directly to YouTube Music Home from anywhere.

### Fixed
- **Never Hijacks the App to `youtube.com`:** Non-music YouTube uploads that YouTube Music refuses to play (such as `People & Blogs` videos) are now detected before navigation and never dump the window onto `www.youtube.com` or flash `"Video unavailable"`. Instead, you stay inside YouTube Music with a clean top card offering **`Search on YTM`** and **`Open in Browser ↗`**.
- **Trusted Types CSP Fix for Preload Overlays:** Replaced `.innerHTML` assignments in preload Shadow DOM overlays with pure DOM APIs (`replaceChildren()` / `createElement`), fixing SponsorBlock skip toasts and scroll-wheel volume toasts on `music.youtube.com`.

## Date: 2026-12-17 (v1.2.2 — Fix Mid-Song `ump.spsrejectfailure` Playback Error)

### Fixed
- **Mid-Song `"Something went wrong"` Playback Failure (`ump.spsrejectfailure`):** Stopped overriding Electron's native `User-Agent` on `music.youtube.com`, `www.youtube.com`, `googlevideo.com`, and `googleapis.com`, which was tripping YouTube's tightened SABR Stream Protection / BotGuard attestation ~30–45 seconds into playback. Firefox `User-Agent` + `sec-ch-ua*` stripping is now scoped strictly to Google Sign-In / Auth URLs so Google login continues working cleanly without interfering with playback.

## Date: 2026-12-17 (v1.2.1 — Mini-Player Lyrics Fix, Mid-Song Playback Stability & Instant Lyrics Drawer)

### Fixed
- **Mini-Player Live Synced Lyrics:** Fixed the Mini-Player lyric strip to read `lyricsClient`'s `{ found, synced, lines }` response shape cleanly (with explicit loading/plain/instrumental states and 200ms lyric tick).
- **Mid-Song `"Something went wrong"` Playback Error:** Prevented `applyAudioOutputDevice()` from calling `video.setSinkId("")` on default-sink `<video>` elements or re-invoking it in intervals, and left `video.playbackRate` / `preservesPitch` completely untouched when at default `1.0×` + Preserve Pitch.
- **Lyrics Drawer Toggle / Resize Lag:** Kept `ytmView` at full window width and switched both the right-docked Lyrics drawer and Settings popover to pre-mounted `setVisible()` overlays with bounds-diff caching so toggling Lyrics is instant with zero YouTube Music page reflow lag.

## Date: 2026-12-17 (v1.2.0 — ytm-rpc v1.4.0 Onedir Bridge, Playback & Volume Controls, Playlist Tools & Importer, Dynamic Theme, ListenBrainz, OBS Overlay & Deep Links)

### Bundled Companion Bridge (`ytm-rpc` v1.4.0 + Error 153 Fix)
- **Onedir `ytm_bridge.exe` Runtime (`_internal/`):** Upgraded the bundled bridge to `ytm-rpc` v1.4.0 onedir (`--onedir --noupx`) with recursive staging & stale-file pruning in `%APPDATA%\ytm-desktop\bridge` for faster startup/reconnect and elimination of onefile Defender false positives.
- **Discord Sidebar Song Title & Clickable Links:** Discord's member list now shows `"Listening to [Song Title]"` (`StatusDisplayType.DETAILS`), and clicking the track title or cover art on Discord opens the song directly.
- **Customizable Discord Status Settings:** Added **Session Timer** (default on), **Show When Paused** (`⏸ Paused` badge), and **Search Lyrics Button** (Genius link when Listen Along is off) toggles in Social settings.
- **Listen Along Live Reactions, Up Next Queue & Error 153 Fix:** Added live floating emoji reactions, a collapsible **Up Next** queue preview fed directly from YouTube Music's active queue, and `strict-origin-when-cross-origin` Referrer-Policy to fix YouTube IFrame Error 153.
- **Custom Cloudflare Tunnel Support:** Added optional **Custom Cloudflare Tunnel** settings (`https://` custom domain + Cloudflare Tunnel token passed strictly via `TUNNEL_TOKEN` env var) for a permanent Listen Along URL.

### Added (Desktop Features)
- **Precise & Exponential Volume Control:** Opt-in logarithmic low-volume curve plus configurable `1%`/`2%`/`5%` scroll-wheel fine steps over the player bar, album artwork, and Mini-Player (100% DRM-safe).
- **Playback Speed & Pitch Control:** Adjustable `0.5×`–`2.0×` playback rate with `1.0×` reset and **Preserve Pitch** toggle via native `video.playbackRate` / `video.preservesPitch`.
- **Skip Disliked Songs & Disable Autoplay on Launch:** Opt-in toggles to auto-skip previously disliked tracks in mixes/radio and keep playback paused on startup.
- **Audio Output Device Picker:** Switch speakers, headphones, or virtual audio cables from Playback settings via Chromium's native `setSinkId`.
- **Search & Sort Inside Playlists:** Native-styled Shadow DOM toolbar (`Ctrl+F`) injected on playlist pages to filter loaded tracks by title/artist/album and sort reversibly by Original Order, Title, Artist, or Duration.
- **Playlist Importer:** Import Spotify/Exportify CSV, M3U, or plain `Artist - Title` track lists, match tracks against YouTube Music with live progress & cancel, and open a playable queue in one click.
- **Dynamic Album Color Theme:** New 5th theme preset that extracts vibrant dark-mode colors from the currently playing album artwork and adapts both YouTube Music and the app titlebar.
- **Mini-Player Live Synced Lyrics & Scroll Volume:** Optional live karaoke lyric strip (`360×142`) and scroll-wheel volume overlay toast inside the floating Mini-Player.
- **Start Minimized to Tray & Custom Global Hotkeys:** Boot silently into the system tray (`--hidden`) and customize system-wide Play/Pause, Previous, and Next shortcuts with a live keybind recorder.
- **ListenBrainz Scrobbling:** Opt-in open-source scrobbling using a single user token (`playing_now` + official listen thresholds; token stripped from YTM renderer).
- **OBS Overlay & Local Companion API (Opt-In):** Strictly loopback-only (`127.0.0.1`) HTTP server serving `/api/now-playing` JSON and a transparent `/overlay` Browser Source for OBS/Streamlabs/Stream Deck.
- **Deep Links (`ytmd://`):** Registered `ytmd://` protocol supporting `ytmd://watch?v=`, `ytmd://play/`, `ytmd://playlist?list=`, `ytmd://search?q=`, and `ytmd://open?url=`.

## Date: 2026-12-16 (v1.1.1 — Shortened YouTube URL Fix, Search Bar Redirect & Unavailable-Video Fallback)

### Fixed
- **Shortened & copy-pasted YouTube links (`youtu.be/...`):** Hardened `extractYoutubeVideoId` and `buildYoutubeNavTarget` to handle protocol-less links (`youtu.be/obLSGG-oEyw`, `music.youtube.com/watch?v=...`), `www.youtu.be` / `m.youtu.be` / `youtube-nocookie.com`, wrapped quotes/Discord `<...>` brackets, invisible zero-width Unicode chars (`\u200B`/`\uFEFF`), share text containing a URL, `/shorts/`, `/v/`, `/attribution_link`, playlist URLs (`?list=...`), and `?t=` start timestamps. Raised the input limit to 500 chars and hardened `loadYtm` against redirect abort rejections.
- **Non-music YouTube video fallback:** When opening a niche/non-music YouTube link causes `music.youtube.com` to show `"Video unavailable"`, the app now automatically switches to `https://www.youtube.com/watch?v=<id>` inside the window so playback works cleanly.

### Added
- **YouTube Music top search bar link redirect:** Pasting any `youtu.be/...` or `youtube.com/...` URL directly into YouTube Music's own top search bar now opens the track or playlist immediately instead of running a text search.

## Date: 2026-12-16 (v1.1.0 — Auto-Updates, Offline Recovery, Synced Lyrics, Smooth Fade, Sleep Timer, A–B Loop & Last.fm)

### Added
- **Synced Karaoke Lyrics Drawer:** Toggleable right-side lyrics drawer powered by LRCLIB with live auto-scrolling karaoke highlight, click-to-seek on any synced line, plain-lyrics fallback, and instrumental detection.
- **DRM-Safe Smooth Fade Transitions:** Opt-in smooth volume fade-out at track end and fade-in on track start (1s–6s configurable) using native `video.volume` so it never touches Web Audio and works cleanly on Widevine DRM tracks.
- **Sleep Timer:** Pause playback automatically after `15m`, `30m`, `45m`, `60m`, or at the **End of the current track**, with a live titlebar countdown pill.
- **A–B Section Loop:** Loop any custom segment of a song (`Set A` / `Set B` / `Clear` in Playback settings) with automatic reset on track change.
- **Play / Search Any YouTube Video in YTM:** Paste any YouTube URL or video ID to open it directly inside YouTube Music (`music.youtube.com/watch?v=...`), or search regular YouTube inside the app and click **`Open in YTM`** in the titlebar once you find a niche upload.
- **Last.fm Scrobbling:** Opt-in official Last.fm API integration (bring-your-own free Last.fm API key/secret, browser auth, Now Playing, and official scrobble rules).
- **Track Notifications & Global Hotkeys:** Opt-in silent Windows toast notifications on track change while unfocused, and opt-in global shortcuts (`Ctrl+Alt+Space`, `Ctrl+Alt+Left`, `Ctrl+Alt+Right`).
- **Automatic updates:** When a newer GitHub release exists, the installer is downloaded in the background and verified against the SHA-256 digest GitHub publishes for the asset (a mismatch is discarded and never run). The titlebar pill and Settings banner then show **Restart & update**. Clicking it closes the app, runs the installer silently, and reopens the new version, with no prompts.

### Fixed
- **Launching with Windows before the network is up:** A failed or offline-rendered YouTube Music page is now reloaded automatically (with backoff) as soon as connectivity returns, instead of staying dead until the app was restarted. The update check, ad-filter download, and **Listen Along Cloudflare tunnel** (`TUNNEL_ON`) are also automatically retried on reconnect (and once after 15s if `cloudflared.exe` exited early while DNS/WAN was still coming up), and the ad-filter download no longer holds up the first page load.

## Date: 2026-12-09 (v1.0.2 — Relicense to GNU GPL v3.0)

### Changed
- **Open-Source License (GPL-3.0-or-later):** Switched the project and packaged installer license from Source-Available Freeware to the official **GNU General Public License v3.0 or later** (`GPL-3.0-or-later`) in `LICENSE`, `package.json`, `README.md`, and `THIRD_PARTY_LICENSES.txt`.

## Date: 2026-12-09 (v1.0.1 — Custom Desktop & Start Menu Shortcut Icons)

### Fixed
- **Desktop & Start Menu Shortcut Icons:** Bundled `assets/icon.ico` to `resources/icon.ico` and added an NSIS `customInstall` hook (`build/installer.nsh`) that points both Desktop and Start Menu shortcuts to our custom crimson app icon (and refreshes Windows Explorer's icon cache) without mutating castLabs' signed Electron executable (`Widevine VMP` remains intact).

## Date: 2026-12-08 (v1.0.0 — Initial Windows Release)

### Core Desktop Wrapper & Playback
- Built on castLabs Electron for Content Security (`v45.5.0+wvcus`) with unmutated binary packaging (`signAndEditExecutable: false`, `disableAsarIntegrity: true`) so Widevine CDM and AAC/Opus audio work cleanly on Windows x64.
- Added frameless `#030303` window with a 36px custom titlebar (Back/Forward/Reload, live now-playing ticker, RPC status pill, Mini-Player toggle, Settings button, and Maximize/Restore window controls).
- Added always-on-top `360×116` Mini-Player with artwork, Play/Pause/Prev/Next controls, and a scrubbable progress bar.
- Hardened Google Sign-In in an isolated persistent session (`persist:ytm`) using Firefox headers strictly on Google Auth and `/signin` handoff URLs, Ghostery auth-host bypass, popup allowlisting, and a one-click Reset Login Session button.

### Adblocking, SponsorBlock, NonStop & Dislikes
- Added two-layer adblocking: `@ghostery/adblocker-electron` (`fromPrebuiltAdsOnly`) plus a main-world JSON pruner for `/youtubei/v1/player` and `/youtubei/v1/next` and cosmetic ad CSS.
- Added SponsorBlock integration using the 4-character SHA-256 k-anonymity prefix API with LRU caching, category chips, and a Shadow DOM skip toast with an Undo button.
- Added YouTube NonStop: refreshes YouTube's internal idle timestamp (`_lact`) in the main world and auto-confirms "Video paused. Continue watching?" dialogs without touching destructive dialogs.
- Added Return YouTube Dislike integration showing compact community dislike counts and like/dislike ratio tooltips next to the player bar dislike button.

### Integrated Discord Rich Presence & Listen Along
- Bundled frozen `ytm_bridge.exe` (`ytm-rpc` v1.3.2) staged into `%APPDATA%\ytm-desktop\bridge` on dedicated UDP `sync_port: 28453` so it coexists cleanly with standalone browser `ytm-rpc` installs, including instant track replay with elapsed-adjusted timestamps when Discord starts or restarts mid-song and trailing ` - Topic` cleanup on artist names.
- Added drift-aware 16-second heartbeat tracking, 1.2-second track-transition pause debounce, duration-settle deferral, and Chromium anti-occlusion switches (`CalculateNativeWinOcclusion`, `disable-renderer-backgrounding`, `disable-background-timer-throttling`) so Discord RPC stays responsive when minimized to the taskbar or system tray.
- Added opt-in Listen Along over Cloudflare Quick Tunnel with on-demand atomic `cloudflared.exe` download, optional Room Password, and tunnel status feedback.

### Audio, Themes & Windows Integration
- Added strict opt-in 10-band vertical graphic Web Audio Equalizer with presets, preamp slider, Flat reset, and DRM/EME mute detection with one-click Disable EQ & Reload recovery at the same timestamp.
- Added theme presets (Default YTM, Pure OLED, Emerald Dark, Midnight Blue) and Custom CSS injection.
- Added Windows system tray (using multi-resolution `icon.ico`), Windows taskbar hover playback controls (Previous, Play/Pause, Next), hardware media keys (SMTC), minimize-to-tray, Start with Windows, single-instance focus handling, automatic GitHub Releases update notifications (with manual version-click check), and a `"by Rika"` popover footer with GitHub and Buy Me a Coffee links.
