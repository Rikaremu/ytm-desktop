"use strict";

const { EQ_BANDS, EQ_PRESETS, THEME_PRESETS, SPONSORBLOCK_CATEGORIES } =
  window.popoverApi.constants;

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

tabBtns.forEach((btn) => {
  btn.addEventListener("click", () => {
    tabBtns.forEach((b) => b.classList.remove("active"));
    btn.classList.add("active");
    const target = btn.dataset.tab;
    for (const [k, el] of Object.entries(panels)) {
      el.classList.toggle("hidden", k !== target);
    }
  });
});

document.getElementById("btn-close-pop").addEventListener("click", () => {
  window.popoverApi.closePopover();
});

// Controls
const bridgeDot = document.getElementById("bridge-dot");
const updateBanner = document.getElementById("update-banner");
const updateBannerText = document.getElementById("update-banner-text");
const btnOpenUpdate = document.getElementById("btn-open-update");
const footerStatus = document.getElementById("footer-status");
const footerVer = document.getElementById("footer-ver");
const btnLinkGithub = document.getElementById("btn-link-github");
const btnLinkCoffee = document.getElementById("btn-link-coffee");
const bridgeBadge = document.getElementById("bridge-badge");
const bridgeSub = document.getElementById("bridge-sub");
const chkRpc = document.getElementById("chk-rpc");
const chkListen = document.getElementById("chk-listen");
const cfProgressBox = document.getElementById("cf-progress-box");
const cfProgressLabel = document.getElementById("cf-progress-label");
const cfBarFill = document.getElementById("cf-bar-fill");
const tunnelPendingBox = document.getElementById("tunnel-pending-box");
const tunnelPendingLabel = document.getElementById("tunnel-pending-label");
const tunnelBox = document.getElementById("tunnel-box");
const tunnelUrlInput = document.getElementById("tunnel-url");
const btnCopyTunnel = document.getElementById("btn-copy-tunnel");
const chkPw = document.getElementById("chk-pw");
const pwWrap = document.getElementById("pw-wrap");
const inpPw = document.getElementById("inp-pw");
const btnSavePw = document.getElementById("btn-save-pw");

const chkAdblock = document.getElementById("chk-adblock");
const chkSb = document.getElementById("chk-sb");
const sbCatsWrap = document.getElementById("sb-cats");
const chkNonStop = document.getElementById("chk-nonstop");
const chkRyd = document.getElementById("chk-ryd");
const chkFade = document.getElementById("chk-fade");
const fadeRow = document.getElementById("fade-row");
const rngFade = document.getElementById("rng-fade");
const lblFade = document.getElementById("lbl-fade");
const sleepStatusLbl = document.getElementById("sleep-status-lbl");
const btnSleepCancel = document.getElementById("btn-sleep-cancel");
const sleepPresetBtns = document.querySelectorAll(".sleep-btn[data-sleep]");
const abStatusLbl = document.getElementById("ab-status-lbl");
const btnAbA = document.getElementById("btn-ab-a");
const btnAbB = document.getElementById("btn-ab-b");
const btnAbClear = document.getElementById("btn-ab-clear");
const inpYtQuery = document.getElementById("inp-yt-query");
const btnYtGo = document.getElementById("btn-yt-go");
const chkNotif = document.getElementById("chk-notif");
const chkHotkeys = document.getElementById("chk-hotkeys");
const chkTray = document.getElementById("chk-tray");
const chkStartup = document.getElementById("chk-startup");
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
        ? `v${u.latestVersion} available (auto-download failed)`
        : `Update v${u.latestVersion} available`;
      btnOpenUpdate.textContent = "Download";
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

footerVer.addEventListener("click", async () => {
  if (verResetTimer) clearTimeout(verResetTimer);
  footerVer.textContent = "Checking…";
  const res = await window.popoverApi.checkForUpdates().catch(() => null);
  renderUpdateState(res, true);
});

const themeGrid = document.getElementById("theme-grid");
const txtCss = document.getElementById("txt-css");
const btnApplyCss = document.getElementById("btn-apply-css");
const btnClearCss = document.getElementById("btn-clear-css");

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
  if (bridgeStatus.connected) {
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
  const showTunnel = Boolean(listenOn && rpcOn && bridgeStatus.tunnelUrl);
  tunnelBox.classList.toggle("hidden", !showTunnel);
  if (showTunnel) {
    tunnelUrlInput.value = bridgeStatus.tunnelUrl;
  }

  if (footerStatus) {
    if (!rpcOn) footerStatus.textContent = "RPC Off";
    else if (showTunnel) footerStatus.textContent = "Listen Along Live";
    else if (bridgeStatus.connected) footerStatus.textContent = "RPC Ready";
    else footerStatus.textContent = "Connecting…";
  }

  const cfVisible = !cfProgressBox.classList.contains("hidden");
  const showPending = listenOn && !showTunnel && !cfVisible;
  tunnelPendingBox.classList.toggle("hidden", !showPending);
  if (showPending) {
    if (!rpcOn) {
      tunnelPendingLabel.textContent = "Enable Discord Rich Presence to activate the tunnel";
    } else if (bridgeStatus.error) {
      tunnelPendingLabel.textContent = bridgeStatus.error;
    } else {
      tunnelPendingLabel.textContent = "Starting Cloudflare Quick Tunnel…";
    }
  }
}

function renderSettings() {
  if (!settings) return;
  chkRpc.checked = Boolean(settings.rpcEnabled);
  chkListen.checked = Boolean(settings.listenAlong);
  chkPw.checked = Boolean(settings.roomPasswordEnabled);
  pwWrap.classList.toggle("hidden", !settings.roomPasswordEnabled);
  if (document.activeElement !== inpPw) {
    inpPw.value = settings.roomPassword || "";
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

  chkNotif.checked = Boolean(settings.trackNotifications);
  chkHotkeys.checked = Boolean(settings.globalShortcuts);
  chkTray.checked = Boolean(settings.closeToTray);
  chkStartup.checked = Boolean(settings.startWithWindows);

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
  if (document.activeElement !== txtCss) {
    txtCss.value = settings.customCss || "";
  }

  renderBridge();
}

// Event bindings
chkRpc.addEventListener("change", () => savePatch({ rpcEnabled: chkRpc.checked }));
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
btnCopyTunnel.addEventListener("click", async () => {
  if (!tunnelUrlInput.value) return;
  await window.popoverApi.copyText(tunnelUrlInput.value);
  btnCopyTunnel.textContent = "Copied!";
  setTimeout(() => { btnCopyTunnel.textContent = "Copy"; }, 1400);
});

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
chkNotif.addEventListener("change", () => savePatch({ trackNotifications: chkNotif.checked }));
chkHotkeys.addEventListener("change", () => savePatch({ globalShortcuts: chkHotkeys.checked }));
chkTray.addEventListener("change", () => savePatch({ closeToTray: chkTray.checked }));
chkStartup.addEventListener("change", () => savePatch({ startWithWindows: chkStartup.checked }));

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
])
  .then(([s, status, eme, update, sleep, abLoop]) => {
    settings = s;
    bridgeStatus = status || bridgeStatus;
    emeBanner.classList.toggle("hidden", !Boolean(eme && eme.active));
    renderUpdateState(update, false);
    renderSleepTimer(sleep);
    renderAbLoop(abLoop);
    renderSettings();
  })
  .catch(() => {});
