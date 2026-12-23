"use strict";

const {
  parseDurationText,
  matchesPlaylistFilter,
  sortPlaylistEntries,
} = require("../shared/playlist-tools-core");

function createPlaylistTools() {
  let host = null;
  let shadow = null;
  let filterInput = null;
  let sortSelect = null;
  let resetBtn = null;
  let countEl = null;
  let activeShelf = null;
  let activeUrl = "";
  let filterText = "";
  let sortMode = "original";
  let flexApplied = null; // #contents element we switched to a flex column for CSS-order sorting

  function clearSortLayout() {
    if (flexApplied && flexApplied.isConnected) {
      flexApplied.style.removeProperty("display");
      flexApplied.style.removeProperty("flex-direction");
      for (const row of flexApplied.children) {
        if (row.style) row.style.removeProperty("order");
      }
    }
    flexApplied = null;
  }

  function isPlaylistPage() {
    const p = window.location.pathname || "";
    return p === "/playlist" || p.startsWith("/browse/VL");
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
    const shelves = Array.from(document.querySelectorAll("ytmusic-playlist-shelf-renderer"));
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
    clearSortLayout();
    if (host && host.parentElement) {
      host.parentElement.removeChild(host);
    }
    host = null;
    shadow = null;
    filterInput = null;
    sortSelect = null;
    countEl = null;
    activeShelf = null;
    filterText = "";
    sortMode = "original";
  }

  function extractRowMeta(row, domIndex) {
    const titleEl = row.querySelector(".title-column yt-formatted-string, .title yt-formatted-string, .title");
    const flexCols = row.querySelectorAll(".secondary-flex-columns yt-formatted-string");
    const artist = flexCols[0] ? (flexCols[0].textContent || "").trim() : "";
    const album = flexCols[1] ? (flexCols[1].textContent || "").trim() : "";
    const durEl = row.querySelector(".fixed-columns yt-formatted-string");
    const durText = durEl ? (durEl.textContent || "").trim() : "";
    return {
      el: row,
      origIndex: domIndex,
      title: titleEl ? (titleEl.textContent || "").trim() : "",
      artist,
      album,
      durationSec: parseDurationText(durText),
    };
  }

  function applyFilterAndSort() {
    const found = findShelfContents();
    if (!found) return;
    const { contents } = found;
    const rows = Array.from(contents.children).filter(
      (el) => el.tagName === "YTMUSIC-RESPONSIVE-LIST-ITEM-RENDERER"
    );
    if (rows.length === 0) {
      if (countEl) countEl.textContent = "";
      return;
    }

    const metas = rows.map((row, i) => extractRowMeta(row, i));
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
      const show = matchesPlaylistFilter(m, filterText);
      m.el.style.display = show ? "" : "none";
      if (show) visible++;
    }

    if (countEl) {
      countEl.textContent = filterText.trim()
        ? `${visible} / ${ordered.length}`
        : `${ordered.length} loaded`;
    }
    if (resetBtn) {
      const dirty = Boolean(filterText.trim() || sortMode !== "original");
      resetBtn.style.display = dirty ? "inline-flex" : "none";
    }
  }

  function ensureMounted() {
    if (!isPlaylistPage()) {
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
    shadow = host.attachShadow({ mode: "open" });

    const style = document.createElement("style");
    style.textContent = `
      .bar {
        display: flex; align-items: center; gap: 8px; flex-wrap: wrap;
        padding: 8px 12px; border-radius: 10px;
        background: rgba(255, 255, 255, 0.05);
        border: 1px solid rgba(255, 255, 255, 0.1);
        font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
      }
      .inp {
        flex: 1; min-width: 170px; height: 30px; padding: 0 10px;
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
      .rst {
        display: none; align-items: center; height: 28px; padding: 0 9px;
        border-radius: 7px; border: 1px solid rgba(255, 255, 255, 0.14);
        background: rgba(255, 255, 255, 0.08); color: #ddd;
        font-size: 11.5px; font-weight: 600; cursor: pointer;
      }
      .rst:hover { background: rgba(255, 255, 255, 0.16); color: #fff; }
    `;

    const bar = document.createElement("div");
    bar.className = "bar";

    filterInput = document.createElement("input");
    filterInput.type = "search";
    filterInput.className = "inp";
    filterInput.placeholder = "Filter tracks in this playlist… (Ctrl+F)";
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
      ["title_asc", "Title A–Z"],
      ["title_desc", "Title Z–A"],
      ["artist_asc", "Artist A–Z"],
      ["dur_asc", "Duration: Shortest"],
      ["dur_desc", "Duration: Longest"],
    ];
    for (const [val, label] of opts) {
      const opt = document.createElement("option");
      opt.value = val;
      opt.textContent = label;
      sortSelect.appendChild(opt);
    }
    sortSelect.addEventListener("change", () => {
      sortMode = sortSelect.value;
      applyFilterAndSort();
    });

    countEl = document.createElement("span");
    countEl.className = "cnt";

    resetBtn = document.createElement("button");
    resetBtn.type = "button";
    resetBtn.className = "rst";
    resetBtn.textContent = "Reset";
    resetBtn.addEventListener("click", () => {
      filterText = "";
      sortMode = "original";
      if (filterInput) filterInput.value = "";
      if (sortSelect) sortSelect.value = "original";
      applyFilterAndSort();
    });

    bar.append(filterInput, sortSelect, resetBtn, countEl);
    shadow.append(style, bar);
    found.contents.parentElement.insertBefore(host, found.contents);
    applyFilterAndSort();
  }

  function focusFilter() {
    if (!isPlaylistPage()) return false;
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
