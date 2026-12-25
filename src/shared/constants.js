"use strict";

const YTM_URL = "https://music.youtube.com";
const YTM_PARTITION = "persist:ytm";

const IPC = Object.freeze({
  STATE_UPDATE: "ytm:state-update",
  PLAYER_COMMAND: "ytm:player-command",
  SETTINGS_GET: "ytm:settings-get",
  SETTINGS_UPDATE: "ytm:settings-update",
  SETTINGS_CHANGED: "ytm:settings-changed",
  YTM_SETTINGS_GET: "ytm:ytm-settings-get",
  YTM_SETTINGS_CHANGED: "ytm:ytm-settings-changed",
  WINDOW_ACTION: "ytm:window-action",
  NAV_ACTION: "ytm:nav-action",
  POPOVER_TOGGLE: "ytm:popover-toggle",
  POPOVER_CLOSE: "ytm:popover-close",
  MINI_TOGGLE: "ytm:mini-toggle",
  MODE_CHANGED: "ytm:mode-changed",
  BRIDGE_STATUS: "ytm:bridge-status",
  BRIDGE_STATUS_GET: "ytm:bridge-status-get",
  BRIDGE_RESET: "ytm:bridge-reset",
  TUNNEL_RETRY: "ytm:tunnel-retry",
  HOST_REACTION: "ytm:host-reaction",
  RTC_TO_YTM: "ytm:rtc-to-ytm",
  RTC_FROM_YTM: "ytm:rtc-from-ytm",
  CLOUDFLARED_PROGRESS: "ytm:cloudflared-progress",
  RESET_LOGIN: "ytm:reset-login",
  EQ_EME_STATE: "ytm:eq-eme-state",
  EQ_EME_GET: "ytm:eq-eme-get",
  EQ_DISABLE_RELOAD: "ytm:eq-disable-reload",
  SPONSORBLOCK_SEGMENTS: "ytm:sponsorblock-segments",
  RYD_VOTES: "ytm:ryd-votes",
  COPY_TEXT: "ytm:copy-text",
  OPEN_EXTERNAL: "ytm:open-external",
  UPDATE_STATUS: "ytm:update-status",
  UPDATE_GET: "ytm:update-get",
  UPDATE_CHECK: "ytm:update-check",
  UPDATE_INSTALL: "ytm:update-install",
  LYRICS_TOGGLE: "ytm:lyrics-toggle",
  LYRICS_GET: "ytm:lyrics-get",
  PIP_TOGGLE: "ytm:pip-toggle",
  PIP_STATE: "ytm:pip-state",
  SLEEP_TIMER_SET: "ytm:sleep-timer-set",
  SLEEP_TIMER_GET: "ytm:sleep-timer-get",
  SLEEP_TIMER_STATUS: "ytm:sleep-timer-status",
  LASTFM_AUTH_BEGIN: "ytm:lastfm-auth-begin",
  LASTFM_AUTH_COMPLETE: "ytm:lastfm-auth-complete",
  LASTFM_DISCONNECT: "ytm:lastfm-disconnect",
  AB_LOOP_CMD: "ytm:ab-loop-cmd",
  AB_LOOP_STATE: "ytm:ab-loop-state",
  AB_LOOP_GET: "ytm:ab-loop-get",
  OPEN_YT_QUERY: "ytm:open-yt-query",
  YTM_URL_STATE: "ytm:url-state",
  YTM_URL_GET: "ytm:url-get",
  YTM_VIDEO_UNAVAILABLE: "ytm:video-unavailable",
  YT_LINK_RESOLVE: "ytm:yt-link-resolve",
  YT_SEARCH: "ytm:yt-search",
  YT_LINK_OPEN_BROWSER: "ytm:yt-link-open-browser",
  YT_LINK_BANNER: "ytm:yt-link-banner",
  AUDIO_DEVICES_GET: "ytm:audio-devices-get",
  AUDIO_DEVICES_LIST: "ytm:audio-devices-list",
  VOLUME_STATE: "ytm:volume-state",
  THEME_ACCENT_CHANGED: "ytm:theme-accent-changed",
  LISTENBRAINZ_CONNECT: "ytm:listenbrainz-connect",
  LISTENBRAINZ_DISCONNECT: "ytm:listenbrainz-disconnect",
  COMPANION_API_STATUS: "ytm:companion-api-status",
  COMPANION_API_GET: "ytm:companion-api-get",
  PLAYLIST_IMPORT_PICK: "ytm:playlist-import-pick",
  PLAYLIST_IMPORT_PARSE: "ytm:playlist-import-parse",
  PLAYLIST_IMPORT_RESOLVE: "ytm:playlist-import-resolve",
  PLAYLIST_IMPORT_CANCEL: "ytm:playlist-import-cancel",
  PLAYLIST_IMPORT_PROGRESS: "ytm:playlist-import-progress",
  PLAYLIST_IMPORT_OPEN: "ytm:playlist-import-open",
  CSS_TEMPLATES_EXPORT: "ytm:css-templates-export",
  CSS_TEMPLATES_IMPORT: "ytm:css-templates-import",
  CSS_CAPTURE_DYNAMIC: "ytm:css-capture-dynamic",
  SETTINGS_EXPORT: "ytm:settings-export",
  SETTINGS_IMPORT: "ytm:settings-import",
  PEAR_IMPORT: "ytm:pear-import",
  ADBLOCK_REFRESH: "ytm:adblock-refresh",
  ADBLOCK_STATUS_GET: "ytm:adblock-status-get",
  STREAM_INFO: "ytm:stream-info",
  STREAM_INFO_GET: "ytm:stream-info-get",
  HOT_CUES_SET: "ytm:hot-cues-set",
  HOT_CUES_CLEAR: "ytm:hot-cues-clear",
  PLAYLIST_TRUE_SHUFFLE: "ytm:playlist-true-shuffle",
  PLAYLIST_RECOMMEND: "ytm:playlist-recommend",
  STATS_GET: "ytm:stats-get",
  STATS_PLAY_MAP_GET: "ytm:stats-play-map-get",
  STATS_RESET: "ytm:stats-reset",
  STATS_EXPORT: "ytm:stats-export",
  TOGGLE_FULLSCREEN: "ytm:toggle-fullscreen",
});

const POPOVER_EXTERNAL_LINKS = Object.freeze({
  github: "https://github.com/Rikaremu/ytm-desktop",
  coffee: "https://buymeacoffee.com/rikarem",
  lastfmApi: "https://www.last.fm/api/account/create",
  listenbrainzToken: "https://listenbrainz.org/settings/",
});

const EQ_BANDS = Object.freeze([32, 64, 125, 250, 500, 1000, 2000, 4000, 8000, 16000]);

const EQ_PRESETS = Object.freeze({
  flat:       { label: "Flat",       preamp: 0, bands: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  bass:       { label: "Bass Boost", preamp: -1, bands: [6, 5, 4, 2, 0, 0, 0, 1, 2, 2] },
  vocal:      { label: "Vocal",      preamp: 0, bands: [-2, -1, 0, 2, 4, 4, 3, 1, 0, -1] },
  rock:       { label: "Rock",       preamp: -1, bands: [4, 3, 1, -1, -1, 1, 3, 4, 4, 3] },
  electronic: { label: "Electronic", preamp: -1, bands: [5, 4, 2, 0, -1, 1, 2, 4, 5, 4] },
});

const SPONSORBLOCK_CATEGORIES = Object.freeze([
  "sponsor",
  "selfpromo",
  "interaction",
  "intro",
  "outro",
  "music_offtopic",
]);

const THEME_PRESETS = Object.freeze({
  default: {
    label: "Default YTM",
    desc: "YouTube Music dark",
    accent: "#ff2a2a",
    css: "",
  },
  oled: {
    label: "Pure OLED",
    desc: "True #000 black",
    accent: "#ff2a2a",
    css: `
      html, body, ytmusic-app, ytmusic-app-layout, #layout, #browse-page,
      ytmusic-player-page, ytmusic-nav-bar, #nav-bar-background, #guide-wrapper,
      ytmusic-guide-renderer, ytmusic-player-bar, #player-bar-background {
        background: #000000 !important;
        background-color: #000000 !important;
      }
      ytmusic-player-bar { border-top: 1px solid #161616 !important; }
      #guide-wrapper { border-right: 1px solid #141414 !important; }
    `,
  },
  emerald: {
    label: "Emerald Dark",
    desc: "Warm charcoal & green",
    accent: "#1db954",
    css: `
      html, body, ytmusic-app, ytmusic-app-layout, #browse-page, ytmusic-player-page {
        background: #121212 !important;
        background-color: #121212 !important;
      }
      ytmusic-nav-bar, #nav-bar-background, #guide-wrapper, ytmusic-guide-renderer {
        background: #0a0a0a !important;
        background-color: #0a0a0a !important;
      }
      ytmusic-player-bar, #player-bar-background {
        background: #181818 !important;
        background-color: #181818 !important;
        border-top: 1px solid #282828 !important;
      }
      #progress-bar #primaryProgress,
      tp-yt-paper-slider #primaryProgress.tp-yt-paper-progress {
        background-color: #1db954 !important;
      }
      #progress-bar #sliderKnobInner,
      tp-yt-paper-slider #sliderKnobInner {
        background-color: #1db954 !important;
        border-color: #1db954 !important;
      }
    `,
  },
  midnight: {
    label: "Midnight Blue",
    desc: "Deep navy studio",
    accent: "#5b8cff",
    css: `
      html, body, ytmusic-app, ytmusic-app-layout, #browse-page, ytmusic-player-page {
        background: #0b101b !important;
        background-color: #0b101b !important;
      }
      ytmusic-nav-bar, #nav-bar-background, #guide-wrapper, ytmusic-guide-renderer {
        background: #080c15 !important;
        background-color: #080c15 !important;
      }
      ytmusic-player-bar, #player-bar-background {
        background: #0f1626 !important;
        background-color: #0f1626 !important;
        border-top: 1px solid #1d2842 !important;
      }
      #progress-bar #primaryProgress,
      tp-yt-paper-slider #primaryProgress.tp-yt-paper-progress {
        background-color: #5b8cff !important;
      }
      #progress-bar #sliderKnobInner,
      tp-yt-paper-slider #sliderKnobInner {
        background-color: #5b8cff !important;
        border-color: #5b8cff !important;
      }
    `,
  },
  dynamic: {
    label: "Dynamic Album",
    desc: "Adapts to album art",
    accent: "#e066ff",
    css: "",
  },
});

const AD_COSMETIC_CSS = `
  ytmusic-mealbar-promo-renderer,
  ytmusic-statement-banner-renderer,
  ytd-ad-slot-renderer,
  .ytp-ad-module,
  .ytp-ad-overlay-container,
  .ytp-ad-player-overlay,
  ytmusic-promoted-sparkles-web-renderer {
    display: none !important;
  }
`;

const GOOGLE_AUTH_HOSTS = Object.freeze([
  "accounts.google.com",
  "accounts.youtube.com",
  "myaccount.google.com",
  "gds.google.com",
  "consent.google.com",
  "consent.youtube.com",
]);

module.exports = {
  YTM_URL,
  YTM_PARTITION,
  IPC,
  POPOVER_EXTERNAL_LINKS,
  EQ_BANDS,
  EQ_PRESETS,
  SPONSORBLOCK_CATEGORIES,
  THEME_PRESETS,
  AD_COSMETIC_CSS,
  GOOGLE_AUTH_HOSTS,
};
