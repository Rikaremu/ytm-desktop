"use strict";

const {
  parseDurationText,
  matchesPlaylistFilter,
  sortPlaylistEntries,
  findPlaylistDuplicates,
} = require("../shared/playlist-tools-core");

const VID_RE = /^[a-zA-Z0-9_-]{11}$/;

function extractRowVideoId(row) {
  if (!row) return "";
  const attr = row.getAttribute("data-ytm-desktop-vid");
  if (attr && VID_RE.test(attr)) return attr;
  const link = row.querySelector('a[href*="v="]');
  if (link && link.href) {
    const m = link.href.match(/[?&]v=([a-zA-Z0-9_-]{11})/);
    if (m) return m[1];
  }
  const img = row.querySelector("img[src]");
  if (img && img.src) {
    const tm = img.src.match(/\/vi(?:_webp)?\/([a-zA-Z0-9_-]{11})\//);
    if (tm) return tm[1];
  }
  return "";
}

function createPlaylistTools({ onTrueShuffle, onRecommend, getPlayMap } = {}) {
  let host = null;
  let shadow = null;
  let filterInput = null;
  let sortSelect = null;
  let shuffleBtn = null;
  let discoverBtn = null;
  let dupesBtn = null;
  let likeAllBtn = null;
  let resetBtn = null;
  let countEl = null;
  let activeShelf = null;
  let activeUrl = "";
  let filterText = "";
  let sortMode = "original";
  let onlyDupes = false;
  let likingAll = false;
  let flexApplied = null; // #contents element we switched to a flex column for CSS-order sorting
  let playMap = { byVideoId: {}, byTitleArtist: {} };
  let playMapFetchedAt = 0;

  async function refreshPlayMap(force = false) {
    if (typeof getPlayMap !== "function") return;
    if (!force && Date.now() - playMapFetchedAt < 10_000) return;
    playMapFetchedAt = Date.now();
    try {
      const next = await getPlayMap();
      if (next && typeof next === "object") {
        playMap = {
          byVideoId: next.byVideoId || {},
          byTitleArtist: next.byTitleArtist || {},
        };
      }
    } catch (_) {}
  }

  function clearSortLayout() {
    if (flexApplied && flexApplied.isConnected) {
      flexApplied.style.removeProperty("display");
      flexApplied.style.removeProperty("flex-direction");
      for (const row of flexApplied.children) {
        if (row.style) {
          row.style.removeProperty("order");
          row.style.removeProperty("border-left");
        }
      }
    }
    flexApplied = null;
  }

  function isPlaylistOrAlbumPage() {
    const p = window.location.pathname || "";
    return p === "/playlist" || p.startsWith("/browse/VL") || p.startsWith("/browse/MPREb");
  }

  function isVisibleShelf(el) {
    if (!el || !el.isConnected) return false;
    if (el.hidden || el.closest("[hidden]")) return false;
    const style = window.getComputedStyle(el);
    if (style.display === "none" || style.visibility === "hidden") return false;
    const rect = el.getBoundingClientRect();
    return rect.width > 0 || rect.height > 0 || el.offsetWidth > 0;
  }

  function findShelfContents() {
    const playlistShelves = Array.from(document.querySelectorAll("ytmusic-playlist-shelf-renderer"));
    const shelves =
      playlistShelves.length > 0
        ? playlistShelves
        : window.location.pathname.startsWith("/browse/MPREb")
          ? Array.from(document.querySelectorAll("ytmusic-shelf-renderer"))
          : [];
    if (shelves.length === 0) return null;
    // Prefer the currently visible playlist shelf (YTM can keep hidden cached shelves across SPA navigation)
    let fallback = null;
    for (const shelf of shelves) {
      const contents = shelf.querySelector("#contents");
      if (!contents || !contents.parentElement) continue;
      if (isVisibleShelf(shelf)) {
        return { shelf, contents };
      }
      if (!fallback || contents.children.length > fallback.contents.children.length) {
        fallback = { shelf, contents };
      }
    }
    return fallback;
  }

  function removeBar() {
    likingAll = false;
    clearSortLayout();
    if (host && host.parentElement) {
      host.parentElement.removeChild(host);
    }
    host = null;
    shadow = null;
    filterInput = null;
    sortSelect = null;
    shuffleBtn = null;
    discoverBtn = null;
    dupesBtn = null;
    likeAllBtn = null;
    resetBtn = null;
    countEl = null;
    activeShelf = null;
    filterText = "";
    sortMode = "original";
    onlyDupes = false;
  }

  function extractRowMeta(row, domIndex) {
    const titleEl = row.querySelector(".title-column yt-formatted-string, .title yt-formatted-string, .title");
    const flexCols = row.querySelectorAll(".secondary-flex-columns yt-formatted-string");
    const artist = flexCols[0] ? (flexCols[0].textContent || "").trim() : "";
    const album = flexCols[1] ? (flexCols[1].textContent || "").trim() : "";
    const durEl = row.querySelector(".fixed-columns yt-formatted-string");
    const durText = durEl ? (durEl.textContent || "").trim() : "";
    const videoId = extractRowVideoId(row);
    const title = titleEl ? (titleEl.textContent || "").trim() : "";
    const statRec =
      (videoId && playMap.byVideoId[videoId]) ||
      (title && playMap.byTitleArtist[`${title.toLowerCase()}::${artist.toLowerCase()}`]) ||
      null;
    return {
      el: row,
      origIndex: domIndex,
      videoId,
      title,
      artist,
      album,
      durationSec: parseDurationText(durText),
      playCount: statRec ? statRec.playCount || 0 : 0,
      lastPlayedAt: statRec ? statRec.lastPlayedAt || 0 : 0,
    };
  }

  function getCurrentRowsAndMetas() {
    const found = findShelfContents();
    if (!found) return { found: null, metas: [] };
    const rows = Array.from(found.contents.children).filter(
      (el) => el.tagName === "YTMUSIC-RESPONSIVE-LIST-ITEM-RENDERER"
    );
    return { found, metas: rows.map((row, i) => extractRowMeta(row, i)) };
  }

  function applyFilterAndSort() {
    const { found, metas } = getCurrentRowsAndMetas();
    if (!found) return;
    const { contents } = found;
    if (metas.length === 0) {
      if (countEl) countEl.textContent = "";
      return;
    }

    const dupeInfo = findPlaylistDuplicates(metas);
    const dupeIndexSet = new Set(dupeInfo.duplicateIndices);
    if (dupesBtn) {
      if (dupeInfo.duplicateCount > 0) {
        dupesBtn.style.display = "inline-flex";
        dupesBtn.textContent = onlyDupes
          ? `Showing ${dupeInfo.duplicateCount} dupes`
          : `${dupeInfo.duplicateCount} dupes`;
        dupesBtn.classList.toggle("active", onlyDupes);
      } else {
        onlyDupes = false;
        dupesBtn.style.display = "none";
        dupesBtn.classList.remove("active");
      }
    }

    const ordered = sortPlaylistEntries(metas, sortMode);

    // Never move YTM's own row nodes: YouTube Music inserts freshly saved tracks itself and a
    // physical re-sort would push them to the bottom of the list. Sorting is visual-only via CSS
    // `order`, and Original order leaves the DOM completely untouched.
    if (sortMode === "original") {
      if (flexApplied) clearSortLayout();
    } else {
      if (flexApplied !== contents) {
        clearSortLayout();
        contents.style.display = "flex";
        contents.style.flexDirection = "column";
        flexApplied = contents;
      }
      for (let i = 0; i < ordered.length; i++) {
        ordered[i].el.style.order = String(i);
      }
    }

    let visible = 0;
    for (const m of ordered) {
      const isDupe = dupeIndexSet.has(m.origIndex);
      const show = matchesPlaylistFilter(m, filterText) && (!onlyDupes || isDupe);
      m.el.style.display = show ? "" : "none";
      if (onlyDupes && isDupe) {
        m.el.style.borderLeft = "2px solid #f5a623";
      } else if (m.el.style.borderLeft) {
        m.el.style.removeProperty("border-left");
      }
      if (show) visible++;
    }

    if (countEl) {
      countEl.textContent = filterText.trim() || onlyDupes
        ? `${visible} / ${ordered.length}`
        : `${ordered.length} loaded`;
    }
    if (resetBtn) {
      const dirty = Boolean(filterText.trim() || sortMode !== "original" || onlyDupes);
      resetBtn.style.display = dirty ? "inline-flex" : "none";
    }
  }

  async function runLikeAll() {
    if (likingAll) {
      likingAll = false;
      if (likeAllBtn) likeAllBtn.textContent = "♡ Like All";
      return;
    }
    const { metas } = getCurrentRowsAndMetas();
    const targets = metas.filter((m) => m.el.style.display !== "none");
    if (targets.length === 0) return;
    likingAll = true;
    let liked = 0;
    for (const m of targets) {
      if (!likingAll || !m.el.isConnected) break;
      const likeRenderer = m.el.querySelector("ytmusic-like-button-renderer");
      const alreadyLiked =
        (likeRenderer && likeRenderer.getAttribute("like-status") === "LIKE") ||
        Boolean(m.el.querySelector('#button-shape-like button[aria-pressed="true"]'));
      if (!alreadyLiked) {
        const btn = m.el.querySelector(
          '#button-shape-like button, .like button, [aria-label="Like"]'
        );
        if (btn) {
          btn.click();
          liked += 1;
          if (likeAllBtn) likeAllBtn.textContent = `Stop (${liked})`;
          await new Promise((r) => setTimeout(r, 180));
        }
      }
    }
    likingAll = false;
    if (likeAllBtn) likeAllBtn.textContent = liked > 0 ? `♥ Liked ${liked}` : "♡ Like All";
    setTimeout(() => {
      if (likeAllBtn && !likingAll) likeAllBtn.textContent = "♡ Like All";
    }, 2500);
  }

  function ensureMounted() {
    if (!isPlaylistOrAlbumPage()) {
      if (host) removeBar();
      activeUrl = window.location.href;
      return;
    }

    const found = findShelfContents();
    if (!found) return;

    if (activeUrl !== window.location.href || activeShelf !== found.shelf) {
      removeBar();
      activeUrl = window.location.href;
      activeShelf = found.shelf;
    }

    if (host && host.isConnected) {
      applyFilterAndSort();
      return;
    }

    for (const stray of document.querySelectorAll("#ytm-desktop-playlist-tools")) {
      if (stray !== host && stray.parentElement) {
        stray.parentElement.removeChild(stray);
      }
    }

    host = document.createElement("div");
    host.id = "ytm-desktop-playlist-tools";
    host.style.cssText = "display:block;margin:8px 0 12px;";
    shadow = host.attachShadow({ mode: "closed" });

    const style = document.createElement("style");
    style.textContent = `
      .bar {
        display: flex; align-items: center; gap: 6px; flex-wrap: wrap;
        padding: 8px 12px; border-radius: 10px;
        background: rgba(255, 255, 255, 0.05);
        border: 1px solid rgba(255, 255, 255, 0.1);
        font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
      }
      .inp {
        flex: 1; min-width: 155px; height: 30px; padding: 0 10px;
        border-radius: 7px; border: 1px solid rgba(255, 255, 255, 0.14);
        background: rgba(0, 0, 0, 0.45); color: #f2f2f2; font-size: 12.5px; outline: none;
      }
      .inp:focus { border-color: #ff3a3a; }
      .inp::placeholder { color: #8c8c8c; }
      .sel {
        height: 30px; padding: 0 8px; border-radius: 7px;
        border: 1px solid rgba(255, 255, 255, 0.14);
        background: #141414; color: #e6e6e6; font-size: 12px; outline: none; cursor: pointer;
      }
      .cnt {
        font-size: 11.5px; color: #9c9c9c; font-variant-numeric: tabular-nums;
        white-space: nowrap; min-width: 56px; text-align: right;
      }
      .act {
        display: inline-flex; align-items: center; gap: 4px; height: 28px; padding: 0 9px;
        border-radius: 7px; border: 1px solid rgba(255, 255, 255, 0.14);
        background: rgba(255, 255, 255, 0.08); color: #e6e6e6;
        font-size: 11.5px; font-weight: 600; cursor: pointer; white-space: nowrap;
      }
      .act:hover { background: rgba(255, 255, 255, 0.16); color: #fff; }
      .act:disabled { opacity: 0.5; cursor: wait; }
      .act.warn { border-color: rgba(245, 166, 35, 0.45); color: #ffc266; }
      .act.active { background: rgba(245, 166, 35, 0.24); border-color: #f5a623; color: #fff; }
      .rst { display: none; }
    `;

    const bar = document.createElement("div");
    bar.className = "bar";

    filterInput = document.createElement("input");
    filterInput.type = "search";
    filterInput.className = "inp";
    filterInput.placeholder = "Filter tracks… (Ctrl+F)";
    filterInput.addEventListener("input", () => {
      filterText = filterInput.value;
      applyFilterAndSort();
    });
    filterInput.addEventListener("keydown", (ev) => {
      ev.stopPropagation();
      if (ev.key === "Escape") {
        filterInput.value = "";
        filterText = "";
        applyFilterAndSort();
        filterInput.blur();
      }
    });

    sortSelect = document.createElement("select");
    sortSelect.className = "sel";
    sortSelect.setAttribute("aria-label", "Sort playlist tracks");
    const opts = [
      ["original", "Original order"],
      ["reverse", "Reverse order (Latest / Oldest)"],
      ["most_played", "Most Played (Your Stats)"],
      ["least_played", "Least Played / Unplayed"],
      ["recently_played", "Recently Played"],
      ["title_asc", "Title A–Z"],
      ["title_desc", "Title Z–A"],
      ["artist_asc", "Artist A–Z"],
      ["artist_desc", "Artist Z–A"],
      ["dur_asc", "Duration: Shortest"],
      ["dur_desc", "Duration: Longest"],
    ];
    for (const [val, label] of opts) {
      const opt = document.createElement("option");
      opt.value = val;
      opt.textContent = label;
      sortSelect.appendChild(opt);
    }
    sortSelect.addEventListener("change", async () => {
      sortMode = sortSelect.value;
      if (sortMode === "most_played" || sortMode === "least_played" || sortMode === "recently_played") {
        await refreshPlayMap(true);
      }
      applyFilterAndSort();
    });

    shuffleBtn = document.createElement("button");
    shuffleBtn.type = "button";
    shuffleBtn.className = "act";
    shuffleBtn.title = "True Fisher–Yates random shuffle queue";
    shuffleBtn.textContent = "🔀 True Shuffle";
    shuffleBtn.addEventListener("click", async () => {
      if (typeof onTrueShuffle !== "function") return;
      const { metas } = getCurrentRowsAndMetas();
      const ids = metas.map((m) => m.videoId).filter(Boolean);
      if (ids.length === 0) return;
      shuffleBtn.disabled = true;
      shuffleBtn.textContent = "Shuffling…";
      try {
        await onTrueShuffle(ids);
      } finally {
        if (shuffleBtn) {
          shuffleBtn.disabled = false;
          shuffleBtn.textContent = "🔀 True Shuffle";
        }
      }
    });

    discoverBtn = document.createElement("button");
    discoverBtn.type = "button";
    discoverBtn.className = "act";
    discoverBtn.title = "Build a fresh discovery shuffle based on tracks in this playlist";
    discoverBtn.textContent = "✨ Discover";
    discoverBtn.addEventListener("click", async () => {
      if (typeof onRecommend !== "function") return;
      const { metas } = getCurrentRowsAndMetas();
      if (metas.length === 0) return;
      discoverBtn.disabled = true;
      discoverBtn.textContent = "Finding…";
      try {
        await onRecommend({
          tracks: metas.map((m) => ({ title: m.title, artist: m.artist })),
          excludeIds: metas.map((m) => m.videoId).filter(Boolean),
        });
      } finally {
        if (discoverBtn) {
          discoverBtn.disabled = false;
          discoverBtn.textContent = "✨ Discover";
        }
      }
    });

    dupesBtn = document.createElement("button");
    dupesBtn.type = "button";
    dupesBtn.className = "act warn";
    dupesBtn.style.display = "none";
    dupesBtn.title = "Highlight duplicate tracks in this playlist";
    dupesBtn.addEventListener("click", () => {
      onlyDupes = !onlyDupes;
      applyFilterAndSort();
    });

    likeAllBtn = document.createElement("button");
    likeAllBtn.type = "button";
    likeAllBtn.className = "act";
    likeAllBtn.title = "Like all visible tracks on this page";
    likeAllBtn.textContent = "♡ Like All";
    likeAllBtn.addEventListener("click", () => {
      runLikeAll().catch(() => {});
    });

    countEl = document.createElement("span");
    countEl.className = "cnt";

    resetBtn = document.createElement("button");
    resetBtn.type = "button";
    resetBtn.className = "act rst";
    resetBtn.textContent = "Reset";
    resetBtn.addEventListener("click", () => {
      filterText = "";
      sortMode = "original";
      onlyDupes = false;
      if (filterInput) filterInput.value = "";
      if (sortSelect) sortSelect.value = "original";
      applyFilterAndSort();
    });

    bar.append(filterInput, sortSelect, shuffleBtn, discoverBtn, dupesBtn, likeAllBtn, resetBtn, countEl);
    shadow.append(style, bar);
    found.contents.parentElement.insertBefore(host, found.contents);
    refreshPlayMap(false).then(() => applyFilterAndSort());
    applyFilterAndSort();
  }

  function focusFilter() {
    if (!isPlaylistOrAlbumPage()) return false;
    ensureMounted();
    if (filterInput) {
      filterInput.focus();
      filterInput.select();
      return true;
    }
    return false;
  }

  return {
    tick: ensureMounted,
    focusFilter,
    destroy: removeBar,
  };
}

module.exports = { createPlaylistTools };
