"use strict";

const {
  EQ_BANDS,
  EQ_PRESETS,
  THEME_PRESETS,
  BUILT_IN_CSS_TEMPLATES,
  SPONSORBLOCK_CATEGORIES,
  DEFAULT_HOTKEYS,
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
  playback: document.getElementById("tab-playback"),
  eq: document.getElementById("tab-eq"),
  appearance: document.getElementById("tab-appearance"),
};
const inpSettingsFilter = document.getElementById("inp-settings-filter");
let activeTabKey = "rpc";

function applySettingsFilter() {
  const q = inpSettingsFilter ? inpSettingsFilter.value.trim().toLowerCase() : "";
  const terms = q ? q.split(/\s+/).filter(Boolean) : [];
  for (const [key, panel] of Object.entries(panels)) {
    const children = Array.from(panel.children);
    if (terms.length === 0) {
      panel.classList.toggle("hidden", key !== activeTabKey);
      for (const child of children) child.classList.remove("filter-hidden");
      continue;
    }
    let anyMatch = false;
    for (const child of children) {
      if (child.classList.contains("divider") || child.classList.contains("sec-title")) {
        child.classList.add("filter-hidden");
        continue;
      }
      const txt = (child.textContent || "").toLowerCase();
      const matched = terms.every((t) => txt.includes(t));
      child.classList.toggle("filter-hidden", !matched);
      if (matched) anyMatch = true;
    }
    panel.classList.toggle("hidden", !anyMatch);
  }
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
const chkListen = document.getElementById("chk-listen");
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
const chkSb = document.getElementById("chk-sb");
const sbCatsWrap = document.getElementById("sb-cats");
const chkNonStop = document.getElementById("chk-nonstop");
const chkRyd = document.getElementById("chk-ryd");
const chkFade = document.getElementById("chk-fade");
const fadeRow = document.getElementById("fade-row");
const rngFade = document.getElementById("rng-fade");
const lblFade = document.getElementById("lbl-fade");
const chkExpVol = document.getElementById("chk-exp-vol");
const selVolStep = document.getElementById("sel-vol-step");
const rngSpeed = document.getElementById("rng-speed");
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
const abStatusLbl = document.getElementById("ab-status-lbl");
const btnAbA = document.getElementById("btn-ab-a");
const btnAbB = document.getElementById("btn-ab-b");
const btnAbClear = document.getElementById("btn-ab-clear");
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
const btnHkReset = document.getElementById("btn-hk-reset");
const chkTray = document.getElementById("chk-tray");
const chkStartup = document.getElementById("chk-startup");
const chkStartMin = document.getElementById("chk-start-min");
const btnResetLogin = document.getElementById("btn-reset-login");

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
  tunnelBox.classList.toggle("hidden", !showTunnel);
  if (showTunnel) {
    tunnelUrlInput.value = bridgeStatus.tunnelUrl;
    if (tunnelLabel) {
      tunnelLabel.textContent =
        listeners > 0
          ? `Live Listen Along Link · ${listeners} listening`
          : "Live Listen Along Link";
    }
  }

  if (footerStatus) {
    if (!rpcOn) footerStatus.textContent = "RPC Off";
    else if (discordMissing) footerStatus.textContent = "Waiting for Discord";
    else if (showTunnel) footerStatus.textContent = listeners > 0 ? `Listen Along · ${listeners}` : "Listen Along Live";
    else if (bridgeStatus.connected) footerStatus.textContent = "RPC Ready";
    else footerStatus.textContent = "Connecting…";
  }

  const cfVisible = !cfProgressBox.classList.contains("hidden");
  const bridgeTunnelActive =
    bridgeStatus.tunnelStatus === "starting" || bridgeStatus.tunnelStatus === "error";
  const showPending = (listenOn || bridgeTunnelActive) && !showTunnel && !cfVisible;
  tunnelPendingBox.classList.toggle("hidden", !showPending);
  if (showPending) {
    const hasErr = Boolean(rpcOn && (bridgeStatus.tunnelStatus === "error" || bridgeStatus.tunnelError || bridgeStatus.error));
    if (btnRetryTunnel) btnRetryTunnel.classList.toggle("hidden", !hasErr);
    if (!rpcOn) {
      tunnelPendingLabel.textContent = "Enable Discord Rich Presence to activate the tunnel";
    } else if (bridgeStatus.tunnelError || bridgeStatus.error) {
      tunnelPendingLabel.textContent = bridgeStatus.tunnelError || bridgeStatus.error;
    } else {
      tunnelPendingLabel.textContent = "Starting Cloudflare Quick Tunnel…";
    }
  } else if (btnRetryTunnel) {
    btnRetryTunnel.classList.add("hidden");
  }
}

function renderSettings() {
  if (!settings) return;
  chkRpc.checked = Boolean(settings.rpcEnabled);
  chkRpcTimer.checked = settings.showSessionTimer !== false;
  chkRpcPaused.checked = Boolean(settings.showPaused);
  chkRpcLyrics.checked = Boolean(settings.showLyricsButton);
  chkListen.checked = Boolean(settings.listenAlong);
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
  rngSpeed.value = String(rate);
  lblSpeed.textContent = `${rate.toFixed(2)}×`;
  chkPitch.checked = settings.preservesPitch !== false;
  chkSkipDisliked.checked = Boolean(settings.skipDisliked);
  chkNoAutoplay.checked = Boolean(settings.disableAutoplayOnLaunch);
  chkAddTop.checked = Boolean(settings.addToTopOfPlaylist);
  renderAudioDevices();

  chkMiniLyrics.checked = settings.miniPlayerLyrics !== false;
  chkNotif.checked = Boolean(settings.trackNotifications);
  chkHotkeys.checked = Boolean(settings.globalShortcuts);
  hotkeysBox.classList.toggle("hidden", !settings.globalShortcuts);
  const hk = settings.globalShortcutKeys || DEFAULT_HOTKEYS;
  if (!inpHkPlay.classList.contains("recording")) inpHkPlay.value = formatAccelDisplay(hk.playPause);
  if (!inpHkPrev.classList.contains("recording")) inpHkPrev.value = formatAccelDisplay(hk.prev);
  if (!inpHkNext.classList.contains("recording")) inpHkNext.value = formatAccelDisplay(hk.next);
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
chkListen.addEventListener("change", () => savePatch({ listenAlong: chkListen.checked }));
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
  lblSpeed.textContent = `${Number(rngSpeed.value).toFixed(2)}×`;
});
rngSpeed.addEventListener("change", () => savePatch({ playbackRate: Number(rngSpeed.value) }));
btnSpeedReset.addEventListener("click", () => savePatch({ playbackRate: 1 }));
chkPitch.addEventListener("change", () => savePatch({ preservesPitch: chkPitch.checked }));
chkSkipDisliked.addEventListener("change", () => savePatch({ skipDisliked: chkSkipDisliked.checked }));
chkNoAutoplay.addEventListener("change", () => savePatch({ disableAutoplayOnLaunch: chkNoAutoplay.checked }));
chkAddTop.addEventListener("change", () => savePatch({ addToTopOfPlaylist: chkAddTop.checked }));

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

function bindHotkeyRecorder(inputEl, fieldKey) {
  inputEl.addEventListener("focus", () => {
    inputEl.classList.add("recording");
    inputEl.value = "Press combo…";
  });
  inputEl.addEventListener("blur", () => {
    inputEl.classList.remove("recording");
    const hk = (settings && settings.globalShortcutKeys) || DEFAULT_HOTKEYS;
    inputEl.value = formatAccelDisplay(hk[fieldKey]);
  });
  inputEl.addEventListener("keydown", (ev) => {
    ev.preventDefault();
    ev.stopPropagation();
    if (ev.key === "Escape") {
      inputEl.blur();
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
bindHotkeyRecorder(inpHkPlay, "playPause");
bindHotkeyRecorder(inpHkPrev, "prev");
bindHotkeyRecorder(inpHkNext, "next");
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

function renderSleepTimer(st) {
  const active = Boolean(st && st.active);
  btnSleepCancel.classList.toggle("hidden", !active);
  if (!active) {
    sleepStatusLbl.className = "status-badge";
    sleepStatusLbl.textContent = "Off";
  } else if (st.mode === "track_end") {
    sleepStatusLbl.className = "status-badge ok";
    sleepStatusLbl.textContent = "End of track";
  } else {
    sleepStatusLbl.className = "status-badge ok";
    sleepStatusLbl.textContent = fmtSleepRemaining(st.remainingSec || 0);
  }
}

sleepPresetBtns.forEach((btn) => {
  btn.addEventListener("click", async () => {
    const val = btn.dataset.sleep;
    const req = val === "track_end" ? { mode: "track_end" } : { mode: "countdown", minutes: Number(val) };
    const st = await window.popoverApi.setSleepTimer(req);
    renderSleepTimer(st);
  });
});
btnSleepCancel.addEventListener("click", async () => {
  const st = await window.popoverApi.setSleepTimer({ mode: "off" });
  renderSleepTimer(st);
});

function renderAbLoop(st) {
  const hasAny = Boolean(st && (st.a !== null || st.b !== null));
  btnAbClear.classList.toggle("hidden", !hasAny);
  if (!hasAny) {
    abStatusLbl.className = "status-badge";
    abStatusLbl.textContent = "Off";
  } else if (st.active) {
    abStatusLbl.className = "status-badge ok";
    abStatusLbl.textContent = `${fmtSleepRemaining(st.a)} – ${fmtSleepRemaining(st.b)}`;
  } else {
    abStatusLbl.className = "status-badge warn";
    abStatusLbl.textContent = `A: ${fmtSleepRemaining(st.a)}`;
  }
}

btnAbA.addEventListener("click", () => window.popoverApi.sendAbLoopCmd({ action: "setA" }));
btnAbB.addEventListener("click", () => window.popoverApi.sendAbLoopCmd({ action: "setB" }));
btnAbClear.addEventListener("click", () => window.popoverApi.sendAbLoopCmd({ action: "clear" }));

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

Promise.all([
  window.popoverApi.getSettings(),
  window.popoverApi.getBridgeStatus(),
  window.popoverApi.getEmeStatus(),
  window.popoverApi.getUpdateStatus(),
  window.popoverApi.getSleepTimer(),
  window.popoverApi.getAbLoop(),
  window.popoverApi.getCompanionApiStatus(),
  window.popoverApi.getAudioDevices(),
])
  .then(([s, status, eme, update, sleep, abLoop, compSt, devs]) => {
    settings = s;
    bridgeStatus = status || bridgeStatus;
    companionStatus = compSt || null;
    if (Array.isArray(devs)) audioDevices = devs;
    emeBanner.classList.toggle("hidden", !Boolean(eme && eme.active));
    renderUpdateState(update, false);
    renderSleepTimer(sleep);
    renderAbLoop(abLoop);
    renderSettings();
  })
  .catch(() => {});
