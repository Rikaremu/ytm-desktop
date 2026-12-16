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
});

const POPOVER_EXTERNAL_LINKS = Object.freeze({
  github: "https://github.com/Rikaremu/ytm-desktop",
  coffee: "https://buymeacoffee.com/rikarem",
  lastfmApi: "https://www.last.fm/api/account/create",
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
    `,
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
