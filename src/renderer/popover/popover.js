"use strict";

// Prevent drag-and-drop file/link navigation inside privileged Settings popover
window.addEventListener("dragover", (ev) => ev.preventDefault());
window.addEventListener("drop", (ev) => ev.preventDefault());

const {
  EQ_BANDS,
  EQ_PRESETS,
  AUDIO_FX_PRESETS,
  DEFAULT_AUDIO_FX,
  THEME_PRESETS,
  BUILT_IN_CSS_TEMPLATES,
  SPONSORBLOCK_CATEGORIES,
  DEFAULT_HOTKEYS,
  OPTIONAL_HOTKEY_FIELDS,
} = window.popoverApi.constants;

const SB_LABELS = {
  sponsor: "Sponsor",
  selfpromo: "Self-Promo",
  interaction: "Interaction",
  intro: "Intro",
  outro: "Outro",
  music_offtopic: "Non-Music",
};

let settings = null;
let bridgeStatus = { connected: false, tunnelUrl: null, error: null };
let resetArmed = false;
let resetTimer = null;
let eqSaveTimer = null;
let pendingEqPatch = null;

function scheduleEqSave(eqPatch, immediate = false) {
  pendingEqPatch = eqPatch;
  if (eqSaveTimer) {
    clearTimeout(eqSaveTimer);
    eqSaveTimer = null;
  }
  if (immediate) {
    const toSend = pendingEqPatch;
    pendingEqPatch = null;
    if (toSend) savePatch({ eq: toSend });
    return;
  }
  eqSaveTimer = setTimeout(() => {
    eqSaveTimer = null;
    const toSend = pendingEqPatch;
    pendingEqPatch = null;
    if (toSend) savePatch({ eq: toSend });
  }, 150);
}

// Tabs
const tabBtns = document.querySelectorAll(".tab");
const panels = {
  rpc: document.getElementById("tab-rpc"),
  eq: document.getElementById("tab-eq"),
  tools: document.getElementById("tab-tools"),
  playback: document.getElementById("tab-playback"),
  appearance: document.getElementById("tab-appearance"),
};
const inpSettingsFilter = document.getElementById("inp-settings-filter");
const btnClearSearch = document.getElementById("btn-clear-search");
const searchMeta = document.getElementById("search-meta");
const searchEmpty = document.getElementById("search-empty");
let activeTabKey = "rpc";

function applySettingsFilter() {
  const q = inpSettingsFilter ? inpSettingsFilter.value.trim().toLowerCase() : "";
  const terms = q ? q.split(/\s+/).filter(Boolean) : [];
  if (btnClearSearch) btnClearSearch.classList.toggle("hidden", terms.length === 0);

  let totalMatches = 0;
  for (const [key, panel] of Object.entries(panels)) {
    if (!panel) continue;
    const children = Array.from(panel.children);
    if (terms.length === 0) {
      panel.classList.toggle("hidden", key !== activeTabKey);
      for (const child of children) {
        child.classList.remove("filter-hidden");
        if (child.tagName === "DETAILS" && child.dataset.searchOpened === "1") {
          child.open = false;
          delete child.dataset.searchOpened;
        }
      }
      continue;
    }
    let anyMatch = false;
    for (const child of children) {
      if (
        child.classList.contains("divider") ||
        child.classList.contains("sec-title") ||
        child.classList.contains("hidden")
      ) {
        child.classList.add("filter-hidden");
        continue;
      }
      const txt = (child.textContent || "").toLowerCase();
      const matched = terms.every((t) => txt.includes(t));
      child.classList.toggle("filter-hidden", !matched);
      if (matched) {
        anyMatch = true;
        totalMatches += 1;
        if (child.tagName === "DETAILS" && !child.open) {
          child.open = true;
          child.dataset.searchOpened = "1";
        }
      }
    }
    panel.classList.toggle("hidden", !anyMatch);
  }

  if (searchMeta) {
    searchMeta.classList.toggle("hidden", terms.length === 0);
    if (terms.length > 0) {
      searchMeta.textContent =
        totalMatches === 1 ? "1 matching setting across all tabs" : `${totalMatches} matching settings across all tabs`;
    }
  }
  if (searchEmpty) {
    searchEmpty.classList.toggle("hidden", terms.length === 0 || totalMatches > 0);
  }
}

if (btnClearSearch) {
  btnClearSearch.addEventListener("click", () => {
    if (inpSettingsFilter) {
      inpSettingsFilter.value = "";
      inpSettingsFilter.focus();
    }
    applySettingsFilter();
  });
}

tabBtns.forEach((btn) => {
  btn.addEventListener("click", () => {
    tabBtns.forEach((b) => b.classList.remove("active"));
    btn.classList.add("active");
    activeTabKey = btn.dataset.tab;
    if (inpSettingsFilter && inpSettingsFilter.value) {
      inpSettingsFilter.value = "";
    }
    applySettingsFilter();
  });
});

if (inpSettingsFilter) {
  inpSettingsFilter.addEventListener("input", applySettingsFilter);
}

document.getElementById("btn-close-pop").addEventListener("click", () => {
  window.popoverApi.closePopover();
});

window.addEventListener("keydown", (ev) => {
  if (ev.key !== "Escape") return;
  const active = document.activeElement;
  if (active && active.classList && active.classList.contains("recording")) return;
  if (inpSettingsFilter && active === inpSettingsFilter && inpSettingsFilter.value) {
    ev.preventDefault();
    inpSettingsFilter.value = "";
    applySettingsFilter();
    return;
  }
  ev.preventDefault();
  window.popoverApi.closePopover();
});

// Controls
const bridgeDot = document.getElementById("bridge-dot");
const updateBanner = document.getElementById("update-banner");
const updateBannerText = document.getElementById("update-banner-text");
const btnOpenUpdate = document.getElementById("btn-open-update");
const footerStatus = document.getElementById("footer-status");
const footerVer = document.getElementById("footer-ver");
const btnCheckUpdate = document.getElementById("btn-check-update");
const btnLinkGithub = document.getElementById("btn-link-github");
const btnLinkCoffee = document.getElementById("btn-link-coffee");
const bridgeBadge = document.getElementById("bridge-badge");
const bridgeSub = document.getElementById("bridge-sub");
const btnResetRpc = document.getElementById("btn-reset-rpc");
const chkRpc = document.getElementById("chk-rpc");
const chkRpcTimer = document.getElementById("chk-rpc-timer");
const chkRpcPaused = document.getElementById("chk-rpc-paused");
const chkRpcLyrics = document.getElementById("chk-rpc-lyrics");
const chkRpcCleanTitles = document.getElementById("chk-rpc-clean-titles");
const chkRpcSpeedBadge = document.getElementById("chk-rpc-speed-badge");
const selRpcSidebar = document.getElementById("sel-rpc-sidebar");
const selRpcApp = document.getElementById("sel-rpc-app");
const chkListen = document.getElementById("chk-listen");
const selListenMode = document.getElementById("sel-listen-mode");
const listenModeInfo = document.getElementById("listen-mode-info");
const listenModeTitle = document.getElementById("listen-mode-title");
const listenModeDesc = document.getElementById("listen-mode-desc");
const listenModeNote = document.getElementById("listen-mode-note");
const wrapRtcBitrate = document.getElementById("wrap-rtc-bitrate");
const selRtcBitrate = document.getElementById("sel-rtc-bitrate");
const lblMaxListenersDesc = document.getElementById("lbl-max-listeners-desc");
const inpMaxListeners = document.getElementById("inp-max-listeners");
const btnSaveMaxListeners = document.getElementById("btn-save-max-listeners");
const lblMaxListenersStatus = document.getElementById("lbl-max-listeners-status");
const chkHostReactions = document.getElementById("chk-host-reactions");
const inpHostName = document.getElementById("inp-host-name");
const btnSaveHostName = document.getElementById("btn-save-host-name");
const cfProgressBox = document.getElementById("cf-progress-box");
const cfProgressLabel = document.getElementById("cf-progress-label");
const cfBarFill = document.getElementById("cf-bar-fill");
const tunnelPendingBox = document.getElementById("tunnel-pending-box");
const tunnelPendingLabel = document.getElementById("tunnel-pending-label");
const btnRetryTunnel = document.getElementById("btn-retry-tunnel");
const tunnelBox = document.getElementById("tunnel-box");
const tunnelLabel = document.getElementById("tunnel-label");
const tunnelUrlInput = document.getElementById("tunnel-url");
const btnCopyTunnel = document.getElementById("btn-copy-tunnel");
const chkPw = document.getElementById("chk-pw");
const pwWrap = document.getElementById("pw-wrap");
const inpPw = document.getElementById("inp-pw");
const btnSavePw = document.getElementById("btn-save-pw");
const chkCt = document.getElementById("chk-ct");
const ctWrap = document.getElementById("ct-wrap");
const inpCtUrl = document.getElementById("inp-ct-url");
const inpCtToken = document.getElementById("inp-ct-token");
const btnSaveCt = document.getElementById("btn-save-ct");

const chkAdblock = document.getElementById("chk-adblock");
const lblAdblockStatus = document.getElementById("lbl-adblock-status");
const btnAdblockRefresh = document.getElementById("btn-adblock-refresh");
const chkSb = document.getElementById("chk-sb");
const sbCatsWrap = document.getElementById("sb-cats");
const chkSbAutoSkip = document.getElementById("chk-sb-autoskip");
const chkSbToast = document.getElementById("chk-sb-toast");
const chkNonStop = document.getElementById("chk-nonstop");
const chkRyd = document.getElementById("chk-ryd");
const selRydFormat = document.getElementById("sel-ryd-format");
const chkRydRatio = document.getElementById("chk-ryd-ratio");
const selCaptionsMode = document.getElementById("sel-captions-mode");
const selVideoQuality = document.getElementById("sel-video-quality");
const streamInfoLbl = document.getElementById("stream-info-lbl");
const chkFade = document.getElementById("chk-fade");
const fadeRow = document.getElementById("fade-row");
const rngFade = document.getElementById("rng-fade");
const lblFade = document.getElementById("lbl-fade");
const chkExpVol = document.getElementById("chk-exp-vol");
const selVolStep = document.getElementById("sel-vol-step");
const rngSpeed = document.getElementById("rng-speed");
const inpSpeed = document.getElementById("inp-speed");
const lblSpeed = document.getElementById("lbl-speed");
const btnSpeedReset = document.getElementById("btn-speed-reset");
const chkPitch = document.getElementById("chk-pitch");
const chkSkipDisliked = document.getElementById("chk-skip-disliked");
const chkNoAutoplay = document.getElementById("chk-no-autoplay");
const chkAddTop = document.getElementById("chk-add-top");
const selAudioOut = document.getElementById("sel-audio-out");
const btnRefreshAudio = document.getElementById("btn-refresh-audio");
const sleepStatusLbl = document.getElementById("sleep-status-lbl");
const btnSleepCancel = document.getElementById("btn-sleep-cancel");
const sleepPresetBtns = document.querySelectorAll(".sleep-btn[data-sleep]");
const inpSleepMins = document.getElementById("inp-sleep-mins");
const btnSleepMins = document.getElementById("btn-sleep-mins");
const inpSleepTracks = document.getElementById("inp-sleep-tracks");
const btnSleepTracks = document.getElementById("btn-sleep-tracks");
const chkSleepFade = document.getElementById("chk-sleep-fade");
const selSleepAction = document.getElementById("sel-sleep-action");
const abStatusLbl = document.getElementById("ab-status-lbl");
const btnAbA = document.getElementById("btn-ab-a");
const btnAbB = document.getElementById("btn-ab-b");
const btnAbClear = document.getElementById("btn-ab-clear");
const inpAbA = document.getElementById("inp-ab-a");
const inpAbB = document.getElementById("inp-ab-b");
const btnAbApply = document.getElementById("btn-ab-apply");
const chkHotCues = document.getElementById("chk-hotcues");
const hotCuesBox = document.getElementById("hotcues-box");
const hotCuesGrid = document.getElementById("hotcues-grid");
const btnHotCuesClear = document.getElementById("btn-hotcues-clear");
const selBlockType = document.getElementById("sel-block-type");
const inpBlockText = document.getElementById("inp-block-text");
const btnBlockAdd = document.getElementById("btn-block-add");
const btnBlockCurrent = document.getElementById("btn-block-current");
const blocklistChips = document.getElementById("blocklist-chips");
const inpYtQuery = document.getElementById("inp-yt-query");
const btnYtGo = document.getElementById("btn-yt-go");
const btnImpPick = document.getElementById("btn-imp-pick");
const btnImpResolve = document.getElementById("btn-imp-resolve");
const btnImpCancel = document.getElementById("btn-imp-cancel");
const btnImpOpen = document.getElementById("btn-imp-open");
const impStatus = document.getElementById("imp-status");
const impBarWrap = document.getElementById("imp-bar-wrap");
const impBarFill = document.getElementById("imp-bar-fill");
const chkMiniLyrics = document.getElementById("chk-mini-lyrics");
const chkNotif = document.getElementById("chk-notif");
const chkHotkeys = document.getElementById("chk-hotkeys");
const hotkeysBox = document.getElementById("hotkeys-box");
const inpHkPlay = document.getElementById("inp-hk-play");
const inpHkPrev = document.getElementById("inp-hk-prev");
const inpHkNext = document.getElementById("inp-hk-next");
const optionalHkInputs = {
  volUp: document.getElementById("inp-hk-volUp"),
  volDown: document.getElementById("inp-hk-volDown"),
  mute: document.getElementById("inp-hk-mute"),
  like: document.getElementById("inp-hk-like"),
  dislike: document.getElementById("inp-hk-dislike"),
  seekBack: document.getElementById("inp-hk-seekBack"),
  seekForward: document.getElementById("inp-hk-seekForward"),
  toggleMini: document.getElementById("inp-hk-toggleMini"),
  toggleLyrics: document.getElementById("inp-hk-toggleLyrics"),
  abSetA: document.getElementById("inp-hk-abSetA"),
  abSetB: document.getElementById("inp-hk-abSetB"),
};
const btnHkReset = document.getElementById("btn-hk-reset");
const chkResumeTrack = document.getElementById("chk-resume-track");
const chkLockPause = document.getElementById("chk-lock-pause");
const btnFullscreen = document.getElementById("btn-fullscreen");
const chkTray = document.getElementById("chk-tray");
const chkStartup = document.getElementById("chk-startup");
const chkStartMin = document.getElementById("chk-start-min");
const btnSettingsExport = document.getElementById("btn-settings-export");
const btnSettingsImport = document.getElementById("btn-settings-import");
const btnPearImport = document.getElementById("btn-pear-import");
const lblMigrationMsg = document.getElementById("lbl-migration-msg");
const btnResetLogin = document.getElementById("btn-reset-login");

const selFxPreset = document.getElementById("sel-fx-preset");
const btnFxReset = document.getElementById("btn-fx-reset");
const rngFxBoost = document.getElementById("rng-fx-boost");
const inpFxBoost = document.getElementById("inp-fx-boost");
const chkFxLimiter = document.getElementById("chk-fx-limiter");
const chkFxReverb = document.getElementById("chk-fx-reverb");
const rngFxReverbRoom = document.getElementById("rng-fx-reverb-room");
const lblFxReverbRoom = document.getElementById("lbl-fx-reverb-room");
const rngFxReverbWet = document.getElementById("rng-fx-reverb-wet");
const lblFxReverbWet = document.getElementById("lbl-fx-reverb-wet");
const chkFxDeEsser = document.getElementById("chk-fx-deesser");
const rngFxDeEsserAmt = document.getElementById("rng-fx-deesser-amt");
const lblFxDeEsserAmt = document.getElementById("lbl-fx-deesser-amt");
const chkFxComp = document.getElementById("chk-fx-comp");
const rngFxCompStr = document.getElementById("rng-fx-comp-str");
const lblFxCompStr = document.getElementById("lbl-fx-comp-str");
const rngFxWidth = document.getElementById("rng-fx-width");
const lblFxWidth = document.getElementById("lbl-fx-width");
const chkFxMono = document.getElementById("chk-fx-mono");
const chkFxSilence = document.getElementById("chk-fx-silence");
const chkFxVis = document.getElementById("chk-fx-vis");

const chkUiHideVideo = document.getElementById("chk-ui-hide-video");
const chkUiAmbient = document.getElementById("chk-ui-ambient");
const chkUiBlurNav = document.getElementById("chk-ui-blur-nav");
const chkUiCompactSide = document.getElementById("chk-ui-compact-side");
const chkUiHidePodcasts = document.getElementById("chk-ui-hide-podcasts");
const chkUiPerf = document.getElementById("chk-ui-perf");
const chkUiUnobtrusive = document.getElementById("chk-ui-unobtrusive");

const statTotalPlays = document.getElementById("stat-total-plays");
const statTotalTime = document.getElementById("stat-total-time");
const statUniqueTracks = document.getElementById("stat-unique-tracks");
const statsTopTracks = document.getElementById("stats-top-tracks");
const statsTopArtists = document.getElementById("stats-top-artists");
const btnStatsRefresh = document.getElementById("btn-stats-refresh");
const btnStatsExport = document.getElementById("btn-stats-export");
const btnStatsReset = document.getElementById("btn-stats-reset");
let statsResetArmed = false;
let statsResetTimer = null;

let currentTrackMeta = null;
let fxSaveTimer = null;
let pendingFxPatch = null;
function scheduleFxSave(fxPatch, immediate = false) {
  pendingFxPatch = fxPatch;
  if (fxSaveTimer) {
    clearTimeout(fxSaveTimer);
    fxSaveTimer = null;
  }
  if (immediate) {
    const toSend = pendingFxPatch;
    pendingFxPatch = null;
    if (toSend) savePatch({ audioFx: toSend });
    return;
  }
  fxSaveTimer = setTimeout(() => {
    fxSaveTimer = null;
    const toSend = pendingFxPatch;
    pendingFxPatch = null;
    if (toSend) savePatch({ audioFx: toSend });
  }, 150);
}

const chkLfm = document.getElementById("chk-lfm");
const lfmDesc = document.getElementById("lfm-desc");
const lfmSetup = document.getElementById("lfm-setup");
const lfmConnected = document.getElementById("lfm-connected");
const lfmUserLbl = document.getElementById("lfm-user-lbl");
const inpLfmKey = document.getElementById("inp-lfm-key");
const inpLfmSecret = document.getElementById("inp-lfm-secret");
const btnLfmConnect = document.getElementById("btn-lfm-connect");
const btnLfmComplete = document.getElementById("btn-lfm-complete");
const btnLfmApiHelp = document.getElementById("btn-lfm-api-help");
const btnLfmDisconnect = document.getElementById("btn-lfm-disconnect");
const lfmMsg = document.getElementById("lfm-msg");

const chkLb = document.getElementById("chk-lb");
const lbDesc = document.getElementById("lb-desc");
const lbSetup = document.getElementById("lb-setup");
const lbConnected = document.getElementById("lb-connected");
const lbUserLbl = document.getElementById("lb-user-lbl");
const inpLbToken = document.getElementById("inp-lb-token");
const btnLbConnect = document.getElementById("btn-lb-connect");
const btnLbHelp = document.getElementById("btn-lb-help");
const btnLbDisconnect = document.getElementById("btn-lb-disconnect");
const lbMsg = document.getElementById("lb-msg");

const chkObs = document.getElementById("chk-obs");
const obsDesc = document.getElementById("obs-desc");
const obsBox = document.getElementById("obs-box");
const inpObsPort = document.getElementById("inp-obs-port");
const btnObsPort = document.getElementById("btn-obs-port");
const obsStatusLbl = document.getElementById("obs-status-lbl");
const btnCopyObsOverlay = document.getElementById("btn-copy-obs-overlay");
const btnCopyObsApi = document.getElementById("btn-copy-obs-api");

let companionStatus = null;
let audioDevices = [];
let importedTracks = [];
let importedQueueUrl = null;

const emeBanner = document.getElementById("eme-banner");
const btnEmeRecover = document.getElementById("btn-eme-recover");
const chkEq = document.getElementById("chk-eq");
const selEqPreset = document.getElementById("sel-eq-preset");
const btnEqReset = document.getElementById("btn-eq-reset");
const rngPreamp = document.getElementById("rng-preamp");
const lblPreamp = document.getElementById("lbl-preamp");
const eqSlidersWrap = document.getElementById("eq-sliders");

const appVer = window.popoverApi.appVersion || "1.0.0";
if (footerVer) {
  footerVer.textContent = `v${appVer}`;
}
btnLinkGithub.addEventListener("click", () => window.popoverApi.openExternal("github"));
btnLinkCoffee.addEventListener("click", () => window.popoverApi.openExternal("coffee"));
btnOpenUpdate.addEventListener("click", () => window.popoverApi.installUpdate());

let verResetTimer = null;
function renderUpdateState(u, manual = false) {
  const show = Boolean(u && u.available && u.latestVersion);
  updateBanner.classList.toggle("hidden", !show);
  if (show) {
    if (u.ready) {
      updateBannerText.textContent = `v${u.latestVersion} downloaded and ready`;
      btnOpenUpdate.textContent = "Restart & update";
      btnOpenUpdate.classList.remove("hidden");
    } else if (u.downloading) {
      const pct = typeof u.progress === "number" ? ` ${u.progress}%` : "";
      updateBannerText.textContent = `Downloading v${u.latestVersion}${pct}`;
      btnOpenUpdate.classList.add("hidden");
    } else {
      updateBannerText.textContent = u.error
        ? `v${u.latestVersion} available (download failed)`
        : `Update v${u.latestVersion} available`;
      btnOpenUpdate.textContent = u.error ? "Retry download" : "Download";
      btnOpenUpdate.classList.remove("hidden");
    }
  }
  if (manual && footerVer) {
    if (verResetTimer) clearTimeout(verResetTimer);
    footerVer.textContent = show
      ? `v${u.latestVersion} found`
      : u && u.networkError
        ? "Offline"
        : "Up to date";
    verResetTimer = setTimeout(() => {
      footerVer.textContent = `v${appVer}`;
    }, 2400);
  }
}

let updateCheckBusy = false;
async function triggerManualUpdateCheck() {
  if (updateCheckBusy) return;
  updateCheckBusy = true;
  if (verResetTimer) clearTimeout(verResetTimer);
  if (footerVer) footerVer.textContent = "Checking…";
  if (btnCheckUpdate) btnCheckUpdate.classList.add("spinning");
  try {
    const res = await window.popoverApi.checkForUpdates().catch(() => null);
    renderUpdateState(res, true);
  } finally {
    updateCheckBusy = false;
    if (btnCheckUpdate) btnCheckUpdate.classList.remove("spinning");
  }
}

footerVer.addEventListener("click", triggerManualUpdateCheck);
btnCheckUpdate.addEventListener("click", triggerManualUpdateCheck);

btnResetRpc.addEventListener("click", async () => {
  if (btnResetRpc.disabled) return;
  btnResetRpc.disabled = true;
  btnResetRpc.textContent = "Resetting…";
  try {
    await window.popoverApi.resetBridge();
    btnResetRpc.textContent = "Reset!";
  } catch (_) {
    btnResetRpc.textContent = "Failed";
  }
  setTimeout(() => {
    btnResetRpc.textContent = "Reset RPC";
    btnResetRpc.disabled = false;
  }, 1500);
});

const themeGrid = document.getElementById("theme-grid");
const selCssTpl = document.getElementById("sel-css-tpl");
const btnLoadCssTpl = document.getElementById("btn-load-css-tpl");
const btnDelCssTpl = document.getElementById("btn-del-css-tpl");
const inpCssTplName = document.getElementById("inp-css-tpl-name");
const btnSaveCssTpl = document.getElementById("btn-save-css-tpl");
const btnCaptureSongCss = document.getElementById("btn-capture-song-css");
const txtCss = document.getElementById("txt-css");
const btnApplyCss = document.getElementById("btn-apply-css");
const btnClearCss = document.getElementById("btn-clear-css");
const btnExportCssTpl = document.getElementById("btn-export-css-tpl");
const btnImportCssTpl = document.getElementById("btn-import-css-tpl");
const cssTplMsg = document.getElementById("css-tpl-msg");
let cssTplMsgTimer = null;
let lastSyncedCustomCss = null;

function fmtHz(hz) {
  return hz >= 1000 ? `${hz / 1000}k` : `${hz}`;
}

function fmtBandDb(v) {
  const n = Number(v) || 0;
  return `${n > 0 ? "+" : ""}${n}`;
}

function fmtDb(v) {
  const n = Number(v) || 0;
  return `${n > 0 ? "+" : ""}${n} dB`;
}

// Build static controls once
for (const [key, preset] of Object.entries(EQ_PRESETS)) {
  const opt = document.createElement("option");
  opt.value = key;
  opt.textContent = preset.label;
  selEqPreset.appendChild(opt);
}
const customOpt = document.createElement("option");
customOpt.value = "custom";
customOpt.textContent = "Custom";
selEqPreset.appendChild(customOpt);

for (const [key, preset] of Object.entries(AUDIO_FX_PRESETS)) {
  const opt = document.createElement("option");
  opt.value = key;
  opt.textContent = preset.label;
  selFxPreset.appendChild(opt);
}
const customFxOpt = document.createElement("option");
customFxOpt.value = "custom";
customFxOpt.textContent = "Custom";
selFxPreset.appendChild(customFxOpt);

const bandInputs = [];
const bandLabels = [];
EQ_BANDS.forEach((hz, idx) => {
  const cell = document.createElement("div");
  cell.className = "band-cell";
  const dbLbl = document.createElement("div");
  dbLbl.className = "band-db";
  dbLbl.textContent = "0";
  const range = document.createElement("input");
  range.type = "range";
  range.min = "-12";
  range.max = "12";
  range.step = "0.5";
  range.value = "0";
  range.className = "band-range";
  range.setAttribute("aria-label", `${fmtHz(hz)} Hz band`);
  range.addEventListener("input", () => {
    dbLbl.textContent = fmtBandDb(range.value);
    if (!settings) return;
    const bands = [...settings.eq.bands];
    bands[idx] = Number(range.value);
    settings.eq = { ...settings.eq, preset: "custom", bands };
    selEqPreset.value = "custom";
    scheduleEqSave(settings.eq, false);
  });
  range.addEventListener("change", () => {
    if (settings) scheduleEqSave(settings.eq, true);
  });
  const hzLbl = document.createElement("div");
  hzLbl.className = "band-hz";
  hzLbl.textContent = fmtHz(hz);
  cell.append(dbLbl, range, hzLbl);
  eqSlidersWrap.appendChild(cell);
  bandInputs.push(range);
  bandLabels.push(dbLbl);
});

const sbCheckboxes = new Map();
SPONSORBLOCK_CATEGORIES.forEach((cat) => {
  const lbl = document.createElement("label");
  lbl.className = "chip";
  const inp = document.createElement("input");
  inp.type = "checkbox";
  inp.addEventListener("change", () => {
    if (!settings) return;
    const selected = SPONSORBLOCK_CATEGORIES.filter((c) => sbCheckboxes.get(c).checked);
    savePatch({ sponsorBlockCategories: selected });
  });
  const span = document.createElement("span");
  span.textContent = SB_LABELS[cat] || cat;
  lbl.append(inp, span);
  sbCatsWrap.appendChild(lbl);
  sbCheckboxes.set(cat, inp);
});

const themeCards = new Map();
for (const [id, t] of Object.entries(THEME_PRESETS)) {
  const card = document.createElement("button");
  card.className = "theme-card";
  const head = document.createElement("div");
  head.className = "theme-head";
  const swatch = document.createElement("span");
  swatch.className = "theme-swatch";
  swatch.style.background = t.accent;
  const name = document.createElement("span");
  name.textContent = t.label;
  head.append(swatch, name);
  const desc = document.createElement("div");
  desc.className = "theme-desc";
  desc.textContent = t.desc;
  card.append(head, desc);
  card.addEventListener("click", () => savePatch({ theme: id }));
  themeGrid.appendChild(card);
  themeCards.set(id, card);
}

async function savePatch(patch) {
  const next = await window.popoverApi.updateSettings(patch);
  if (next) {
    settings = next;
    renderSettings();
  }
}

function renderBridge() {
  const discordMissing = Boolean(bridgeStatus.connected && bridgeStatus.discordConnected === false);
  if (bridgeStatus.connected && discordMissing) {
    bridgeDot.className = "hdr-dot warn";
    bridgeBadge.className = "status-badge warn";
    bridgeBadge.textContent = "No Discord";
    bridgeSub.textContent = bridgeStatus.version
      ? `ytm_bridge v${bridgeStatus.version} · Waiting for Discord…`
      : "Waiting for Discord…";
  } else if (bridgeStatus.connected) {
    bridgeDot.className = "hdr-dot ok";
    bridgeBadge.className = "status-badge ok";
    bridgeBadge.textContent = bridgeStatus.master ? "Connected" : "Connected (Slave)";
    bridgeSub.textContent = bridgeStatus.version
      ? `ytm_bridge v${bridgeStatus.version} · Discord IPC ready`
      : "Discord IPC ready";
  } else {
    bridgeDot.className = "hdr-dot warn";
    bridgeBadge.className = "status-badge warn";
    bridgeBadge.textContent = "Offline";
    bridgeSub.textContent = bridgeStatus.error || "Waiting for ytm_bridge.exe…";
  }

  const listenOn = Boolean(settings && settings.listenAlong);
  const rpcOn = Boolean(settings && settings.rpcEnabled);
  const tunnelLiveFromBridge = bridgeStatus.tunnelStatus === "ready";
  const showTunnel = Boolean(rpcOn && bridgeStatus.tunnelUrl && (listenOn || tunnelLiveFromBridge));
  const listeners = bridgeStatus.listenerCount || 0;
  const isLiveAudio = bridgeStatus.listenMode === "webrtc";
  tunnelBox.classList.toggle("hidden", !showTunnel);
  if (showTunnel) {
    tunnelUrlInput.value = bridgeStatus.tunnelUrl;
    if (tunnelLabel) {
      const prefix = isLiveAudio ? "Live Audio Link" : "Live Listen Along Link";
      tunnelLabel.textContent =
        listeners > 0 ? `${prefix} · ${listeners} listening` : prefix;
    }
  }

  if (footerStatus) {
    if (!rpcOn) footerStatus.textContent = "RPC Off";
    else if (discordMissing) footerStatus.textContent = "Waiting for Discord";
    else if (showTunnel) {
      const shortPrefix = isLiveAudio ? "Live Audio" : "Listen Along";
      footerStatus.textContent = listeners > 0 ? `${shortPrefix} · ${listeners}` : `${shortPrefix} Live`;
    } else if (bridgeStatus.connected) footerStatus.textContent = "RPC Ready";
    else footerStatus.textContent = "Connecting…";
  }

  const cfVisible = !cfProgressBox.classList.contains("hidden");
  const bridgeTunnelActive =
    bridgeStatus.tunnelStatus === "starting" ||
    bridgeStatus.tunnelStatus === "warming" ||
    bridgeStatus.tunnelStatus === "error";
  const showPending = (listenOn || bridgeTunnelActive) && !showTunnel && !cfVisible;
  tunnelPendingBox.classList.toggle("hidden", !showPending);
  if (showPending) {
    const isWarming = bridgeStatus.tunnelStatus === "warming";
    const hasErr = Boolean(
      !isWarming &&
        rpcOn &&
        (bridgeStatus.tunnelStatus === "error" || bridgeStatus.tunnelError || bridgeStatus.error)
    );
    if (btnRetryTunnel) btnRetryTunnel.classList.toggle("hidden", !hasErr);
    if (!rpcOn) {
      tunnelPendingLabel.textContent = "Enable Discord Rich Presence to activate the tunnel";
    } else if (isWarming) {
      tunnelPendingLabel.textContent = "Warming up link (waiting for Cloudflare DNS)…";
    } else if (bridgeStatus.tunnelError || bridgeStatus.error) {
      tunnelPendingLabel.textContent = bridgeStatus.tunnelError || bridgeStatus.error;
    } else {
      tunnelPendingLabel.textContent = "Starting Cloudflare Quick Tunnel…";
    }
  } else if (btnRetryTunnel) {
    btnRetryTunnel.classList.add("hidden");
  }
}

function updateMaxListenersStatus(val, mode, wasClamped = false) {
  if (!lblMaxListenersStatus) return;
  if (wasClamped) {
    lblMaxListenersStatus.className = "mode-status warn";
    lblMaxListenersStatus.textContent = "Auto-adjusted to 200 (max for YT Sync on Cloudflare)";
  } else if (mode === "webrtc" && val > 200) {
    lblMaxListenersStatus.className = "mode-status warn";
    lblMaxListenersStatus.textContent = `Limit set to ${val} — higher rooms add relay hops & signaling load`;
  } else {
    lblMaxListenersStatus.className = "mode-status ok";
    lblMaxListenersStatus.textContent = `Allowing up to ${val} listener${val === 1 ? "" : "s"}`;
  }
}

function renderListenModeDetails(wasClamped = false) {
  if (!settings) return;
  const mode = settings.listenAlongMode === "webrtc" ? "webrtc" : "youtube";
  const bitrate = settings.rtcBitrate === 96 || settings.rtcBitrate === 192 ? settings.rtcBitrate : 128;
  const cap = mode === "webrtc" ? 10000 : 200;
  const maxL = Math.max(1, Math.min(cap, Math.floor(Number(settings.maxListeners)) || 100));

  if (selListenMode) selListenMode.value = mode;
  if (wrapRtcBitrate) wrapRtcBitrate.classList.toggle("hidden", mode !== "webrtc");
  if (selRtcBitrate) selRtcBitrate.value = String(bitrate);
  if (listenModeInfo) listenModeInfo.classList.toggle("webrtc", mode === "webrtc");

  if (mode === "webrtc") {
    if (listenModeTitle) listenModeTitle.textContent = "Live Audio Stream (WebRTC P2P · Beta)";
    if (listenModeDesc) {
      listenModeDesc.textContent =
        "Streams your live player audio (speed, pitch & non-music tracks) in stereo Opus over a 1→4→16 P2P tree. Ad breaks mute at 0 ms.";
    }
    if (listenModeNote) {
      listenModeNote.textContent = `Needs: ~${bitrate}–${bitrate * 4} kbps host upload + public STUN (direct P2P shares IP with room peers). Strict CGNAT listeners auto-fall back to YT Sync.`;
    }
    if (lblMaxListenersDesc) {
      lblMaxListenersDesc.textContent = "Custom room limit (up to 10,000 in Live Audio P2P mode)";
    }
  } else {
    if (listenModeTitle) listenModeTitle.textContent = "YouTube Sync (0.05× + Smooth PLL · Recommended)";
    if (listenModeDesc) {
      listenModeDesc.textContent =
        "Friends load the track in YouTube's embed synced to your clock with ping compensation. Locks 0.05× speeds natively and smoothly nudges in-between speeds.";
    }
    if (listenModeNote) {
      listenModeNote.textContent =
        "Needs: zero host upload bandwidth; works reliably behind any ISP/CGNAT. Uploader-blocked tracks show synced progress only.";
    }
    if (lblMaxListenersDesc) {
      lblMaxListenersDesc.textContent = "Concurrent room limit (auto-capped at 200 on Cloudflare YT Sync)";
    }
  }

  if (inpMaxListeners && document.activeElement !== inpMaxListeners) {
    inpMaxListeners.value = String(maxL);
  }
  updateMaxListenersStatus(maxL, mode, wasClamped);
}

function renderSettings() {
  if (!settings) return;
  chkRpc.checked = Boolean(settings.rpcEnabled);
  chkRpcTimer.checked = settings.showSessionTimer !== false;
  chkRpcPaused.checked = Boolean(settings.showPaused);
  chkRpcLyrics.checked = Boolean(settings.showLyricsButton);
  chkRpcCleanTitles.checked = Boolean(settings.cleanTitles);
  if (chkRpcSpeedBadge) chkRpcSpeedBadge.checked = settings.showPlaybackRate !== false;
  selRpcSidebar.value = settings.statusDisplayType || "details";
  selRpcApp.value = settings.ytmApp === "youtube" ? "youtube" : "ytmusic";
  chkListen.checked = Boolean(settings.listenAlong);
  renderListenModeDetails(false);
  chkHostReactions.checked = settings.showHostReactions !== false;
  if (document.activeElement !== inpHostName) {
    inpHostName.value = settings.hostName || "";
  }
  chkPw.checked = Boolean(settings.roomPasswordEnabled);
  pwWrap.classList.toggle("hidden", !settings.roomPasswordEnabled);
  if (document.activeElement !== inpPw) {
    inpPw.value = settings.roomPassword || "";
  }
  chkCt.checked = Boolean(settings.customTunnelEnabled);
  ctWrap.classList.toggle("hidden", !settings.customTunnelEnabled);
  if (document.activeElement !== inpCtUrl) {
    inpCtUrl.value = settings.customTunnelUrl || "";
  }
  if (document.activeElement !== inpCtToken) {
    inpCtToken.value = settings.customTunnelToken || "";
  }

  chkAdblock.checked = Boolean(settings.adblock);
  chkSb.checked = Boolean(settings.sponsorBlock);
  const activeCats = new Set(settings.sponsorBlockCategories || []);
  for (const [cat, inp] of sbCheckboxes.entries()) {
    inp.checked = activeCats.has(cat);
    inp.parentElement.classList.toggle("on", inp.checked);
  }
  sbCatsWrap.classList.toggle("hidden", !settings.sponsorBlock);
  chkNonStop.checked = Boolean(settings.nonStop);
  chkRyd.checked = Boolean(settings.returnDislike);
  chkFade.checked = Boolean(settings.fadeTransitions);
  fadeRow.classList.toggle("hidden", !settings.fadeTransitions);
  rngFade.value = String(settings.fadeDurationSec || 3);
  lblFade.textContent = `${settings.fadeDurationSec || 3}s`;

  chkExpVol.checked = Boolean(settings.exponentialVolume);
  selVolStep.value = String(settings.volumeStep || 2);
  const rate = Number(settings.playbackRate) || 1;
  rngSpeed.value = String(Math.max(0.25, Math.min(4, rate)));
  if (document.activeElement !== inpSpeed) inpSpeed.value = String(rate);
  lblSpeed.textContent = `${rate.toFixed(2)}×`;
  chkPitch.checked = settings.preservesPitch !== false;
  chkSkipDisliked.checked = Boolean(settings.skipDisliked);
  chkNoAutoplay.checked = Boolean(settings.disableAutoplayOnLaunch);
  chkAddTop.checked = Boolean(settings.addToTopOfPlaylist);
  renderAudioDevices();

  const ap = settings.addonPrefs || {};
  chkSbAutoSkip.checked = ap.sbAutoSkip !== false;
  chkSbToast.checked = ap.sbShowToast !== false;
  selRydFormat.value = ap.rydFormat || "compact";
  chkRydRatio.checked = Boolean(ap.rydShowRatio);
  selCaptionsMode.value = ap.captionsMode || "default";
  selVideoQuality.value = ap.videoQuality || "auto";

  chkHotCues.checked = Boolean(settings.hotCuesEnabled);
  hotCuesBox.classList.toggle("hidden", !settings.hotCuesEnabled);
  renderHotCues();
  renderBlocklist();

  chkResumeTrack.checked = Boolean(settings.resumeLastTrack);
  chkLockPause.checked = Boolean(settings.pauseOnLockScreen);

  chkMiniLyrics.checked = settings.miniPlayerLyrics !== false;
  chkNotif.checked = Boolean(settings.trackNotifications);
  chkHotkeys.checked = Boolean(settings.globalShortcuts);
  hotkeysBox.classList.toggle("hidden", !settings.globalShortcuts);
  const hk = settings.globalShortcutKeys || DEFAULT_HOTKEYS;
  if (!inpHkPlay.classList.contains("recording")) inpHkPlay.value = formatAccelDisplay(hk.playPause);
  if (!inpHkPrev.classList.contains("recording")) inpHkPrev.value = formatAccelDisplay(hk.prev);
  if (!inpHkNext.classList.contains("recording")) inpHkNext.value = formatAccelDisplay(hk.next);
  for (const field of OPTIONAL_HOTKEY_FIELDS) {
    const el = optionalHkInputs[field];
    if (el && !el.classList.contains("recording")) {
      el.value = formatAccelDisplay(hk[field] || "");
    }
  }
  chkTray.checked = Boolean(settings.closeToTray);
  chkStartup.checked = Boolean(settings.startWithWindows);
  chkStartMin.checked = Boolean(settings.startMinimized);

  const lfm = settings.lastfm || {};
  const lfmAuthed = Boolean(lfm.sessionKey);
  chkLfm.checked = Boolean(lfm.enabled && lfmAuthed);
  chkLfm.disabled = !lfmAuthed;
  lfmSetup.classList.toggle("hidden", lfmAuthed);
  lfmConnected.classList.toggle("hidden", !lfmAuthed);
  if (lfmAuthed) {
    lfmDesc.textContent = `Signed in as ${lfm.username || "Last.fm user"}`;
    lfmUserLbl.textContent = `Connected: ${lfm.username || "Last.fm"}`;
  } else {
    lfmDesc.textContent = "Not connected — scrobble plays to your profile";
    if (document.activeElement !== inpLfmKey) inpLfmKey.value = lfm.apiKey || "";
    if (document.activeElement !== inpLfmSecret) inpLfmSecret.value = lfm.apiSecret || "";
  }

  const lb = settings.listenbrainz || {};
  const lbAuthed = Boolean(lb.token && lb.username);
  chkLb.checked = Boolean(lb.enabled && lbAuthed);
  chkLb.disabled = !lbAuthed;
  lbSetup.classList.toggle("hidden", lbAuthed);
  lbConnected.classList.toggle("hidden", !lbAuthed);
  if (lbAuthed) {
    lbDesc.textContent = `Signed in as ${lb.username}`;
    lbUserLbl.textContent = `Connected: ${lb.username}`;
  } else {
    lbDesc.textContent = "Open-source scrobbling with a single user token";
  }

  const obs = settings.companionApi || { enabled: false, port: 28454 };
  chkObs.checked = Boolean(obs.enabled);
  obsBox.classList.toggle("hidden", !obs.enabled);
  if (document.activeElement !== inpObsPort) {
    inpObsPort.value = String(obs.port || 28454);
  }
  renderCompanionStatus();

  chkEq.checked = Boolean(settings.eq.enabled);
  selEqPreset.value = settings.eq.preset || "flat";
  rngPreamp.value = String(settings.eq.preamp || 0);
  lblPreamp.textContent = fmtDb(settings.eq.preamp || 0);
  (settings.eq.bands || []).forEach((val, idx) => {
    if (bandInputs[idx]) {
      bandInputs[idx].value = String(val);
      bandLabels[idx].textContent = fmtBandDb(val);
    }
  });

  const fx = settings.audioFx || DEFAULT_AUDIO_FX;
  selFxPreset.value = fx.preset || "off";
  rngFxBoost.value = String(fx.boostPercent || 100);
  if (document.activeElement !== inpFxBoost) inpFxBoost.value = String(fx.boostPercent || 100);
  chkFxLimiter.checked = fx.limiter !== false;
  chkFxReverb.checked = Boolean(fx.reverb);
  rngFxReverbRoom.value = String(fx.reverbRoom ?? 0.45);
  lblFxReverbRoom.textContent = `${Math.round((fx.reverbRoom ?? 0.45) * 100)}%`;
  rngFxReverbWet.value = String(fx.reverbWet ?? 0.28);
  lblFxReverbWet.textContent = `${Math.round((fx.reverbWet ?? 0.28) * 100)}%`;
  chkFxDeEsser.checked = Boolean(fx.deEsser);
  rngFxDeEsserAmt.value = String(fx.deEsserAmount ?? 6);
  lblFxDeEsserAmt.textContent = `-${fx.deEsserAmount ?? 6} dB`;
  chkFxComp.checked = Boolean(fx.compressor);
  rngFxCompStr.value = String(fx.compressorStrength ?? 0.5);
  lblFxCompStr.textContent = `${Math.round((fx.compressorStrength ?? 0.5) * 100)}%`;
  rngFxWidth.value = String(fx.stereoWidth ?? 1);
  lblFxWidth.textContent = `${Math.round((fx.stereoWidth ?? 1) * 100)}%`;
  chkFxMono.checked = Boolean(fx.mono);
  chkFxSilence.checked = Boolean(fx.skipSilence);
  chkFxVis.checked = Boolean(fx.visualizer);

  const ui = settings.uiTweaks || {};
  chkUiHideVideo.checked = Boolean(ui.hideVideo);
  chkUiAmbient.checked = Boolean(ui.ambientMode);
  chkUiBlurNav.checked = Boolean(ui.blurNavBar);
  chkUiCompactSide.checked = Boolean(ui.compactSidebar);
  chkUiHidePodcasts.checked = Boolean(ui.hidePodcasts);
  chkUiPerf.checked = Boolean(ui.performanceMode);
  chkUiUnobtrusive.checked = Boolean(ui.unobtrusivePlayer);

  for (const [id, card] of themeCards.entries()) {
    card.classList.toggle("active", settings.theme === id);
  }
  const nextCustomCss = settings.customCss || "";
  if (nextCustomCss !== lastSyncedCustomCss) {
    lastSyncedCustomCss = nextCustomCss;
    if (document.activeElement !== txtCss) {
      txtCss.value = nextCustomCss;
    }
  }
  renderCssTemplates();

  renderBridge();
}

// Event bindings
chkRpc.addEventListener("change", () => savePatch({ rpcEnabled: chkRpc.checked }));
chkRpcTimer.addEventListener("change", () => savePatch({ showSessionTimer: chkRpcTimer.checked }));
chkRpcPaused.addEventListener("change", () => savePatch({ showPaused: chkRpcPaused.checked }));
chkRpcLyrics.addEventListener("change", () => savePatch({ showLyricsButton: chkRpcLyrics.checked }));
chkRpcCleanTitles.addEventListener("change", () => savePatch({ cleanTitles: chkRpcCleanTitles.checked }));
chkRpcSpeedBadge.addEventListener("change", () => savePatch({ showPlaybackRate: chkRpcSpeedBadge.checked }));
selRpcSidebar.addEventListener("change", () => savePatch({ statusDisplayType: selRpcSidebar.value }));
selRpcApp.addEventListener("change", () => savePatch({ ytmApp: selRpcApp.value }));
chkListen.addEventListener("change", () => savePatch({ listenAlong: chkListen.checked }));
selListenMode.addEventListener("change", () => {
  const mode = selListenMode.value === "webrtc" ? "webrtc" : "youtube";
  const curMax = Math.floor(Number(settings && settings.maxListeners)) || 100;
  const capped = mode === "webrtc" ? Math.max(1, Math.min(10000, curMax)) : Math.max(1, Math.min(200, curMax));
  savePatch({ listenAlongMode: mode, maxListeners: capped });
});
selRtcBitrate.addEventListener("change", () => {
  const n = Number(selRtcBitrate.value);
  const bitrate = n === 96 || n === 192 ? n : 128;
  savePatch({ rtcBitrate: bitrate });
});
function saveMaxListeners() {
  const mode = settings && settings.listenAlongMode === "webrtc" ? "webrtc" : "youtube";
  const parsedRaw = window.popoverApi.parseSmartNumber(inpMaxListeners.value);
  const parsed = parsedRaw !== null ? Math.floor(parsedRaw) : NaN;
  if (!Number.isFinite(parsed) || parsed < 1) {
    if (lblMaxListenersStatus) {
      lblMaxListenersStatus.className = "mode-status err";
      lblMaxListenersStatus.textContent = "Enter a number of at least 1";
    }
    return;
  }
  const cap = mode === "webrtc" ? 10000 : 200;
  const clamped = Math.min(cap, parsed);
  const wasClamped = mode !== "webrtc" && parsed > 200;
  inpMaxListeners.value = String(clamped);
  savePatch({ maxListeners: clamped }).then(() => {
    if (wasClamped) updateMaxListenersStatus(clamped, mode, true);
  });
  btnSaveMaxListeners.textContent = wasClamped ? "Capped" : "Saved";
  setTimeout(() => { btnSaveMaxListeners.textContent = "Save"; }, 1300);
}
btnSaveMaxListeners.addEventListener("click", saveMaxListeners);
inpMaxListeners.addEventListener("keydown", (ev) => {
  if (ev.key === "Enter") {
    ev.preventDefault();
    saveMaxListeners();
  }
});
chkHostReactions.addEventListener("change", () => savePatch({ showHostReactions: chkHostReactions.checked }));
function saveHostName() {
  savePatch({ hostName: inpHostName.value.trim().slice(0, 32) });
  btnSaveHostName.textContent = "Saved";
  setTimeout(() => { btnSaveHostName.textContent = "Save"; }, 1200);
}
btnSaveHostName.addEventListener("click", saveHostName);
inpHostName.addEventListener("keydown", (ev) => {
  if (ev.key === "Enter") {
    ev.preventDefault();
    saveHostName();
  }
});
chkPw.addEventListener("change", () => {
  pwWrap.classList.toggle("hidden", !chkPw.checked);
  savePatch({ roomPasswordEnabled: chkPw.checked, roomPassword: inpPw.value });
});
function saveRoomPassword() {
  savePatch({ roomPasswordEnabled: chkPw.checked, roomPassword: inpPw.value });
  btnSavePw.textContent = "Saved";
  setTimeout(() => { btnSavePw.textContent = "Save"; }, 1200);
}
btnSavePw.addEventListener("click", saveRoomPassword);
inpPw.addEventListener("keydown", (ev) => {
  if (ev.key === "Enter") {
    ev.preventDefault();
    saveRoomPassword();
  }
});
chkCt.addEventListener("change", () => {
  ctWrap.classList.toggle("hidden", !chkCt.checked);
  savePatch({
    customTunnelEnabled: chkCt.checked,
    customTunnelUrl: inpCtUrl.value,
    customTunnelToken: inpCtToken.value,
  });
});
function saveCustomTunnel() {
  savePatch({
    customTunnelEnabled: chkCt.checked,
    customTunnelUrl: inpCtUrl.value,
    customTunnelToken: inpCtToken.value,
  });
  btnSaveCt.textContent = "Saved";
  setTimeout(() => { btnSaveCt.textContent = "Save"; }, 1200);
}
btnSaveCt.addEventListener("click", saveCustomTunnel);
inpCtToken.addEventListener("keydown", (ev) => {
  if (ev.key === "Enter") {
    ev.preventDefault();
    saveCustomTunnel();
  }
});
btnCopyTunnel.addEventListener("click", async () => {
  if (!tunnelUrlInput.value) return;
  await window.popoverApi.copyText(tunnelUrlInput.value);
  btnCopyTunnel.textContent = "Copied!";
  setTimeout(() => { btnCopyTunnel.textContent = "Copy"; }, 1400);
});
if (btnRetryTunnel) {
  btnRetryTunnel.addEventListener("click", async () => {
    btnRetryTunnel.disabled = true;
    try {
      await window.popoverApi.retryTunnel();
    } finally {
      setTimeout(() => { btnRetryTunnel.disabled = false; }, 1000);
    }
  });
}

chkAdblock.addEventListener("change", () => savePatch({ adblock: chkAdblock.checked }));
chkSb.addEventListener("change", () => savePatch({ sponsorBlock: chkSb.checked }));
chkNonStop.addEventListener("change", () => savePatch({ nonStop: chkNonStop.checked }));
chkRyd.addEventListener("change", () => savePatch({ returnDislike: chkRyd.checked }));
chkFade.addEventListener("change", () => {
  fadeRow.classList.toggle("hidden", !chkFade.checked);
  savePatch({ fadeTransitions: chkFade.checked });
});
rngFade.addEventListener("input", () => {
  lblFade.textContent = `${rngFade.value}s`;
});
rngFade.addEventListener("change", () => {
  savePatch({ fadeDurationSec: Number(rngFade.value) });
});
chkExpVol.addEventListener("change", () => savePatch({ exponentialVolume: chkExpVol.checked }));
selVolStep.addEventListener("change", () => savePatch({ volumeStep: Number(selVolStep.value) }));
rngSpeed.addEventListener("input", () => {
  const v = Number(rngSpeed.value);
  lblSpeed.textContent = `${v.toFixed(2)}×`;
  inpSpeed.value = String(v);
});
rngSpeed.addEventListener("change", () => savePatch({ playbackRate: Number(rngSpeed.value) }));
function applyCustomSpeedInput() {
  const v = window.popoverApi.parseSmartNumber(inpSpeed.value);
  if (v === null) {
    if (settings) inpSpeed.value = String(Number(settings.playbackRate) || 1);
    return;
  }
  const clamped = Math.max(0.0625, Math.min(16, Math.round(v * 10000) / 10000));
  inpSpeed.value = String(clamped);
  savePatch({ playbackRate: clamped });
}
inpSpeed.addEventListener("change", applyCustomSpeedInput);
inpSpeed.addEventListener("keydown", (ev) => {
  if (ev.key === "Enter") {
    ev.preventDefault();
    applyCustomSpeedInput();
  }
});
btnSpeedReset.addEventListener("click", () => savePatch({ playbackRate: 1 }));
chkPitch.addEventListener("change", () => savePatch({ preservesPitch: chkPitch.checked }));
chkSkipDisliked.addEventListener("change", () => savePatch({ skipDisliked: chkSkipDisliked.checked }));
chkNoAutoplay.addEventListener("change", () => savePatch({ disableAutoplayOnLaunch: chkNoAutoplay.checked }));
chkAddTop.addEventListener("change", () => savePatch({ addToTopOfPlaylist: chkAddTop.checked }));

chkSbAutoSkip.addEventListener("change", () => savePatch({ addonPrefs: { sbAutoSkip: chkSbAutoSkip.checked } }));
chkSbToast.addEventListener("change", () => savePatch({ addonPrefs: { sbShowToast: chkSbToast.checked } }));
selRydFormat.addEventListener("change", () => savePatch({ addonPrefs: { rydFormat: selRydFormat.value } }));
chkRydRatio.addEventListener("change", () => savePatch({ addonPrefs: { rydShowRatio: chkRydRatio.checked } }));
selCaptionsMode.addEventListener("change", () => savePatch({ addonPrefs: { captionsMode: selCaptionsMode.value } }));
selVideoQuality.addEventListener("change", () => savePatch({ addonPrefs: { videoQuality: selVideoQuality.value } }));
chkResumeTrack.addEventListener("change", () => savePatch({ resumeLastTrack: chkResumeTrack.checked }));
chkLockPause.addEventListener("change", () => savePatch({ pauseOnLockScreen: chkLockPause.checked }));
btnFullscreen.addEventListener("click", () => window.popoverApi.toggleFullscreen());

function renderAdblockStatus(st) {
  if (!st) {
    lblAdblockStatus.textContent = "Unavailable";
    return;
  }
  if (!st.cacheExists) {
    lblAdblockStatus.textContent = st.ready ? "Active (in-memory)" : "Filter cache not downloaded yet";
    return;
  }
  const kb = Math.max(1, Math.round((st.cacheSizeBytes || 0) / 1024));
  const dateStr = st.cacheUpdatedAt ? new Date(st.cacheUpdatedAt).toLocaleDateString() : "";
  lblAdblockStatus.textContent = `Cached (${kb} KB${dateStr ? " · " + dateStr : ""})`;
}

btnAdblockRefresh.addEventListener("click", async () => {
  btnAdblockRefresh.disabled = true;
  btnAdblockRefresh.textContent = "Updating…";
  try {
    const res = await window.popoverApi.refreshAdblock().catch(() => null);
    if (res && res.status) renderAdblockStatus(res.status);
    btnAdblockRefresh.textContent = res && res.ok ? "Updated!" : "Failed";
  } finally {
    setTimeout(() => {
      btnAdblockRefresh.textContent = "Refresh Now";
      btnAdblockRefresh.disabled = false;
    }, 1400);
  }
});

function renderStreamInfo(info) {
  if (!info || !info.codec) {
    streamInfoLbl.textContent = "Play a track to inspect audio codec";
    return;
  }
  const parts = [info.codec];
  if (info.bitrateKbps > 0) parts.push(`${info.bitrateKbps} kbps`);
  if (info.sampleRate > 0) parts.push(`${Math.round(info.sampleRate / 1000)} kHz`);
  if (typeof info.loudnessDb === "number" && Number.isFinite(info.loudnessDb)) {
    parts.push(`${info.loudnessDb.toFixed(1)} dB`);
  }
  streamInfoLbl.textContent = parts.join(" · ");
}

function renderHotCues() {
  if (!hotCuesGrid) return;
  hotCuesGrid.textContent = "";
  const vid = (currentTrackMeta && currentTrackMeta.videoId) || "";
  const cues = (settings && settings.hotCues && vid && settings.hotCues[vid]) || {};
  for (let i = 0; i <= 9; i++) {
    const slot = String(i);
    const cue = cues[slot];
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = cue ? "cue-pad set" : "cue-pad";
    const num = document.createElement("span");
    num.textContent = slot;
    const t = document.createElement("span");
    t.className = "cue-pad-t";
    t.textContent = cue ? window.popoverApi.formatTimestampMs(cue.timeSec).slice(0, 7) : "—";
    btn.append(num, t);
    btn.title = cue
      ? `Click to jump to ${window.popoverApi.formatTimestampMs(cue.timeSec)} (right-click to clear)`
      : `Empty slot #${slot} (press Shift+${slot} while playing to save)`;
    btn.addEventListener("click", () => {
      if (!cue) return;
      window.popoverApi.sendPlayerCommand({
        type: "TRIGGER_HOT_CUE",
        slot,
        timeSec: cue.timeSec,
        speed: cue.speed,
        preservesPitch: cue.preservesPitch,
      });
    });
    btn.addEventListener("contextmenu", async (ev) => {
      ev.preventDefault();
      if (!cue || !vid) return;
      const next = await window.popoverApi.setHotCue({ videoId: vid, slot, cue: null });
      if (next) {
        settings = next;
        renderSettings();
      }
    });
    hotCuesGrid.appendChild(btn);
  }
}

chkHotCues.addEventListener("change", () => savePatch({ hotCuesEnabled: chkHotCues.checked }));
btnHotCuesClear.addEventListener("click", async () => {
  const vid = (currentTrackMeta && currentTrackMeta.videoId) || "";
  if (!vid) return;
  const next = await window.popoverApi.clearHotCues(vid);
  if (next) {
    settings = next;
    renderSettings();
  }
});

function renderBlocklist() {
  if (!blocklistChips) return;
  blocklistChips.textContent = "";
  const bl = (settings && settings.blocklist) || { artists: [], tracks: [] };
  const items = [
    ...(bl.artists || []).map((v) => ({ type: "artist", value: v })),
    ...(bl.tracks || []).map((v) => ({ type: "track", value: v })),
  ];
  for (const item of items) {
    const chip = document.createElement("span");
    chip.className = "block-chip";
    const lbl = document.createElement("span");
    lbl.textContent = `${item.type === "artist" ? "👤" : "♪"} ${item.value}`;
    const rm = document.createElement("button");
    rm.type = "button";
    rm.className = "block-chip-x";
    rm.textContent = "×";
    rm.title = "Remove from blocklist";
    rm.addEventListener("click", () => {
      const cur = (settings && settings.blocklist) || { artists: [], tracks: [] };
      const key = item.type === "artist" ? "artists" : "tracks";
      const nextList = (cur[key] || []).filter((x) => x !== item.value);
      savePatch({ blocklist: { [key]: nextList } });
    });
    chip.append(lbl, rm);
    blocklistChips.appendChild(chip);
  }
}

function addBlocklistEntry(type, rawVal) {
  const val = String(rawVal || "").trim().slice(0, 100);
  if (!val || !settings) return;
  const cur = settings.blocklist || { artists: [], tracks: [] };
  const key = type === "track" ? "tracks" : "artists";
  const list = Array.isArray(cur[key]) ? [...cur[key]] : [];
  if (!list.some((x) => x.toLowerCase() === val.toLowerCase())) {
    list.push(val);
    savePatch({ blocklist: { [key]: list } });
  }
}

btnBlockAdd.addEventListener("click", () => {
  addBlocklistEntry(selBlockType.value, inpBlockText.value);
  inpBlockText.value = "";
});
inpBlockText.addEventListener("keydown", (ev) => {
  if (ev.key === "Enter") {
    ev.preventDefault();
    addBlocklistEntry(selBlockType.value, inpBlockText.value);
    inpBlockText.value = "";
  }
});
btnBlockCurrent.addEventListener("click", () => {
  if (currentTrackMeta && currentTrackMeta.artist) {
    addBlocklistEntry("artist", currentTrackMeta.artist);
  }
});

function showMigrationMsg(text) {
  if (!text) {
    lblMigrationMsg.classList.add("hidden");
    lblMigrationMsg.textContent = "";
    return;
  }
  lblMigrationMsg.textContent = text;
  lblMigrationMsg.classList.remove("hidden");
}

btnSettingsExport.addEventListener("click", async () => {
  const res = await window.popoverApi.exportSettings().catch(() => null);
  if (!res || res.canceled) return;
  showMigrationMsg(res.ok ? "Settings exported cleanly (secrets excluded)." : res.error || "Export failed.");
});
btnSettingsImport.addEventListener("click", async () => {
  const res = await window.popoverApi.importSettings().catch(() => null);
  if (!res || res.canceled) return;
  if (res.ok && res.settings) {
    settings = res.settings;
    renderSettings();
    showMigrationMsg("Settings restored!");
  } else {
    showMigrationMsg((res && res.error) || "Import failed.");
  }
});
btnPearImport.addEventListener("click", async () => {
  const res = await window.popoverApi.importPearConfig().catch(() => null);
  if (!res || res.canceled) return;
  if (res.ok && res.settings) {
    settings = res.settings;
    renderSettings();
    const count = Array.isArray(res.importedKeys) ? res.importedKeys.length : 0;
    showMigrationMsg(`Imported ${count} settings from Pear Desktop.`);
  } else {
    showMigrationMsg((res && res.error) || "Pear Desktop import failed.");
  }
});

// Audio FX Rack bindings
function updateAudioFxField(patch, immediate = true) {
  if (!settings) return;
  const nextFx = { ...(settings.audioFx || DEFAULT_AUDIO_FX), preset: "custom", ...patch };
  settings.audioFx = nextFx;
  selFxPreset.value = "custom";
  scheduleFxSave(nextFx, immediate);
}
selFxPreset.addEventListener("change", () => {
  const key = selFxPreset.value;
  if (AUDIO_FX_PRESETS[key]) {
    savePatch({ audioFx: { ...DEFAULT_AUDIO_FX, ...AUDIO_FX_PRESETS[key].fx, preset: key } });
  }
});
btnFxReset.addEventListener("click", () => savePatch({ audioFx: { ...DEFAULT_AUDIO_FX } }));
rngFxBoost.addEventListener("input", () => {
  const v = Number(rngFxBoost.value);
  inpFxBoost.value = String(v);
  updateAudioFxField({ boostPercent: v }, false);
});
rngFxBoost.addEventListener("change", () => updateAudioFxField({ boostPercent: Number(rngFxBoost.value) }, true));
function applyBoostInput() {
  const parsed = window.popoverApi.parseSmartNumber(inpFxBoost.value);
  const v = Math.max(100, Math.min(1000, Math.round(parsed !== null ? parsed : 100)));
  rngFxBoost.value = String(v);
  inpFxBoost.value = String(v);
  updateAudioFxField({ boostPercent: v }, true);
}
inpFxBoost.addEventListener("change", applyBoostInput);
inpFxBoost.addEventListener("keydown", (ev) => {
  if (ev.key === "Enter") {
    ev.preventDefault();
    applyBoostInput();
  }
});
chkFxLimiter.addEventListener("change", () => updateAudioFxField({ limiter: chkFxLimiter.checked }, true));
chkFxReverb.addEventListener("change", () => updateAudioFxField({ reverb: chkFxReverb.checked }, true));
rngFxReverbRoom.addEventListener("input", () => {
  const v = Number(rngFxReverbRoom.value);
  lblFxReverbRoom.textContent = `${Math.round(v * 100)}%`;
  updateAudioFxField({ reverbRoom: v }, false);
});
rngFxReverbRoom.addEventListener("change", () => updateAudioFxField({ reverbRoom: Number(rngFxReverbRoom.value) }, true));
rngFxReverbWet.addEventListener("input", () => {
  const v = Number(rngFxReverbWet.value);
  lblFxReverbWet.textContent = `${Math.round(v * 100)}%`;
  updateAudioFxField({ reverbWet: v }, false);
});
rngFxReverbWet.addEventListener("change", () => updateAudioFxField({ reverbWet: Number(rngFxReverbWet.value) }, true));
chkFxDeEsser.addEventListener("change", () => updateAudioFxField({ deEsser: chkFxDeEsser.checked }, true));
rngFxDeEsserAmt.addEventListener("input", () => {
  const v = Number(rngFxDeEsserAmt.value);
  lblFxDeEsserAmt.textContent = `-${v} dB`;
  updateAudioFxField({ deEsserAmount: v }, false);
});
rngFxDeEsserAmt.addEventListener("change", () => updateAudioFxField({ deEsserAmount: Number(rngFxDeEsserAmt.value) }, true));
chkFxComp.addEventListener("change", () => updateAudioFxField({ compressor: chkFxComp.checked }, true));
rngFxCompStr.addEventListener("input", () => {
  const v = Number(rngFxCompStr.value);
  lblFxCompStr.textContent = `${Math.round(v * 100)}%`;
  updateAudioFxField({ compressorStrength: v }, false);
});
rngFxCompStr.addEventListener("change", () => updateAudioFxField({ compressorStrength: Number(rngFxCompStr.value) }, true));
rngFxWidth.addEventListener("input", () => {
  const v = Number(rngFxWidth.value);
  lblFxWidth.textContent = `${Math.round(v * 100)}%`;
  updateAudioFxField({ stereoWidth: v }, false);
});
rngFxWidth.addEventListener("change", () => updateAudioFxField({ stereoWidth: Number(rngFxWidth.value) }, true));
chkFxMono.addEventListener("change", () => updateAudioFxField({ mono: chkFxMono.checked }, true));
chkFxSilence.addEventListener("change", () => updateAudioFxField({ skipSilence: chkFxSilence.checked }, true));
chkFxVis.addEventListener("change", () => updateAudioFxField({ visualizer: chkFxVis.checked }, true));

// UI & Visual Addons bindings
chkUiHideVideo.addEventListener("change", () => savePatch({ uiTweaks: { hideVideo: chkUiHideVideo.checked } }));
chkUiAmbient.addEventListener("change", () => savePatch({ uiTweaks: { ambientMode: chkUiAmbient.checked } }));
chkUiBlurNav.addEventListener("change", () => savePatch({ uiTweaks: { blurNavBar: chkUiBlurNav.checked } }));
chkUiCompactSide.addEventListener("change", () => savePatch({ uiTweaks: { compactSidebar: chkUiCompactSide.checked } }));
chkUiHidePodcasts.addEventListener("change", () => savePatch({ uiTweaks: { hidePodcasts: chkUiHidePodcasts.checked } }));
chkUiPerf.addEventListener("change", () => savePatch({ uiTweaks: { performanceMode: chkUiPerf.checked } }));
chkUiUnobtrusive.addEventListener("change", () => savePatch({ uiTweaks: { unobtrusivePlayer: chkUiUnobtrusive.checked } }));

function renderStatsSummary(st) {
  const s = st || { totalPlays: 0, totalListenSec: 0, uniqueTracks: 0, topTracks: [], topArtists: [] };
  if (statTotalPlays) statTotalPlays.textContent = String(s.totalPlays || 0);
  if (statTotalTime) statTotalTime.textContent = window.popoverApi.formatListenDuration(s.totalListenSec || 0);
  if (statUniqueTracks) statUniqueTracks.textContent = String(s.uniqueTracks || 0);

  if (statsTopTracks) {
    statsTopTracks.textContent = "";
    const list = Array.isArray(s.topTracks) ? s.topTracks : [];
    if (list.length === 0) {
      const empty = document.createElement("div");
      empty.className = "row-desc";
      empty.textContent = "No plays recorded yet — listen for 25s+ to start tracking.";
      statsTopTracks.appendChild(empty);
    } else {
      for (const t of list.slice(0, 6)) {
        const row = document.createElement("div");
        row.className = "stat-row";
        const name = document.createElement("span");
        name.className = "stat-row-name";
        name.textContent = t.artist ? `${t.title} — ${t.artist}` : t.title || "Untitled";
        const val = document.createElement("span");
        val.className = "stat-row-val";
        val.textContent = `${t.playCount}×`;
        row.append(name, val);
        statsTopTracks.appendChild(row);
      }
    }
  }

  if (statsTopArtists) {
    statsTopArtists.textContent = "";
    const list = Array.isArray(s.topArtists) ? s.topArtists : [];
    if (list.length === 0) {
      const empty = document.createElement("div");
      empty.className = "row-desc";
      empty.textContent = "No artist stats yet.";
      statsTopArtists.appendChild(empty);
    } else {
      for (const a of list.slice(0, 6)) {
        const row = document.createElement("div");
        row.className = "stat-row";
        const name = document.createElement("span");
        name.className = "stat-row-name";
        name.textContent = a.name || "Unknown";
        const val = document.createElement("span");
        val.className = "stat-row-val";
        val.textContent = `${a.playCount}× · ${window.popoverApi.formatListenDuration(a.totalSec || 0)}`;
        row.append(name, val);
        statsTopArtists.appendChild(row);
      }
    }
  }
}

async function refreshStatsView() {
  const st = await window.popoverApi.getStats().catch(() => null);
  renderStatsSummary(st);
}

if (btnStatsRefresh) {
  btnStatsRefresh.addEventListener("click", refreshStatsView);
}
if (btnStatsExport) {
  btnStatsExport.addEventListener("click", async () => {
    const res = await window.popoverApi.exportStats().catch(() => null);
    if (res && res.ok) {
      btnStatsExport.textContent = "Saved!";
      setTimeout(() => { btnStatsExport.textContent = "Export"; }, 1300);
    }
  });
}
if (btnStatsReset) {
  btnStatsReset.addEventListener("click", async () => {
    if (!statsResetArmed) {
      statsResetArmed = true;
      btnStatsReset.textContent = "Confirm?";
      if (statsResetTimer) clearTimeout(statsResetTimer);
      statsResetTimer = setTimeout(() => {
        statsResetArmed = false;
        btnStatsReset.textContent = "Reset";
      }, 3500);
      return;
    }
    statsResetArmed = false;
    const st = await window.popoverApi.resetStats().catch(() => null);
    btnStatsReset.textContent = "Reset";
    renderStatsSummary(st);
  });
}

function renderAudioDevices() {
  const savedId = (settings && settings.audioOutputDeviceId) || "";
  selAudioOut.textContent = "";
  const defOpt = document.createElement("option");
  defOpt.value = "";
  defOpt.textContent = "System Default";
  selAudioOut.appendChild(defOpt);
  let matched = savedId === "";
  for (const dev of audioDevices) {
    if (!dev || !dev.deviceId || dev.deviceId === "default") continue;
    const opt = document.createElement("option");
    opt.value = dev.deviceId;
    opt.textContent = dev.label || dev.deviceId;
    selAudioOut.appendChild(opt);
    if (dev.deviceId === savedId) matched = true;
  }
  if (!matched && savedId) {
    const fallback = document.createElement("option");
    fallback.value = savedId;
    fallback.textContent = "Saved Output (Disconnected)";
    selAudioOut.appendChild(fallback);
  }
  selAudioOut.value = savedId;
}

selAudioOut.addEventListener("change", () => savePatch({ audioOutputDeviceId: selAudioOut.value }));
btnRefreshAudio.addEventListener("click", () => {
  window.popoverApi.getAudioDevices().catch(() => {});
});

chkMiniLyrics.addEventListener("change", () => savePatch({ miniPlayerLyrics: chkMiniLyrics.checked }));
chkNotif.addEventListener("change", () => savePatch({ trackNotifications: chkNotif.checked }));
chkHotkeys.addEventListener("change", () => {
  hotkeysBox.classList.toggle("hidden", !chkHotkeys.checked);
  savePatch({ globalShortcuts: chkHotkeys.checked });
});
chkTray.addEventListener("change", () => savePatch({ closeToTray: chkTray.checked }));
chkStartup.addEventListener("change", () => savePatch({ startWithWindows: chkStartup.checked }));
chkStartMin.addEventListener("change", () => savePatch({ startMinimized: chkStartMin.checked }));

function formatAccelDisplay(acc) {
  return String(acc || "").replace(/CommandOrControl/g, "Ctrl");
}

function keyEventToAccelerator(ev) {
  const mods = [];
  if (ev.ctrlKey || ev.metaKey) mods.push("CommandOrControl");
  if (ev.altKey) mods.push("Alt");
  if (ev.shiftKey) mods.push("Shift");
  const k = ev.key;
  if (["Control", "Alt", "Shift", "Meta"].includes(k)) return null;
  let token = null;
  if (k === " ") token = "Space";
  else if (k === "ArrowLeft") token = "Left";
  else if (k === "ArrowRight") token = "Right";
  else if (k === "ArrowUp") token = "Up";
  else if (k === "ArrowDown") token = "Down";
  else if (/^F([1-9]|1[0-9]|2[0-4])$/.test(k)) token = k;
  else if (/^[a-zA-Z0-9]$/.test(k)) token = k.toUpperCase();
  if (!token || mods.length === 0) return null;
  return [...mods, token].join("+");
}

function bindHotkeyRecorder(inputEl, fieldKey, allowClear = false) {
  inputEl.addEventListener("focus", () => {
    inputEl.classList.add("recording");
    inputEl.value = "Press combo…";
  });
  inputEl.addEventListener("blur", () => {
    inputEl.classList.remove("recording");
    const hk = (settings && settings.globalShortcutKeys) || DEFAULT_HOTKEYS;
    inputEl.value = formatAccelDisplay(hk[fieldKey] || "");
  });
  inputEl.addEventListener("keydown", (ev) => {
    ev.preventDefault();
    ev.stopPropagation();
    if (ev.key === "Escape") {
      inputEl.blur();
      return;
    }
    if (allowClear && (ev.key === "Backspace" || ev.key === "Delete")) {
      inputEl.classList.remove("recording");
      inputEl.value = "";
      inputEl.blur();
      savePatch({ globalShortcutKeys: { [fieldKey]: "" } });
      return;
    }
    const acc = keyEventToAccelerator(ev);
    if (!acc) return;
    inputEl.classList.remove("recording");
    inputEl.value = formatAccelDisplay(acc);
    inputEl.blur();
    savePatch({ globalShortcutKeys: { [fieldKey]: acc } });
  });
}
bindHotkeyRecorder(inpHkPlay, "playPause", false);
bindHotkeyRecorder(inpHkPrev, "prev", false);
bindHotkeyRecorder(inpHkNext, "next", false);
for (const field of OPTIONAL_HOTKEY_FIELDS) {
  if (optionalHkInputs[field]) bindHotkeyRecorder(optionalHkInputs[field], field, true);
}
btnHkReset.addEventListener("click", () => {
  savePatch({ globalShortcutKeys: { ...DEFAULT_HOTKEYS } });
});

// Playlist importer
function renderImportProgress(prog) {
  if (!prog) return;
  impStatus.classList.remove("hidden");
  impBarWrap.classList.toggle("hidden", !prog.running);
  btnImpCancel.classList.toggle("hidden", !prog.running);
  btnImpResolve.classList.toggle("hidden", prog.running || importedTracks.length === 0);
  importedQueueUrl = prog.queueUrl || null;
  btnImpOpen.classList.toggle("hidden", prog.running || !importedQueueUrl);

  const pct = prog.total > 0 ? Math.round((prog.done / prog.total) * 100) : 0;
  impBarFill.style.width = `${pct}%`;
  if (prog.running) {
    impStatus.textContent = `Matching ${prog.done}/${prog.total} on YouTube Music (${prog.matched} found)…`;
  } else if (prog.cancelled) {
    impStatus.textContent = `Cancelled (${prog.matched}/${prog.done} matched).`;
  } else if (prog.total > 0) {
    impStatus.textContent = `Matched ${prog.matched}/${prog.total} tracks. Click Play Queue to open directly in YouTube Music.`;
  }
}

btnImpPick.addEventListener("click", async () => {
  const res = await window.popoverApi.pickPlaylistFile().catch(() => null);
  if (!res || res.canceled) return;
  impStatus.classList.remove("hidden");
  if (!res.ok) {
    impStatus.textContent = res.error || "Could not read playlist file.";
    return;
  }
  importedTracks = Array.isArray(res.tracks) ? res.tracks : [];
  importedQueueUrl = null;
  btnImpOpen.classList.add("hidden");
  impBarWrap.classList.add("hidden");
  if (importedTracks.length === 0) {
    impStatus.textContent = "No tracks found in that file.";
    btnImpResolve.classList.add("hidden");
    return;
  }
  const cappedNote = importedTracks.length > 50 ? " (matching first 50)" : "";
  impStatus.textContent = `Loaded ${importedTracks.length} tracks from ${res.fileName}${cappedNote}.`;
  btnImpResolve.classList.remove("hidden");
});

btnImpResolve.addEventListener("click", () => {
  if (importedTracks.length === 0) return;
  window.popoverApi.resolvePlaylist(importedTracks).catch(() => {});
});
btnImpCancel.addEventListener("click", () => window.popoverApi.cancelPlaylistResolve());
btnImpOpen.addEventListener("click", () => {
  if (importedQueueUrl) window.popoverApi.openPlaylistUrl(importedQueueUrl);
});

// ListenBrainz
function showLbMessage(text) {
  if (!text) {
    lbMsg.classList.add("hidden");
    lbMsg.textContent = "";
    return;
  }
  lbMsg.textContent = text;
  lbMsg.classList.remove("hidden");
}
chkLb.addEventListener("change", () => {
  if (!settings) return;
  savePatch({ listenbrainz: { enabled: chkLb.checked } });
});
btnLbHelp.addEventListener("click", () => window.popoverApi.openExternal("listenbrainzToken"));
btnLbConnect.addEventListener("click", async () => {
  showLbMessage("");
  const res = await window.popoverApi.listenbrainzConnect(inpLbToken.value);
  if (res && res.ok) {
    inpLbToken.value = "";
    if (res.settings) {
      settings = res.settings;
      renderSettings();
    }
  } else {
    showLbMessage((res && res.error) || "Failed to connect ListenBrainz");
  }
});
btnLbDisconnect.addEventListener("click", async () => {
  const res = await window.popoverApi.listenbrainzDisconnect();
  if (res && res.settings) {
    settings = res.settings;
    renderSettings();
  }
});

// OBS / Local Companion API
function renderCompanionStatus() {
  if (!companionStatus) {
    obsStatusLbl.textContent = "Local server stopped";
    return;
  }
  if (companionStatus.error) {
    obsStatusLbl.textContent = `Error: ${companionStatus.error}`;
  } else if (companionStatus.running) {
    obsStatusLbl.textContent = `Live on ${companionStatus.overlayUrl}`;
  } else {
    obsStatusLbl.textContent = "Local server stopped";
  }
}
chkObs.addEventListener("change", () => {
  obsBox.classList.toggle("hidden", !chkObs.checked);
  savePatch({ companionApi: { enabled: chkObs.checked } });
});
btnObsPort.addEventListener("click", () => {
  const port = Number(inpObsPort.value);
  if (!Number.isInteger(port) || port < 1024 || port > 65535) return;
  savePatch({ companionApi: { port } });
  btnObsPort.textContent = "Saved";
  setTimeout(() => { btnObsPort.textContent = "Save Port"; }, 1200);
});
btnCopyObsOverlay.addEventListener("click", async () => {
  const url = (companionStatus && companionStatus.overlayUrl) || `http://127.0.0.1:${inpObsPort.value || 28454}/overlay`;
  await window.popoverApi.copyText(url);
  btnCopyObsOverlay.textContent = "Copied!";
  setTimeout(() => { btnCopyObsOverlay.textContent = "Copy OBS Overlay URL"; }, 1300);
});
btnCopyObsApi.addEventListener("click", async () => {
  const url = (companionStatus && companionStatus.apiUrl) || `http://127.0.0.1:${inpObsPort.value || 28454}/api/now-playing`;
  await window.popoverApi.copyText(url);
  btnCopyObsApi.textContent = "Copied!";
  setTimeout(() => { btnCopyObsApi.textContent = "Copy JSON URL"; }, 1300);
});

function fmtSleepRemaining(sec) {
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}:${String(s).padStart(2, "0")}`;
}

function sleepTimerOpts() {
  return {
    fadeOut: Boolean(chkSleepFade && chkSleepFade.checked),
    action: selSleepAction && selSleepAction.value === "quit" ? "quit" : "pause",
  };
}

function renderSleepTimer(st) {
  const active = Boolean(st && st.active);
  btnSleepCancel.classList.toggle("hidden", !active);
  if (!active) {
    sleepStatusLbl.className = "status-badge";
    sleepStatusLbl.textContent = "Off";
  } else if (st.mode === "track_end") {
    sleepStatusLbl.className = "status-badge ok";
    sleepStatusLbl.textContent = "End of track";
  } else if (st.mode === "tracks") {
    const n = st.remainingTracks || 1;
    sleepStatusLbl.className = "status-badge ok";
    sleepStatusLbl.textContent = `${n} track${n === 1 ? "" : "s"}`;
  } else {
    sleepStatusLbl.className = "status-badge ok";
    sleepStatusLbl.textContent = fmtSleepRemaining(st.remainingSec || 0);
  }
}

sleepPresetBtns.forEach((btn) => {
  btn.addEventListener("click", async () => {
    const val = btn.dataset.sleep;
    const req =
      val === "track_end"
        ? { mode: "track_end", ...sleepTimerOpts() }
        : { mode: "countdown", minutes: Number(val), ...sleepTimerOpts() };
    const st = await window.popoverApi.setSleepTimer(req);
    renderSleepTimer(st);
  });
});
async function applySleepMinsInput() {
  const mins = window.popoverApi.parseSmartNumber(inpSleepMins.value);
  if (mins === null || mins <= 0) return;
  const clamped = Math.max(1, Math.min(480, Math.round(mins)));
  inpSleepMins.value = String(clamped);
  const st = await window.popoverApi.setSleepTimer({ mode: "countdown", minutes: clamped, ...sleepTimerOpts() });
  renderSleepTimer(st);
}
async function applySleepTracksInput() {
  const raw = window.popoverApi.parseSmartNumber(inpSleepTracks.value);
  const n = raw !== null ? Math.floor(raw) : 0;
  if (!Number.isFinite(n) || n <= 0) return;
  const clamped = Math.max(1, Math.min(20, n));
  inpSleepTracks.value = String(clamped);
  const st = await window.popoverApi.setSleepTimer({ mode: "tracks", trackCount: clamped, ...sleepTimerOpts() });
  renderSleepTimer(st);
}
btnSleepMins.addEventListener("click", applySleepMinsInput);
inpSleepMins.addEventListener("keydown", (ev) => {
  if (ev.key === "Enter") { ev.preventDefault(); applySleepMinsInput(); }
});
btnSleepTracks.addEventListener("click", applySleepTracksInput);
inpSleepTracks.addEventListener("keydown", (ev) => {
  if (ev.key === "Enter") { ev.preventDefault(); applySleepTracksInput(); }
});
btnSleepCancel.addEventListener("click", async () => {
  const st = await window.popoverApi.setSleepTimer({ mode: "off" });
  renderSleepTimer(st);
});

function renderAbLoop(st) {
  const hasAny = Boolean(st && (st.a !== null || st.b !== null));
  btnAbClear.classList.toggle("hidden", !hasAny);
  if (document.activeElement !== inpAbA) {
    inpAbA.value = st && st.a !== null ? window.popoverApi.formatTimestampMs(st.a) : "";
  }
  if (document.activeElement !== inpAbB) {
    inpAbB.value = st && st.b !== null ? window.popoverApi.formatTimestampMs(st.b) : "";
  }
  if (!hasAny) {
    abStatusLbl.className = "status-badge";
    abStatusLbl.textContent = "Off";
  } else if (st.active) {
    abStatusLbl.className = "status-badge ok";
    abStatusLbl.textContent = `${window.popoverApi.formatTimestampMs(st.a)} – ${window.popoverApi.formatTimestampMs(st.b)}`;
  } else {
    abStatusLbl.className = "status-badge warn";
    abStatusLbl.textContent = `A: ${window.popoverApi.formatTimestampMs(st.a)}`;
  }
}

btnAbA.addEventListener("click", () => window.popoverApi.sendAbLoopCmd({ action: "setA" }));
btnAbB.addEventListener("click", () => window.popoverApi.sendAbLoopCmd({ action: "setB" }));
btnAbClear.addEventListener("click", () => window.popoverApi.sendAbLoopCmd({ action: "clear" }));
function applyCustomAbInputs() {
  const a = window.popoverApi.parseTimestampInput(inpAbA.value);
  const b = window.popoverApi.parseTimestampInput(inpAbB.value);
  if (a === null && b === null) return;
  if (a !== null) inpAbA.value = window.popoverApi.formatTimestampMs(a);
  if (b !== null) inpAbB.value = window.popoverApi.formatTimestampMs(b);
  window.popoverApi.sendAbLoopCmd({ action: "setCustom", a, b });
}
btnAbApply.addEventListener("click", applyCustomAbInputs);
inpAbA.addEventListener("keydown", (ev) => {
  if (ev.key === "Enter") { ev.preventDefault(); applyCustomAbInputs(); }
});
inpAbB.addEventListener("keydown", (ev) => {
  if (ev.key === "Enter") { ev.preventDefault(); applyCustomAbInputs(); }
});

async function submitYtQuery() {
  const q = inpYtQuery.value.trim();
  if (!q) return;
  const res = await window.popoverApi.openYoutubeQuery(q);
  if (res && res.ok) inpYtQuery.value = "";
}
btnYtGo.addEventListener("click", submitYtQuery);
inpYtQuery.addEventListener("keydown", (ev) => {
  if (ev.key === "Enter") {
    ev.preventDefault();
    submitYtQuery();
  }
});

function showLfmMessage(text) {
  if (!text) {
    lfmMsg.classList.add("hidden");
    lfmMsg.textContent = "";
    return;
  }
  lfmMsg.textContent = text;
  lfmMsg.classList.remove("hidden");
}

chkLfm.addEventListener("change", () => {
  if (!settings) return;
  savePatch({ lastfm: { enabled: chkLfm.checked } });
});
btnLfmApiHelp.addEventListener("click", () => window.popoverApi.openExternal("lastfmApi"));
btnLfmConnect.addEventListener("click", async () => {
  showLfmMessage("");
  const res = await window.popoverApi.lastfmBeginAuth({
    apiKey: inpLfmKey.value,
    apiSecret: inpLfmSecret.value,
  });
  if (res && res.ok) {
    btnLfmComplete.classList.remove("hidden");
    showLfmMessage("Approve in your browser, then click 'Complete Auth'.");
  } else {
    showLfmMessage((res && res.error) || "Failed to start Last.fm auth");
  }
});
btnLfmComplete.addEventListener("click", async () => {
  showLfmMessage("");
  const res = await window.popoverApi.lastfmCompleteAuth();
  if (res && res.ok) {
    btnLfmComplete.classList.add("hidden");
    if (res.settings) {
      settings = res.settings;
      renderSettings();
    }
  } else {
    showLfmMessage((res && res.error) || "Authorization not confirmed yet");
  }
});
btnLfmDisconnect.addEventListener("click", async () => {
  const res = await window.popoverApi.lastfmDisconnect();
  if (res && res.settings) {
    settings = res.settings;
    renderSettings();
  }
});

btnResetLogin.addEventListener("click", async () => {
  if (!resetArmed) {
    resetArmed = true;
    btnResetLogin.textContent = "Click again to confirm reset";
    if (resetTimer) clearTimeout(resetTimer);
    resetTimer = setTimeout(() => {
      resetArmed = false;
      btnResetLogin.textContent = "Reset Login Session";
    }, 4000);
    return;
  }
  resetArmed = false;
  btnResetLogin.textContent = "Resetting…";
  await window.popoverApi.resetLogin();
  btnResetLogin.textContent = "Reset Login Session";
});

chkEq.addEventListener("change", () => {
  if (!settings) return;
  savePatch({ eq: { ...settings.eq, enabled: chkEq.checked } });
});
selEqPreset.addEventListener("change", () => {
  if (!settings) return;
  const key = selEqPreset.value;
  if (EQ_PRESETS[key]) {
    savePatch({
      eq: {
        ...settings.eq,
        preset: key,
        preamp: EQ_PRESETS[key].preamp,
        bands: [...EQ_PRESETS[key].bands],
      },
    });
  }
});
btnEqReset.addEventListener("click", () => {
  if (!settings) return;
  savePatch({
    eq: {
      ...settings.eq,
      preset: "flat",
      preamp: 0,
      bands: [...EQ_PRESETS.flat.bands],
    },
  });
});
rngPreamp.addEventListener("input", () => {
  lblPreamp.textContent = fmtDb(rngPreamp.value);
  if (!settings) return;
  settings.eq = { ...settings.eq, preamp: Number(rngPreamp.value) };
  scheduleEqSave(settings.eq, false);
});
rngPreamp.addEventListener("change", () => {
  if (settings) scheduleEqSave(settings.eq, true);
});
btnEmeRecover.addEventListener("click", async () => {
  await window.popoverApi.disableEqAndReload();
});

function showCssTplStatus(msg) {
  if (!cssTplMsg) return;
  if (cssTplMsgTimer) {
    clearTimeout(cssTplMsgTimer);
    cssTplMsgTimer = null;
  }
  if (!msg) {
    cssTplMsg.classList.add("hidden");
    cssTplMsg.textContent = "";
    return;
  }
  cssTplMsg.textContent = msg;
  cssTplMsg.classList.remove("hidden");
  cssTplMsgTimer = setTimeout(() => {
    cssTplMsgTimer = null;
    cssTplMsg.classList.add("hidden");
  }, 2800);
}

function getAllCssTemplates() {
  const saved = Array.isArray(settings && settings.cssTemplates) ? settings.cssTemplates : [];
  const builtIns = Array.isArray(BUILT_IN_CSS_TEMPLATES) ? BUILT_IN_CSS_TEMPLATES : [];
  return { saved, builtIns };
}

function updateCssTemplateButtons() {
  const id = selCssTpl.value;
  const isSaved = Boolean(id && !id.startsWith("builtin:"));
  btnDelCssTpl.classList.toggle("hidden", !isSaved);
}

function renderCssTemplates(preferredId = null) {
  if (!selCssTpl) return;
  const prevId = preferredId !== null ? preferredId : selCssTpl.value;
  const { saved, builtIns } = getAllCssTemplates();
  selCssTpl.textContent = "";

  if (saved.length > 0) {
    const grpSaved = document.createElement("optgroup");
    grpSaved.label = "Saved Templates";
    for (const tpl of saved) {
      const opt = document.createElement("option");
      opt.value = tpl.id;
      opt.textContent = tpl.name;
      grpSaved.appendChild(opt);
    }
    selCssTpl.appendChild(grpSaved);
  }

  if (builtIns.length > 0) {
    const grpBuiltIn = document.createElement("optgroup");
    grpBuiltIn.label = "Built-in Starters (Load to Edit)";
    for (const tpl of builtIns) {
      const opt = document.createElement("option");
      opt.value = tpl.id;
      opt.textContent = tpl.name;
      grpBuiltIn.appendChild(opt);
    }
    selCssTpl.appendChild(grpBuiltIn);
  }

  const hasPrev = Array.from(selCssTpl.options).some((o) => o.value === prevId);
  if (hasPrev) {
    selCssTpl.value = prevId;
  } else if (selCssTpl.options.length > 0) {
    selCssTpl.selectedIndex = 0;
  }
  updateCssTemplateButtons();
}

selCssTpl.addEventListener("change", updateCssTemplateButtons);

btnLoadCssTpl.addEventListener("click", () => {
  const id = selCssTpl.value;
  const { saved, builtIns } = getAllCssTemplates();
  const hit = saved.find((t) => t.id === id) || builtIns.find((t) => t.id === id);
  if (!hit) return;
  txtCss.value = hit.css;
  if (hit.builtIn) {
    inpCssTplName.value = hit.name.replace(/\s*\(Preset\)$/, " Custom").replace(/\s*\(Blank Accent\)$/, "");
    showCssTplStatus(`Loaded starter "${hit.name}" — edit & click Apply CSS or Save.`);
  } else {
    inpCssTplName.value = hit.name;
    savePatch({ customCss: hit.css });
    showCssTplStatus(`Applied template "${hit.name}".`);
  }
});

btnSaveCssTpl.addEventListener("click", async () => {
  const name = inpCssTplName.value.trim();
  const css = txtCss.value;
  if (!name) {
    showCssTplStatus("Enter a template name first.");
    inpCssTplName.focus();
    return;
  }
  if (!css.trim()) {
    showCssTplStatus("Add some CSS before saving a template.");
    txtCss.focus();
    return;
  }
  const current = Array.isArray(settings && settings.cssTemplates) ? [...settings.cssTemplates] : [];
  const idx = current.findIndex((t) => t.name.toLowerCase() === name.toLowerCase());
  let savedId = "";
  if (idx >= 0) {
    savedId = current[idx].id;
    current[idx] = { ...current[idx], name, css, updatedAt: Date.now() };
  } else {
    const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 24) || "custom";
    savedId = `tpl_${slug}_${Date.now().toString(36)}`;
    current.push({ id: savedId, name, css, updatedAt: Date.now() });
  }
  const bounded = current.slice(-30);
  await savePatch({ cssTemplates: bounded, customCss: css });
  renderCssTemplates(savedId);
  showCssTplStatus(`Saved & applied "${name}".`);
});

btnDelCssTpl.addEventListener("click", async () => {
  const id = selCssTpl.value;
  if (!id || id.startsWith("builtin:")) return;
  const current = Array.isArray(settings && settings.cssTemplates) ? settings.cssTemplates : [];
  const hit = current.find((t) => t.id === id);
  const next = current.filter((t) => t.id !== id);
  await savePatch({ cssTemplates: next });
  renderCssTemplates("");
  showCssTplStatus(hit ? `Deleted "${hit.name}".` : "Template deleted.");
});

btnCaptureSongCss.addEventListener("click", async () => {
  btnCaptureSongCss.disabled = true;
  try {
    const res = await window.popoverApi.captureDynamicCss().catch(() => null);
    if (res && res.ok && res.saved) {
      if (res.settings) {
        settings = res.settings;
        renderSettings();
      }
      txtCss.value = res.saved.css;
      inpCssTplName.value = res.saved.name;
      renderCssTemplates(res.saved.id);
      showCssTplStatus(`Saved "${res.saved.name}" — click Apply CSS to lock these colors.`);
    } else {
      showCssTplStatus((res && res.error) || "Could not capture current song colors.");
    }
  } finally {
    btnCaptureSongCss.disabled = false;
  }
});

btnExportCssTpl.addEventListener("click", async () => {
  const res = await window.popoverApi.exportCssTemplates().catch(() => null);
  if (!res || res.canceled) return;
  if (res.ok) showCssTplStatus(`Exported ${res.count} template${res.count === 1 ? "" : "s"}.`);
  else showCssTplStatus(res.error || "Export failed.");
});

btnImportCssTpl.addEventListener("click", async () => {
  const res = await window.popoverApi.importCssTemplates().catch(() => null);
  if (!res || res.canceled) return;
  if (res.ok) {
    if (res.settings) {
      settings = res.settings;
      renderSettings();
    }
    if (res.selectedId) renderCssTemplates(res.selectedId);
    showCssTplStatus(`Imported ${res.imported} template${res.imported === 1 ? "" : "s"}.`);
  } else {
    showCssTplStatus(res.error || "Import failed.");
  }
});

btnApplyCss.addEventListener("click", () => {
  savePatch({ customCss: txtCss.value });
  btnApplyCss.textContent = "Applied";
  setTimeout(() => { btnApplyCss.textContent = "Apply CSS"; }, 1200);
});
btnClearCss.addEventListener("click", () => {
  txtCss.value = "";
  savePatch({ customCss: "" });
});

window.popoverApi.onBridgeStatus((s) => {
  bridgeStatus = s || bridgeStatus;
  renderBridge();
});
window.popoverApi.onSettingsChanged((s) => {
  if (s) {
    settings = s;
    renderSettings();
  }
});
window.popoverApi.onEmeStatus((s) => {
  emeBanner.classList.toggle("hidden", !Boolean(s && s.active));
});
window.popoverApi.onUpdateStatus((u) => renderUpdateState(u, false));
window.popoverApi.onSleepTimer(renderSleepTimer);
window.popoverApi.onAbLoop(renderAbLoop);
window.popoverApi.onAudioDevices((list) => {
  if (Array.isArray(list)) {
    audioDevices = list;
    renderAudioDevices();
  }
});
window.popoverApi.onCompanionApiStatus((st) => {
  companionStatus = st || null;
  renderCompanionStatus();
});
window.popoverApi.onStreamInfo((info) => {
  renderStreamInfo(info);
  if (info && info.videoId && (!currentTrackMeta || currentTrackMeta.videoId !== info.videoId)) {
    window.popoverApi.getStreamInfo().then((res) => {
      if (res && res.track) {
        currentTrackMeta = res.track;
        renderHotCues();
      }
    }).catch(() => {});
  }
});
window.popoverApi.onPlaylistImportProgress(renderImportProgress);
window.popoverApi.onCloudflaredProgress((p) => {
  if (!p) return;
  if (p.error) {
    cfProgressBox.classList.remove("hidden");
    tunnelPendingBox.classList.add("hidden");
    cfProgressLabel.textContent = `Download error: ${p.error}`;
    cfBarFill.style.width = "0%";
    chkListen.checked = false;
    return;
  }
  if (p.downloading) {
    cfProgressBox.classList.remove("hidden");
    tunnelPendingBox.classList.add("hidden");
    if (typeof p.percent === "number") {
      cfProgressLabel.textContent = `Downloading cloudflared.exe (${p.percent}%)…`;
      cfBarFill.style.width = `${p.percent}%`;
    } else {
      cfProgressLabel.textContent = "Downloading cloudflared.exe…";
      cfBarFill.style.width = "35%";
    }
  } else {
    cfProgressBox.classList.add("hidden");
    renderBridge();
  }
});

window.addEventListener("focus", () => {
  window.popoverApi.getStreamInfo().then((streamRes) => {
    if (streamRes && streamRes.track) {
      currentTrackMeta = streamRes.track;
      renderHotCues();
    }
    if (streamRes && streamRes.stream) renderStreamInfo(streamRes.stream);
  }).catch(() => {});
  window.popoverApi.getStats().then((st) => {
    if (st) renderStatsSummary(st);
  }).catch(() => {});
});

Promise.all([
  window.popoverApi.getSettings(),
  window.popoverApi.getBridgeStatus(),
  window.popoverApi.getEmeStatus(),
  window.popoverApi.getUpdateStatus(),
  window.popoverApi.getSleepTimer(),
  window.popoverApi.getAbLoop(),
  window.popoverApi.getCompanionApiStatus(),
  window.popoverApi.getAudioDevices(),
  window.popoverApi.getAdblockStatus(),
  window.popoverApi.getStreamInfo(),
  window.popoverApi.getStats(),
])
  .then(([s, status, eme, update, sleep, abLoop, compSt, devs, abSt, streamRes, statsRes]) => {
    settings = s;
    bridgeStatus = status || bridgeStatus;
    companionStatus = compSt || null;
    if (Array.isArray(devs)) audioDevices = devs;
    if (streamRes && streamRes.track) currentTrackMeta = streamRes.track;
    renderAdblockStatus(abSt);
    renderStreamInfo(streamRes && streamRes.stream ? streamRes.stream : null);
    renderStatsSummary(statsRes);
    emeBanner.classList.toggle("hidden", !Boolean(eme && eme.active));
    renderUpdateState(update, false);
    renderSleepTimer(sleep);
    renderAbLoop(abLoop);
    renderSettings();
  })
  .catch(() => {});
