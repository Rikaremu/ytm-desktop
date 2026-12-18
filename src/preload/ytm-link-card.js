"use strict";

const { parseExplicitYoutubeUrl } = require("../shared/youtube-url-core");

const SAFE_THUMB_HOSTS = ["ytimg.com", "googleusercontent.com", "ggpht.com"];

function isSafeThumbUrl(raw) {
  if (!raw || typeof raw !== "string" || raw.length > 512) return false;
  try {
    const u = new URL(raw);
    if (u.protocol !== "https:") return false;
    const h = u.hostname.toLowerCase();
    return SAFE_THUMB_HOSTS.some((d) => h === d || h.endsWith("." + d));
  } catch (_) {
    return false;
  }
}

function isSearchBoxInput(el) {
  if (!el || el.tagName !== "INPUT") return false;
  if (typeof el.closest !== "function") return false;
  return Boolean(el.closest("ytmusic-search-box"));
}

function createYtmLinkCard({ resolveLink, openInBrowser, navigateYtm }) {
  let host = null;
  let shadow = null;
  let mode = "hidden"; // hidden | loading | preview | opening | pinned
  let debounceTimer = null;
  let autoHideTimer = null;
  let activeToken = 0;
  let lastRawInput = "";
  let lastResolved = null;
  let lastResolvePromise = null;

  function clearAutoHide() {
    if (autoHideTimer) {
      clearTimeout(autoHideTimer);
      autoHideTimer = null;
    }
  }

  function ensureHost() {
    if (!document.body) return null;
    if (!host || !document.contains(host)) {
      host = document.createElement("div");
      host.id = "ytm-desktop-link-card-host";
      host.style.cssText =
        "position:fixed;top:60px;left:50%;transform:translateX(-50%);z-index:2147483647;pointer-events:none;";
      shadow = host.attachShadow({ mode: "closed" });
      document.body.appendChild(host);
    }
    positionHost();
    return shadow;
  }

  function positionHost() {
    if (!host) return;
    const box = document.querySelector("ytmusic-search-box");
    const vw = window.innerWidth || 1200;
    if (box) {
      const r = box.getBoundingClientRect();
      if (r && r.width > 120 && r.bottom > 0) {
        const cardW = Math.min(540, Math.max(440, Math.round(r.width)));
        const maxLeft = Math.max(12, vw - cardW - 12);
        const left = Math.max(12, Math.min(Math.round(r.left), maxLeft));
        const top = Math.max(56, Math.round(r.bottom + 8));
        host.style.left = `${left}px`;
        host.style.top = `${top}px`;
        host.style.width = `${cardW}px`;
        host.style.transform = "none";
        return;
      }
    }
    const fallbackW = Math.min(520, Math.max(320, vw - 32));
    host.style.left = "50%";
    host.style.top = "62px";
    host.style.width = `${fallbackW}px`;
    host.style.transform = "translateX(-50%)";
  }

  function hide() {
    clearAutoHide();
    mode = "hidden";
    if (shadow) shadow.replaceChildren();
  }

  function clearSearchInput(inputEl) {
    const inp = inputEl || document.querySelector("ytmusic-search-box input#input");
    if (!inp) return;
    try {
      inp.value = "";
      inp.dispatchEvent(new Event("input", { bubbles: true }));
      inp.blur();
    } catch (_) {}
  }

  function openSearchInYtm(query) {
    const q = String(query || "").trim();
    if (!q) return;
    hide();
    clearSearchInput();
    const url = `https://music.youtube.com/search?q=${encodeURIComponent(q)}`;
    if (typeof navigateYtm === "function") navigateYtm(url);
    else window.location.assign(url);
  }

  function openUrlInYtm(url, info) {
    if (!url) return;
    clearSearchInput();
    renderCard({
      modeName: "opening",
      title: (info && info.title) || "YouTube link",
      author: (info && info.author) || "",
      thumbnailUrl: (info && info.thumbnailUrl) || "",
      badge: "Opening in YouTube Music…",
      badgeTone: "ok",
      autoHideMs: 2600,
    });
    if (typeof navigateYtm === "function") navigateYtm(url);
    else window.location.assign(url);
  }

  function renderCard({
    modeName,
    title = "",
    author = "",
    thumbnailUrl = "",
    badge = "",
    badgeTone = "neutral",
    hint = "",
    primaryBtn = null,
    secondaryBtn = null,
    onCardClick = null,
    autoHideMs = 0,
  }) {
    const root = ensureHost();
    if (!root) return;
    clearAutoHide();
    mode = modeName;
    root.replaceChildren();

    const style = document.createElement("style");
    style.textContent = `
      .card {
        pointer-events: auto;
        display: flex;
        align-items: center;
        gap: 12px;
        width: 100%;
        box-sizing: border-box;
        padding: 10px 12px;
        border-radius: 12px;
        background: rgba(20, 20, 22, 0.97);
        border: 1px solid rgba(255, 255, 255, 0.14);
        box-shadow: 0 12px 32px rgba(0, 0, 0, 0.65);
        color: #f1f1f1;
        font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
        backdrop-filter: blur(12px);
      }
      .card.clickable { cursor: pointer; }
      .card.clickable:hover { border-color: rgba(255, 255, 255, 0.28); background: rgba(28, 28, 31, 0.98); }
      .thumb {
        width: 68px;
        height: 40px;
        border-radius: 7px;
        object-fit: cover;
        background: #111;
        flex-shrink: 0;
        border: 1px solid rgba(255, 255, 255, 0.08);
      }
      .thumb-ph {
        width: 40px;
        height: 40px;
        border-radius: 8px;
        background: #232327;
        color: #ff5252;
        display: flex;
        align-items: center;
        justify-content: center;
        font-size: 18px;
        flex-shrink: 0;
      }
      .body { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 3px; }
      .top-row { display: flex; align-items: center; gap: 6px; min-width: 0; }
      .badge {
        display: inline-flex;
        align-items: center;
        gap: 5px;
        font-size: 10.5px;
        font-weight: 700;
        padding: 2px 7px;
        border-radius: 999px;
        white-space: nowrap;
        letter-spacing: 0.15px;
      }
      .badge.ok { background: rgba(29, 185, 84, 0.16); color: #53e287; border: 1px solid rgba(29, 185, 84, 0.32); }
      .badge.warn { background: rgba(245, 166, 35, 0.16); color: #ffc266; border: 1px solid rgba(245, 166, 35, 0.34); }
      .badge.neutral { background: rgba(255, 255, 255, 0.08); color: #cfcfcf; border: 1px solid rgba(255, 255, 255, 0.12); }
      .hint { font-size: 10.5px; color: #8c8c94; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
      .title {
        font-size: 13px;
        font-weight: 600;
        color: #fff;
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
      }
      .author {
        font-size: 11.5px;
        color: #a6a6ae;
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
      }
      .actions { display: flex; align-items: center; gap: 6px; margin-top: 4px; flex-wrap: wrap; }
      .btn {
        border: none;
        border-radius: 7px;
        padding: 5px 10px;
        font-size: 11.5px;
        font-weight: 600;
        cursor: pointer;
        transition: background 0.12s, color 0.12s;
      }
      .btn-primary { background: #ff2a2a; color: #fff; }
      .btn-primary:hover { background: #ff4545; }
      .btn-secondary { background: rgba(255, 255, 255, 0.1); color: #ececec; border: 1px solid rgba(255, 255, 255, 0.14); }
      .btn-secondary:hover { background: rgba(255, 255, 255, 0.18); color: #fff; }
      .close-btn {
        align-self: flex-start;
        width: 24px;
        height: 24px;
        border: none;
        border-radius: 6px;
        background: transparent;
        color: #8c8c94;
        font-size: 15px;
        line-height: 1;
        cursor: pointer;
        flex-shrink: 0;
      }
      .close-btn:hover { background: rgba(255, 255, 255, 0.1); color: #fff; }
    `;
    root.appendChild(style);

    const card = document.createElement("div");
    card.className = onCardClick ? "card clickable" : "card";
    if (onCardClick) {
      card.addEventListener("click", (ev) => {
        if (ev.target && ev.target.closest && ev.target.closest("button")) return;
        onCardClick();
      });
    }

    if (isSafeThumbUrl(thumbnailUrl)) {
      const img = document.createElement("img");
      img.className = "thumb";
      img.src = thumbnailUrl;
      img.alt = "";
      card.appendChild(img);
    } else {
      const ph = document.createElement("div");
      ph.className = "thumb-ph";
      ph.textContent = "♪";
      card.appendChild(ph);
    }

    const body = document.createElement("div");
    body.className = "body";

    if (badge || hint) {
      const topRow = document.createElement("div");
      topRow.className = "top-row";
      if (badge) {
        const b = document.createElement("span");
        b.className = `badge ${badgeTone}`;
        b.textContent = badge;
        topRow.appendChild(b);
      }
      if (hint) {
        const h = document.createElement("span");
        h.className = "hint";
        h.textContent = hint;
        topRow.appendChild(h);
      }
      body.appendChild(topRow);
    }

    if (title) {
      const t = document.createElement("div");
      t.className = "title";
      t.textContent = title;
      body.appendChild(t);
    }
    if (author) {
      const a = document.createElement("div");
      a.className = "author";
      a.textContent = author;
      body.appendChild(a);
    }

    if (primaryBtn || secondaryBtn) {
      const actions = document.createElement("div");
      actions.className = "actions";
      if (primaryBtn) {
        const b1 = document.createElement("button");
        b1.type = "button";
        b1.className = "btn btn-primary";
        b1.textContent = primaryBtn.label;
        b1.addEventListener("click", (ev) => {
          ev.stopPropagation();
          primaryBtn.onClick();
        });
        actions.appendChild(b1);
      }
      if (secondaryBtn) {
        const b2 = document.createElement("button");
        b2.type = "button";
        b2.className = "btn btn-secondary";
        b2.textContent = secondaryBtn.label;
        b2.addEventListener("click", (ev) => {
          ev.stopPropagation();
          secondaryBtn.onClick();
        });
        actions.appendChild(b2);
      }
      body.appendChild(actions);
    }

    card.appendChild(body);

    const closeBtn = document.createElement("button");
    closeBtn.type = "button";
    closeBtn.className = "close-btn";
    closeBtn.title = "Dismiss";
    closeBtn.setAttribute("aria-label", "Dismiss");
    closeBtn.textContent = "×";
    closeBtn.addEventListener("click", (ev) => {
      ev.stopPropagation();
      hide();
    });
    card.appendChild(closeBtn);

    root.appendChild(card);

    if (autoHideMs > 0) {
      autoHideTimer = setTimeout(() => {
        autoHideTimer = null;
        hide();
      }, autoHideMs);
    }
  }

  function renderResolved(info, modeName) {
    if (!info) {
      hide();
      return;
    }
    if (info.kind === "playlist") {
      renderCard({
        modeName,
        title: info.title || "YouTube Playlist",
        badge: "YouTube Playlist",
        badgeTone: "ok",
        hint: modeName === "preview" ? "Click or press Enter" : "",
        primaryBtn: {
          label: "▶ Open Playlist in YTM",
          onClick: () => openUrlInYtm(info.ytmUrl, info),
        },
        onCardClick: () => openUrlInYtm(info.ytmUrl, info),
      });
      return;
    }

    const playable = info.canPlayInYtm !== undefined ? Boolean(info.canPlayInYtm) : Boolean(info.availableOnYtm);
    if (playable) {
      const badge = info.playableViaWebFallback
        ? (info.reason || "YouTube Video")
        : "Playable in YTM";
      renderCard({
        modeName,
        title: info.title || `YouTube video (${info.videoId})`,
        author: info.author || "",
        thumbnailUrl: info.thumbnailUrl || "",
        badge,
        badgeTone: "ok",
        hint: modeName === "preview" ? "Click or press Enter to play" : "",
        primaryBtn: {
          label: "▶ Play in YTM",
          onClick: () => openUrlInYtm(info.ytmUrl, info),
        },
        secondaryBtn:
          info.playableViaWebFallback && info.videoId
            ? {
                label: "Open in Browser ↗",
                onClick: () => {
                  hide();
                  clearSearchInput();
                  if (typeof openInBrowser === "function") {
                    openInBrowser(info.videoId, info.startSec || null);
                  }
                },
              }
            : null,
        onCardClick: () => openUrlInYtm(info.ytmUrl, info),
      });
      return;
    }

    // Video exists on YouTube but is NOT available on YouTube Music (e.g. non-music upload)
    if (info.found) {
      const searchLabel = info.title ? "Search on YTM" : null;
      renderCard({
        modeName,
        title: info.title || `YouTube video (${info.videoId})`,
        author: info.author || "",
        thumbnailUrl: info.thumbnailUrl || "",
        badge: info.reason || "Not on YouTube Music",
        badgeTone: "warn",
        primaryBtn: searchLabel
          ? {
              label: searchLabel,
              onClick: () => openSearchInYtm(info.title),
            }
          : null,
        secondaryBtn: info.videoId
          ? {
              label: "Open in Browser ↗",
              onClick: () => {
                hide();
                clearSearchInput();
                if (typeof openInBrowser === "function") {
                  openInBrowser(info.videoId, info.startSec || null);
                }
              },
            }
          : null,
      });
      return;
    }

    // Deleted / private / invalid video ID
    renderCard({
      modeName,
      title: `Video (${info.videoId || "unknown"})`,
      author: info.reason || "This video is unavailable or private.",
      badge: "Video unavailable",
      badgeTone: "warn",
      secondaryBtn: info.videoId
        ? {
            label: "Open in Browser ↗",
            onClick: () => {
              hide();
              clearSearchInput();
              if (typeof openInBrowser === "function") {
                openInBrowser(info.videoId, info.startSec || null);
              }
            },
          }
        : null,
    });
  }

  function startResolve(raw) {
    const trimmed = String(raw || "").trim();
    if (trimmed === lastRawInput && lastResolvePromise) {
      return lastResolvePromise;
    }
    lastRawInput = trimmed;
    lastResolved = null;
    const token = ++activeToken;
    const promise = Promise.resolve()
      .then(() => (typeof resolveLink === "function" ? resolveLink(trimmed) : null))
      .then((res) => {
        if (token === activeToken) lastResolved = res;
        return res;
      })
      .catch(() => null);
    lastResolvePromise = promise;
    return promise;
  }

  function onSearchInputValue(raw) {
    if (debounceTimer) {
      clearTimeout(debounceTimer);
      debounceTimer = null;
    }
    const parsed = parseExplicitYoutubeUrl(raw);
    if (!parsed) {
      lastRawInput = "";
      lastResolved = null;
      lastResolvePromise = null;
      if (mode === "preview" || mode === "loading") hide();
      return;
    }

    const trimmed = String(raw || "").trim();
    if (trimmed === lastRawInput && lastResolved) {
      renderResolved(lastResolved, "preview");
      return;
    }

    renderCard({
      modeName: "loading",
      title: "Checking YouTube link…",
      badge: "YouTube Link",
      badgeTone: "neutral",
      hint: "Press Enter to open automatically",
    });

    debounceTimer = setTimeout(async () => {
      debounceTimer = null;
      const myToken = activeToken + 1;
      const res = await startResolve(trimmed);
      if (myToken !== activeToken) return;
      if (mode === "loading" || mode === "preview") {
        renderResolved(res, "preview");
      }
    }, 150);
  }

  async function handleEnterSubmit(inputEl, raw) {
    if (debounceTimer) {
      clearTimeout(debounceTimer);
      debounceTimer = null;
    }
    const trimmed = String(raw || "").trim();
    clearSearchInput(inputEl);

    let info = trimmed === lastRawInput && lastResolved ? lastResolved : null;
    if (!info) {
      renderCard({
        modeName: "loading",
        title: "Opening YouTube link…",
        badge: "YouTube Link",
        badgeTone: "neutral",
      });
      info = await startResolve(trimmed);
    }

    if (!info) {
      hide();
      return;
    }
    const canPlay =
      info.kind === "playlist" ||
      (info.canPlayInYtm !== undefined ? Boolean(info.canPlayInYtm) : Boolean(info.availableOnYtm));
    if (canPlay) {
      openUrlInYtm(info.ytmUrl, info);
    } else {
      renderResolved(info, "pinned");
    }
  }

  function showBanner(payload) {
    if (!payload || typeof payload !== "object") return;
    if (payload.status === "opening") {
      renderCard({
        modeName: "opening",
        title: payload.title || "YouTube link",
        author: payload.author || "",
        thumbnailUrl: payload.thumbnailUrl || "",
        badge: "Opening in YouTube Music…",
        badgeTone: "ok",
        autoHideMs: 2600,
      });
    } else {
      renderResolved(payload, "pinned");
    }
  }

  function attach() {
    document.addEventListener(
      "input",
      (ev) => {
        if (isSearchBoxInput(ev.target)) {
          onSearchInputValue(ev.target.value);
        }
      },
      true
    );

    document.addEventListener(
      "paste",
      (ev) => {
        if (!isSearchBoxInput(ev.target)) return;
        const target = ev.target;
        setTimeout(() => onSearchInputValue(target.value), 0);
      },
      true
    );

    document.addEventListener(
      "keydown",
      (ev) => {
        if (ev.key === "Escape" && mode !== "hidden") {
          hide();
          return;
        }
        if (ev.key !== "Enter" || !isSearchBoxInput(ev.target)) return;
        const val = ev.target.value || "";
        if (!parseExplicitYoutubeUrl(val)) return;
        ev.preventDefault();
        ev.stopPropagation();
        ev.stopImmediatePropagation();
        handleEnterSubmit(ev.target, val);
      },
      true
    );

    window.addEventListener("resize", positionHost, { passive: true });
  }

  return {
    attach,
    showBanner,
    hide,
  };
}

module.exports = { createYtmLinkCard };
