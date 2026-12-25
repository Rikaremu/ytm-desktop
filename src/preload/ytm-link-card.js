"use strict";

const { parseExplicitYoutubeUrl } = require("../shared/youtube-url-core");
const { parseExternalMusicUrl } = require("../shared/external-link-core");

const SAFE_THUMB_HOSTS = [
  "ytimg.com",
  "googleusercontent.com",
  "ggpht.com",
  "scdn.co",
  "sndcdn.com",
  "mzstatic.com",
  "bcbits.com",
];

function parseSupportedLinkUrl(raw) {
  return parseExplicitYoutubeUrl(raw) || parseExternalMusicUrl(raw);
}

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

function createYtmLinkCard({ resolveLink, searchYoutube, openInBrowser, navigateYtm }) {
  let host = null;
  let shadow = null;
  let mode = "hidden"; // hidden | loading | preview | opening | pinned
  let debounceTimer = null;
  let autoHideTimer = null;
  let activeToken = 0;
  let lastRawInput = "";
  let lastResolved = null;
  let lastResolvePromise = null;

  // YouTube search results inside YTM search dropdown (#suggestion-list)
  const DROPDOWN_HOST_ID = "ytm-desktop-yt-dropdown";
  const SHELF_HOST_ID = "ytm-desktop-yt-search-shelf";
  const closedShadows = new WeakMap();
  function getOrAttachClosedShadow(el) {
    let r = closedShadows.get(el);
    if (!r) {
      r = el.attachShadow({ mode: "closed" });
      closedShadows.set(el, r);
    }
    return r;
  }
  let dropdownTimer = null;
  let dropdownToken = 0;
  let lastDropdownQuery = "";
  let lastDropdownResults = [];

  // YouTube search results shelf on /search?q=...
  let pageSearchToken = 0;
  let lastPageQuery = "";
  let lastPageResults = [];
  let shelfCollapsed = false;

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
    if (info.kind === "external_match") {
      const label = info.providerLabel || "External Link";
      if (info.found && info.ytmUrl) {
        renderCard({
          modeName,
          title: info.title || info.sourceTitle || label,
          author: info.author || info.sourceArtist || "",
          thumbnailUrl: info.thumbnailUrl || "",
          badge: `Matched from ${label}`,
          badgeTone: "ok",
          hint: modeName === "preview" ? "Click or press Enter to play" : "",
          primaryBtn: {
            label: "▶ Play Match in YTM",
            onClick: () => openUrlInYtm(info.ytmUrl, info),
          },
          secondaryBtn: info.searchQuery
            ? {
                label: "Search on YTM",
                onClick: () => openSearchInYtm(info.searchQuery),
              }
            : null,
          onCardClick: () => openUrlInYtm(info.ytmUrl, info),
        });
      } else {
        renderCard({
          modeName,
          title: info.sourceTitle || label,
          author: info.sourceArtist || info.reason || "",
          thumbnailUrl: info.thumbnailUrl || "",
          badge: `${label} link`,
          badgeTone: "warn",
          primaryBtn: info.searchQuery
            ? {
                label: "Search on YTM",
                onClick: () => openSearchInYtm(info.searchQuery),
              }
            : null,
        });
      }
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

  function isElementVisible(el) {
    if (!el || !el.isConnected) return false;
    if (el.hidden || el.getAttribute("aria-hidden") === "true") return false;
    try {
      const st = window.getComputedStyle(el);
      if (st.display === "none" || st.visibility === "hidden" || st.opacity === "0") return false;
    } catch (_) {}
    return el.offsetWidth > 0 || el.offsetHeight > 0;
  }

  function clearDropdown() {
    if (dropdownTimer) {
      clearTimeout(dropdownTimer);
      dropdownTimer = null;
    }
    const existing = document.getElementById(DROPDOWN_HOST_ID);
    if (existing) existing.remove();
  }

  function cancelDropdownSearch() {
    dropdownToken++;
    clearDropdown();
  }

  function isSearchBoxOpen() {
    const box = document.querySelector("ytmusic-search-box");
    if (!box) return false;
    if (box.hasAttribute("opened")) return true;
    const inp = box.querySelector("input#input");
    return Boolean(inp && document.activeElement === inp);
  }

  function renderDropdownItems(items, { loading = false } = {}) {
    if (!loading && (!Array.isArray(items) || items.length === 0)) {
      clearDropdown();
      return;
    }
    const box = document.querySelector("ytmusic-search-box");
    if (!box || !isSearchBoxOpen()) {
      clearDropdown();
      return;
    }

    const suggestionList = box.querySelector("#suggestion-list");
    const useInline = Boolean(suggestionList && isElementVisible(suggestionList));

    let ddHost = document.getElementById(DROPDOWN_HOST_ID);
    if (!ddHost) {
      ddHost = document.createElement("div");
      ddHost.id = DROPDOWN_HOST_ID;
      getOrAttachClosedShadow(ddHost);
    }

    if (useInline) {
      ddHost.style.cssText = "display:block;width:100%;box-sizing:border-box;";
      if (ddHost.parentElement !== suggestionList) {
        suggestionList.appendChild(ddHost);
      } else if (suggestionList.lastElementChild !== ddHost) {
        suggestionList.appendChild(ddHost);
      }
    } else {
      if (!document.body) return;
      const r = box.getBoundingClientRect();
      const vw = window.innerWidth || 1200;
      const w = r && r.width > 160 ? Math.round(r.width) : Math.min(540, vw - 32);
      const left = r && r.width > 160 ? Math.max(12, Math.min(Math.round(r.left), vw - w - 12)) : 16;
      const top = r && r.bottom > 0 ? Math.max(52, Math.round(r.bottom + 2)) : 56;
      ddHost.style.cssText =
        `position:fixed;left:${left}px;top:${top}px;width:${w}px;z-index:2147483646;box-sizing:border-box;`;
      if (ddHost.parentElement !== document.body) {
        document.body.appendChild(ddHost);
      }
    }

    const root = closedShadows.get(ddHost);
    if (!root) return;
    root.replaceChildren();

    const style = document.createElement("style");
    style.textContent = `
      .wrap {
        background: ${useInline ? "#030303" : "rgba(18, 18, 20, 0.98)"};
        border-top: ${useInline ? "1px solid rgba(255, 255, 255, 0.1)" : "1px solid rgba(255, 255, 255, 0.14)"};
        ${useInline ? "" : "border: 1px solid rgba(255, 255, 255, 0.14); border-radius: 0 0 10px 10px; box-shadow: 0 12px 32px rgba(0, 0, 0, 0.65);"}
        padding: 6px 0 8px;
        color: #f1f1f1;
        font-family: Roboto, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
        user-select: none;
      }
      .hdr {
        display: flex;
        align-items: center;
        justify-content: space-between;
        padding: 4px 16px 6px;
        font-size: 11px;
        font-weight: 600;
        letter-spacing: 0.4px;
        color: #9e9ea6;
        text-transform: uppercase;
      }
      .hdr-left { display: inline-flex; align-items: center; gap: 6px; }
      .yt-dot {
        display: inline-flex;
        align-items: center;
        justify-content: center;
        width: 15px;
        height: 11px;
        border-radius: 3px;
        background: #ff2a2a;
        color: #fff;
        font-size: 7px;
        line-height: 1;
      }
      .hdr-note { font-size: 10.5px; font-weight: 500; text-transform: none; letter-spacing: 0; color: #7e7e86; }
      .loading { padding: 8px 16px; font-size: 12px; color: #8c8c94; }
      .row {
        display: flex;
        align-items: center;
        gap: 12px;
        padding: 7px 16px;
        cursor: pointer;
        transition: background 0.1s;
      }
      .row:hover { background: rgba(255, 255, 255, 0.08); }
      .thumb-wrap {
        position: relative;
        width: 48px;
        height: 27px;
        border-radius: 4px;
        overflow: hidden;
        background: #18181b;
        flex-shrink: 0;
        border: 1px solid rgba(255, 255, 255, 0.08);
      }
      .thumb { width: 100%; height: 100%; object-fit: cover; display: block; }
      .thumb-ph {
        width: 100%; height: 100%;
        display: flex; align-items: center; justify-content: center;
        color: #ff5252; font-size: 12px;
      }
      .meta { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 2px; }
      .title {
        font-size: 13px;
        font-weight: 500;
        color: #fff;
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
      }
      .sub {
        font-size: 11.5px;
        color: #a0a0a8;
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
      }
      .play-tag {
        flex-shrink: 0;
        font-size: 11px;
        font-weight: 600;
        color: #cfcfd6;
        padding: 3px 8px;
        border-radius: 999px;
        background: rgba(255, 255, 255, 0.07);
        border: 1px solid rgba(255, 255, 255, 0.1);
      }
      .row:hover .play-tag { background: #ff2a2a; color: #fff; border-color: #ff2a2a; }
    `;
    root.appendChild(style);

    const wrap = document.createElement("div");
    wrap.className = "wrap";
    // Prevent input blur from closing YTM's dropdown before click fires
    wrap.addEventListener("mousedown", (ev) => {
      ev.preventDefault();
    });

    const hdr = document.createElement("div");
    hdr.className = "hdr";
    const hdrLeft = document.createElement("span");
    hdrLeft.className = "hdr-left";
    const dot = document.createElement("span");
    dot.className = "yt-dot";
    dot.textContent = "▶";
    const label = document.createElement("span");
    label.textContent = "YouTube Videos";
    hdrLeft.append(dot, label);
    const note = document.createElement("span");
    note.className = "hdr-note";
    note.textContent = "Playable here";
    hdr.append(hdrLeft, note);
    wrap.appendChild(hdr);

    if (loading) {
      const ld = document.createElement("div");
      ld.className = "loading";
      ld.textContent = "Searching YouTube…";
      wrap.appendChild(ld);
    } else {
      for (const item of items.slice(0, 4)) {
        const row = document.createElement("div");
        row.className = "row";
        row.setAttribute("role", "button");
        row.dataset.videoId = item.videoId || "";
        row.addEventListener("click", (ev) => {
          ev.preventDefault();
          ev.stopPropagation();
          cancelDropdownSearch();
          openUrlInYtm(item.ytmUrl, item);
        });

        const tw = document.createElement("div");
        tw.className = "thumb-wrap";
        if (isSafeThumbUrl(item.thumbnailUrl)) {
          const img = document.createElement("img");
          img.className = "thumb";
          img.src = item.thumbnailUrl;
          img.alt = "";
          tw.appendChild(img);
        } else {
          const ph = document.createElement("div");
          ph.className = "thumb-ph";
          ph.textContent = "♪";
          tw.appendChild(ph);
        }
        row.appendChild(tw);

        const meta = document.createElement("div");
        meta.className = "meta";
        const t = document.createElement("div");
        t.className = "title";
        t.textContent = item.title || `YouTube video (${item.videoId})`;
        meta.appendChild(t);
        const subParts = [];
        if (item.author) subParts.push(item.author);
        if (item.duration) subParts.push(item.duration);
        if (subParts.length > 0) {
          const s = document.createElement("div");
          s.className = "sub";
          s.textContent = subParts.join(" · ");
          meta.appendChild(s);
        }
        row.appendChild(meta);

        const tag = document.createElement("span");
        tag.className = "play-tag";
        tag.textContent = "▶ Play";
        row.appendChild(tag);

        wrap.appendChild(row);
      }
    }

    root.appendChild(wrap);
  }

  function scheduleDropdownSearch(raw) {
    if (dropdownTimer) {
      clearTimeout(dropdownTimer);
      dropdownTimer = null;
    }
    const trimmed = String(raw || "").trim();
    if (typeof searchYoutube !== "function" || trimmed.length < 2) {
      lastDropdownQuery = "";
      lastDropdownResults = [];
      cancelDropdownSearch();
      return;
    }

    const key = trimmed.toLowerCase();
    if (key === lastDropdownQuery && lastDropdownResults.length > 0) {
      renderDropdownItems(lastDropdownResults);
      return;
    }

    dropdownTimer = setTimeout(async () => {
      dropdownTimer = null;
      const myToken = ++dropdownToken;
      if (!isSearchBoxOpen()) return;
      renderDropdownItems([], { loading: true });
      let results = [];
      try {
        const res = await searchYoutube(trimmed, 20);
        if (Array.isArray(res)) results = res;
      } catch (_) {}
      if (myToken !== dropdownToken) return;
      const inp = document.querySelector("ytmusic-search-box input#input");
      const currentVal = inp ? String(inp.value || "").trim() : "";
      if (currentVal.toLowerCase() !== key || !isSearchBoxOpen()) {
        clearDropdown();
        return;
      }
      lastDropdownQuery = key;
      lastDropdownResults = results;
      renderDropdownItems(results);
    }, 360);
  }

  function findVisibleSearchContents() {
    const pages = document.querySelectorAll("ytmusic-search-page");
    for (const page of pages) {
      if (!isElementVisible(page)) continue;
      const contents =
        page.querySelector("ytmusic-section-list-renderer > #contents") ||
        page.querySelector("ytmusic-section-list-renderer #contents");
      if (contents && isElementVisible(contents)) return contents;
    }
    return null;
  }

  function removeAllSearchShelves(exceptContainer = null) {
    const existing = document.querySelectorAll(`#${SHELF_HOST_ID}`);
    for (const el of existing) {
      if (!exceptContainer || el.parentElement !== exceptContainer) {
        el.remove();
      }
    }
  }

  function renderSearchPageShelf(container, items) {
    if (!container || !Array.isArray(items) || items.length === 0) {
      removeAllSearchShelves();
      return;
    }
    removeAllSearchShelves(container);

    let shelf = container.querySelector(`:scope > #${SHELF_HOST_ID}`);
    if (!shelf) {
      shelf = document.createElement("div");
      shelf.id = SHELF_HOST_ID;
      shelf.style.cssText = "display:block;width:100%;max-width:860px;margin:0 0 20px 0;box-sizing:border-box;";
      getOrAttachClosedShadow(shelf);
      container.prepend(shelf);
    } else if (container.firstElementChild !== shelf) {
      container.prepend(shelf);
    }

    const root = closedShadows.get(shelf);
    if (!root) return;
    root.replaceChildren();

    const style = document.createElement("style");
    style.textContent = `
      .shelf {
        background: rgba(255, 255, 255, 0.04);
        border: 1px solid rgba(255, 255, 255, 0.1);
        border-radius: 12px;
        padding: 12px 14px;
        color: #f1f1f1;
        font-family: Roboto, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
      }
      .top {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 12px;
      }
      .top-left { display: flex; align-items: center; gap: 9px; min-width: 0; }
      .yt-badge {
        display: inline-flex;
        align-items: center;
        justify-content: center;
        width: 22px;
        height: 16px;
        border-radius: 4px;
        background: #ff2a2a;
        color: #fff;
        font-size: 9px;
        flex-shrink: 0;
      }
      .heading { font-size: 15px; font-weight: 700; color: #fff; white-space: nowrap; }
      .subhead { font-size: 12px; color: #9e9ea6; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
      .toggle-btn {
        background: rgba(255, 255, 255, 0.08);
        color: #dcdce2;
        border: 1px solid rgba(255, 255, 255, 0.12);
        border-radius: 999px;
        padding: 4px 11px;
        font-size: 11.5px;
        font-weight: 600;
        cursor: pointer;
        flex-shrink: 0;
      }
      .toggle-btn:hover { background: rgba(255, 255, 255, 0.16); color: #fff; }
      .list {
        display: flex;
        flex-direction: column;
        gap: 4px;
        margin-top: 10px;
        max-height: 295px;
        overflow-y: auto;
        padding-right: 4px;
      }
      .list::-webkit-scrollbar { width: 6px; }
      .list::-webkit-scrollbar-track { background: transparent; }
      .list::-webkit-scrollbar-thumb { background: rgba(255, 255, 255, 0.18); border-radius: 999px; }
      .list::-webkit-scrollbar-thumb:hover { background: rgba(255, 255, 255, 0.3); }
      .row {
        display: flex;
        align-items: center;
        gap: 12px;
        padding: 6px 8px;
        border-radius: 8px;
        cursor: pointer;
        transition: background 0.12s;
      }
      .row:hover { background: rgba(255, 255, 255, 0.08); }
      .thumb-wrap {
        position: relative;
        width: 68px;
        height: 38px;
        border-radius: 6px;
        overflow: hidden;
        background: #18181b;
        flex-shrink: 0;
        border: 1px solid rgba(255, 255, 255, 0.08);
      }
      .thumb { width: 100%; height: 100%; object-fit: cover; display: block; }
      .thumb-ph {
        width: 100%; height: 100%;
        display: flex; align-items: center; justify-content: center;
        color: #ff5252; font-size: 14px;
      }
      .dur {
        position: absolute;
        right: 3px;
        bottom: 3px;
        padding: 1px 4px;
        border-radius: 3px;
        background: rgba(0, 0, 0, 0.82);
        color: #fff;
        font-size: 10px;
        font-weight: 600;
        line-height: 1.2;
      }
      .meta { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 2px; }
      .title {
        font-size: 13.5px;
        font-weight: 600;
        color: #fff;
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
      }
      .author {
        font-size: 12px;
        color: #a6a6ae;
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
      }
      .play-btn {
        flex-shrink: 0;
        border: 1px solid rgba(255, 255, 255, 0.14);
        border-radius: 999px;
        background: rgba(255, 255, 255, 0.08);
        color: #f1f1f1;
        padding: 5px 12px;
        font-size: 12px;
        font-weight: 600;
        cursor: pointer;
        transition: background 0.12s, border-color 0.12s;
      }
      .row:hover .play-btn, .play-btn:hover {
        background: #ff2a2a;
        border-color: #ff2a2a;
        color: #fff;
      }
    `;
    root.appendChild(style);

    const box = document.createElement("div");
    box.className = "shelf";

    const top = document.createElement("div");
    top.className = "top";
    const topLeft = document.createElement("div");
    topLeft.className = "top-left";
    const badge = document.createElement("span");
    badge.className = "yt-badge";
    badge.textContent = "▶";
    const heading = document.createElement("span");
    heading.className = "heading";
    heading.textContent = "More from YouTube";
    const subhead = document.createElement("span");
    subhead.className = "subhead";
    subhead.textContent =
      items.length === 1
        ? "1 video"
        : items.length > 5
          ? `${items.length} videos · scroll for more`
          : `${items.length} videos`;
    topLeft.append(badge, heading, subhead);

    const toggleBtn = document.createElement("button");
    toggleBtn.type = "button";
    toggleBtn.className = "toggle-btn";
    toggleBtn.textContent = shelfCollapsed ? `Show (${items.length})` : "Hide";
    toggleBtn.addEventListener("click", () => {
      shelfCollapsed = !shelfCollapsed;
      renderSearchPageShelf(container, items);
    });
    top.append(topLeft, toggleBtn);
    box.appendChild(top);

    if (!shelfCollapsed) {
      const list = document.createElement("div");
      list.className = "list";
      for (const item of items.slice(0, 20)) {
        const row = document.createElement("div");
        row.className = "row";
        row.setAttribute("role", "button");
        row.dataset.videoId = item.videoId || "";
        row.addEventListener("click", (ev) => {
          if (ev.target && ev.target.closest && ev.target.closest("button")) return;
          openUrlInYtm(item.ytmUrl, item);
        });

        const tw = document.createElement("div");
        tw.className = "thumb-wrap";
        if (isSafeThumbUrl(item.thumbnailUrl)) {
          const img = document.createElement("img");
          img.className = "thumb";
          img.src = item.thumbnailUrl;
          img.alt = "";
          tw.appendChild(img);
        } else {
          const ph = document.createElement("div");
          ph.className = "thumb-ph";
          ph.textContent = "♪";
          tw.appendChild(ph);
        }
        if (item.duration) {
          const dur = document.createElement("span");
          dur.className = "dur";
          dur.textContent = item.duration;
          tw.appendChild(dur);
        }
        row.appendChild(tw);

        const meta = document.createElement("div");
        meta.className = "meta";
        const t = document.createElement("div");
        t.className = "title";
        t.textContent = item.title || `YouTube video (${item.videoId})`;
        meta.appendChild(t);
        if (item.author) {
          const a = document.createElement("div");
          a.className = "author";
          a.textContent = item.author;
          meta.appendChild(a);
        }
        row.appendChild(meta);

        const playBtn = document.createElement("button");
        playBtn.type = "button";
        playBtn.className = "play-btn";
        playBtn.textContent = "▶ Play";
        playBtn.addEventListener("click", (ev) => {
          ev.stopPropagation();
          openUrlInYtm(item.ytmUrl, item);
        });
        row.appendChild(playBtn);

        list.appendChild(row);
      }
      box.appendChild(list);
    }

    root.appendChild(box);
  }

  function tick() {
    // Keep dropdown cleanly hidden if search box closed
    const ddHost = document.getElementById(DROPDOWN_HOST_ID);
    if (ddHost && !isSearchBoxOpen()) {
      clearDropdown();
    } else if (ddHost && isSearchBoxOpen() && lastDropdownResults.length > 0) {
      // If YTM populated #suggestion-list after our fallback mounted, seamlessly relocate inline
      const box = document.querySelector("ytmusic-search-box");
      const suggestionList = box && box.querySelector("#suggestion-list");
      if (suggestionList && isElementVisible(suggestionList) && ddHost.parentElement !== suggestionList) {
        renderDropdownItems(lastDropdownResults);
      }
    }

    // Search results page shelf (/search?q=...)
    if (typeof searchYoutube !== "function") return;
    if (window.location.pathname !== "/search") {
      if (lastPageQuery || document.getElementById(SHELF_HOST_ID)) {
        lastPageQuery = "";
        lastPageResults = [];
        pageSearchToken++;
        removeAllSearchShelves();
      }
      return;
    }

    let q = "";
    try {
      q = (new URLSearchParams(window.location.search).get("q") || "").trim();
    } catch (_) {}

    if (q.length < 2 || parseSupportedLinkUrl(q)) {
      lastPageQuery = "";
      lastPageResults = [];
      pageSearchToken++;
      removeAllSearchShelves();
      return;
    }

    const container = findVisibleSearchContents();
    if (!container) return;

    const key = q.toLowerCase();
    if (key === lastPageQuery) {
      if (lastPageResults.length > 0) {
        const existing = container.querySelector(`:scope > #${SHELF_HOST_ID}`);
        if (!existing || container.firstElementChild !== existing) {
          renderSearchPageShelf(container, lastPageResults);
        }
      }
      return;
    }

    lastPageQuery = key;
    lastPageResults = [];
    shelfCollapsed = false;
    removeAllSearchShelves();
    const myToken = ++pageSearchToken;

    Promise.resolve()
      .then(() => searchYoutube(q, 20))
      .then((results) => {
        if (myToken !== pageSearchToken) return;
        if (window.location.pathname !== "/search") return;
        const items = Array.isArray(results) ? results : [];
        lastPageResults = items;
        if (items.length === 0) return;
        const latestContainer = findVisibleSearchContents();
        if (latestContainer) {
          renderSearchPageShelf(latestContainer, items);
        }
      })
      .catch(() => {});
  }

  function onSearchInputValue(raw) {
    if (debounceTimer) {
      clearTimeout(debounceTimer);
      debounceTimer = null;
    }
    const parsed = parseSupportedLinkUrl(raw);
    if (!parsed) {
      lastRawInput = "";
      lastResolved = null;
      lastResolvePromise = null;
      if (mode === "preview" || mode === "loading") hide();
      scheduleDropdownSearch(raw);
      return;
    }

    // Explicit YouTube or cross-platform music URL pasted: hide search dropdown, show link preview card
    cancelDropdownSearch();

    const trimmed = String(raw || "").trim();
    if (trimmed === lastRawInput && lastResolved) {
      renderResolved(lastResolved, "preview");
      return;
    }

    const isExternal = Boolean(parsed.providerLabel);
    renderCard({
      modeName: "loading",
      title: isExternal ? `Matching ${parsed.providerLabel} link on YTM…` : "Checking YouTube link…",
      badge: isExternal ? parsed.providerLabel : "YouTube Link",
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
    cancelDropdownSearch();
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
        if (!ev.isTrusted) return;
        if (isSearchBoxInput(ev.target)) {
          onSearchInputValue(ev.target.value);
        }
      },
      true
    );

    document.addEventListener(
      "paste",
      (ev) => {
        if (!ev.isTrusted || !isSearchBoxInput(ev.target)) return;
        const target = ev.target;
        setTimeout(() => onSearchInputValue(target.value), 0);
      },
      true
    );

    document.addEventListener(
      "focusin",
      (ev) => {
        if (!ev.isTrusted) return;
        if (isSearchBoxInput(ev.target) && ev.target.value && !parseSupportedLinkUrl(ev.target.value)) {
          scheduleDropdownSearch(ev.target.value);
        }
      },
      true
    );

    document.addEventListener(
      "focusout",
      (ev) => {
        if (!isSearchBoxInput(ev.target)) return;
        setTimeout(() => {
          if (!isSearchBoxOpen()) clearDropdown();
        }, 120);
      },
      true
    );

    document.addEventListener(
      "keydown",
      (ev) => {
        if (!ev.isTrusted) return;
        if (ev.key === "Escape") {
          cancelDropdownSearch();
          if (mode !== "hidden") hide();
          return;
        }
        if (ev.key !== "Enter" || !isSearchBoxInput(ev.target)) return;
        const val = ev.target.value || "";
        if (!parseSupportedLinkUrl(val)) {
          // Normal search submit: clear dropdown so it doesn't linger on /search
          cancelDropdownSearch();
          return;
        }
        ev.preventDefault();
        ev.stopPropagation();
        ev.stopImmediatePropagation();
        handleEnterSubmit(ev.target, val);
      },
      true
    );

    window.addEventListener("resize", positionHost, { passive: true });
    window.addEventListener("popstate", () => setTimeout(tick, 100));
  }

  return {
    attach,
    tick,
    showBanner,
    hide,
  };
}

module.exports = { createYtmLinkCard };
