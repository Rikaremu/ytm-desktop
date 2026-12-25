# Privacy Policy — YTM Desktop by Rika

**Effective Date:** December 25, 2026

## 1. Overview

**YTM Desktop by Rika** ("the App") is a Windows desktop wrapper for YouTube Music (`music.youtube.com`) that adds desktop playback controls, adblocking, SponsorBlock, YouTube NonStop, Return YouTube Dislike, an opt-in equalizer, custom themes, and integrated Discord Rich Presence with optional Listen Along rooms.

The App runs locally on your computer and has **no developer-operated backend servers, analytics, crash telemetry, or tracking**.

## 2. Local Data Storage

All application state stays on your machine under `%APPDATA%\ytm-desktop`:

- `Partitions/ytm/`: Chromium's isolated `persist:ytm` browser profile containing your YouTube Music cookies, login session, and media cache. You can wipe it at any time with **Reset Login Session** in Settings.
- `settings.json`: Your local preferences (RPC toggles including Playback Speed Badge, Sidebar Display / App Name / Host Display Name, Listen Along toggle, Sync Mode, WebRTC audio bitrate & Max Listeners limit, optional Room Password, optional Custom Cloudflare Tunnel URL/token, adblocker, SponsorBlock categories & options, NonStop, Return YouTube Dislike format, Captions & Video Quality preferences, equalizer bands, Audio FX rack, 0–9 hot-cues, artist/track blocklist, theme, UI tweaks, Custom CSS & templates, tray/startup preferences, window bounds, zoom level, last track resume position, and any opt-in Last.fm / ListenBrainz credentials you enter — sensitive tokens and passwords are encrypted at rest with Windows DPAPI via Electron `safeStorage`, stay strictly local, and are never exposed to web pages or low-privilege UI views).
- `stats.json`: Your 100% local listening statistics (play counts, listen duration, top tracks, and top artists). Used only inside the app's **Tools → Listening Stats** panel and playlist sorting; can be exported or wiped at any time.
- `adblocker-ads.bin`: Local cached copy of Ghostery's adblock filter engine (refreshed automatically every 7 days).
- `bridge/`: Staged copy of `ytm_bridge.exe`, `_internal/` Python runtime, `config.json`, `session.json` (5-minute paused listening timer), size-capped rotating `ytm_bridge.log` diagnostic logs, a per-session `.ipc_token` for local authentication, and optional `cloudflared.exe` if you enable Listen Along.
- `updates/`: Temporarily holds downloaded and SHA-256 verified update installers until installed.

None of these files are uploaded to the developer.

## 3. Network Connections

Beyond loading `https://music.youtube.com` and Google Sign-In pages directly from Google (subject to Google's Privacy Policy and YouTube's Terms of Service), the App only contacts the following services depending on which toggles you enable:

- **Discord Desktop (Local IPC):** When Discord Rich Presence is enabled, the bundled `ytm_bridge.exe` sends your active track title, artist, artwork URL, duration, and playback timestamp directly to your local Discord Desktop client over Windows named pipes.
- **Listen Along / Cloudflare Tunnel (Opt-In, Disabled by Default):** When you explicitly turn on Listen Along, the App downloads `cloudflared-windows-amd64.exe` once from Cloudflare's official GitHub Releases and opens either a temporary `*.trycloudflare.com` Quick Tunnel or, if you configure **Custom Cloudflare Tunnel**, your own named tunnel (passing your token strictly via the `TUNNEL_TOKEN` environment variable, never in command arguments or logs) pointing to a local sync server bound strictly to `127.0.0.1`. For temporary `*.trycloudflare.com` Quick Tunnels, the App also queries Cloudflare's public DNS-over-HTTPS endpoint (`https://cloudflare-dns.com/dns-query`) strictly for the newly generated `*.trycloudflare.com` hostname to verify DNS propagation before revealing the link. In default **YT Sync** mode, anyone with the tunnel link (and password, if set) can see the currently synced track metadata and stream the track directly from YouTube via YouTube's IFrame Player API. Turning Listen Along or Discord RPC off stops `cloudflared.exe` immediately and clears room state.
- **Listen Along Live Audio / WebRTC P2P Mode (Opt-In, Disabled by Default):** Only if you explicitly switch Listen Along Sync Mode from **YT Sync** to **Live Audio (WebRTC P2P)** while Listen Along is enabled, the App captures live audio from your YouTube Music player element (`captureStream()`) and streams stereo Opus audio directly to joined listeners over a peer-to-peer WebRTC tree (`1→4→16`) signaled through your local `ytm_bridge.exe` tunnel. WebRTC NAT traversal contacts public STUN servers (`stun:stun.cloudflare.com:3478` and `stun:stun.l.google.com:19302`), and direct peer-to-peer connections expose IP addresses between connected room peers. Audio is streamed live in memory and never recorded or uploaded to any third-party server; ad breaks are muted at 0 ms. Switching back to YT Sync or turning Listen Along off immediately closes all WebRTC peer connections.
- **Livestream Status Check (`ytm_bridge.exe`):** For tracks playing with Discord RPC active, the local bridge may send an unauthenticated public HTTPS GET to `https://www.youtube.com/watch?v=<videoId>` strictly to check `isLiveNow` metadata without cookies or account credentials.
- **Ghostery Adblock Filter List (Enabled by Default, Toggleable):** On first launch and every 7 days thereafter (falling back to the cached copy when offline), `@ghostery/adblocker-electron` fetches prebuilt ad-blocking filter lists over HTTPS.
- **SponsorBlock API (Enabled by Default, Toggleable):** Sends only the first 4 hexadecimal characters of the SHA-256 hash of the current video ID (`https://sponsor.ajay.app/api/skipSegments/<4-char-prefix>`) along with your selected categories (k-anonymity lookup; full video IDs are not sent).
- **Return YouTube Dislike API (Enabled by Default, Toggleable):** Sends the current 11-character YouTube video ID to `https://returnyoutubedislikeapi.com/votes?videoId=<videoId>` to display the community dislike count.
- **LRCLIB & YouTube Music Built-In Lyrics (On Demand):** Only when you open the Lyrics drawer or enable Mini-Player live lyrics, the App sends the playing track title, artist, and duration to `https://lrclib.net/api` to look up synced or plain lyrics. If LRCLIB has no match for a track, the App falls back to YouTube Music's public unauthenticated `/youtubei/v1/next` and `/youtubei/v1/browse` endpoints for the track's built-in Lyrics tab. No cookies, account identifiers, or external API keys are sent.
- **Last.fm Scrobbling (Opt-In, Disabled by Default):** Only if you supply your own Last.fm API key/secret and authorize your account, the App sends active track title, artist, duration, and playback timestamp to `https://ws.audioscrobbler.com/2.0/` for Now Playing and Scrobble updates.
- **ListenBrainz Scrobbling (Opt-In, Disabled by Default):** Only if you supply your own ListenBrainz user token, the App validates the token and submits active track metadata to `https://api.listenbrainz.org/1/`. Your token stays strictly in local `settings.json` and is never exposed to web pages.
- **OBS Overlay & Local Companion API (Opt-In, Disabled by Default):** Only when enabled, starts a read-only local HTTP server bound strictly to `127.0.0.1` (loopback only, enforcing strict `Host` header validation against DNS rebinding and no wildcard cross-origin CORS) serving active track metadata at `/api/now-playing` and a CSP-protected local browser-source overlay at `/overlay`.
- **YouTube Search, Cross-Platform Link Lookup & Playlist Importer (On Demand):** When you type a query in YouTube Music's search bar (to show matching YouTube videos in the dropdown and `/search` page), paste a YouTube, Spotify, SoundCloud, Apple Music, or Bandcamp link into the search bar/Settings, use **Discover** in Playlist Tools, or run the Playlist Importer, the App sends unauthenticated public lookups (no cookies or account credentials) to YouTube's public `oEmbed`, `youtubei/v1/player`, `youtubei/v1/search`, or `watch_videos` redirect endpoints (and public `oEmbed` / Open Graph metadata on the pasted Spotify/SoundCloud/Apple Music/Bandcamp URL) to display previews/results and open matched tracks/queues directly inside YouTube Music.
- **Dynamic Album Color Theme (Opt-In):** When the Dynamic Album theme is active, the App downloads the currently playing track's public artwork thumbnail from Google/YouTube CDN hosts (`ytimg.com`, `googleusercontent.com`, `ggpht.com`, `gstatic.com`) in memory to compute dark-mode accent colors.
- **GitHub Release Update Check & Automatic Update Download:** Periodically sends an unauthenticated public HTTPS GET to `https://api.github.com/repos/Rikaremu/ytm-desktop/releases/latest` with only the app version in `User-Agent`. When a newer release exists, the app downloads that release's installer from `github.com/Rikaremu/ytm-desktop/releases/` into `%APPDATA%\ytm-desktop\updates`, verifies its SHA-256 against the digest GitHub publishes for the asset, and discards it if the hash does not match. No user data, cookies, or identifiers are sent. The downloaded installer only runs when you click **Restart & update**, at which point the app closes and the installer replaces it.
- **Widevine CDM (castLabs ECS):** castLabs Electron may fetch Google's Widevine CDM component on first launch so DRM-protected YouTube Music tracks play properly.

## 4. Data Sharing

We do not collect, sell, rent, or transfer user data. No advertising SDKs or analytics scripts are included in the App.

## 5. Non-Affiliation & Warranty

YTM Desktop by Rika is an independent, unofficial project and is not affiliated with or endorsed by Google LLC, YouTube, Discord Inc., Cloudflare, Inc., Ghostery, SponsorBlock, Return YouTube Dislike, LRCLIB, Last.fm, or ListenBrainz / MetaBrainz Foundation.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED. IN NO EVENT SHALL THE AUTHOR BE LIABLE FOR ANY CLAIM, DAMAGES, OR OTHER LIABILITY ARISING FROM USE OF THE SOFTWARE.

## 6. Contact

For privacy questions or bug reports, open an issue at: https://github.com/Rikaremu/ytm-desktop/issues
