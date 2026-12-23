"use strict";

// Pure helper (serialized into the main-world script and also unit-tested directly).
// Merges regular YouTube WEB /youtubei/v1/next playlist items missing from YouTube Music's
// WEB_REMIX /youtubei/v1/next response so non-music uploads appear in the UP NEXT sidebar.
function mergeWebPlaylistIntoRemixQueue(remixData, webData, playlistId, currentVideoId) {
  function toRuns(field) {
    if (!field || typeof field !== "object") return [];
    if (Array.isArray(field.runs) && field.runs.length > 0) {
      return field.runs
        .map(function (r) { return r && typeof r.text === "string" ? { text: r.text } : null; })
        .filter(Boolean);
    }
    if (typeof field.simpleText === "string" && field.simpleText.length > 0) {
      return [{ text: field.simpleText }];
    }
    return [];
  }

  function firstText(field) {
    var runs = toRuns(field);
    return runs.map(function (r) { return r.text; }).join("");
  }

  var pl =
    webData &&
    webData.contents &&
    webData.contents.twoColumnWatchNextResults &&
    webData.contents.twoColumnWatchNextResults.playlist &&
    webData.contents.twoColumnWatchNextResults.playlist.playlist;
  var webContents = pl && Array.isArray(pl.contents) ? pl.contents : null;
  if (!webContents || webContents.length === 0) return { data: remixData, changed: false, added: 0 };

  var tabs =
    remixData &&
    remixData.contents &&
    remixData.contents.singleColumnMusicWatchNextResultsRenderer &&
    remixData.contents.singleColumnMusicWatchNextResultsRenderer.tabbedRenderer &&
    remixData.contents.singleColumnMusicWatchNextResultsRenderer.tabbedRenderer.watchNextTabbedResultsRenderer &&
    remixData.contents.singleColumnMusicWatchNextResultsRenderer.tabbedRenderer.watchNextTabbedResultsRenderer.tabs;
  var firstTabContent = Array.isArray(tabs) && tabs[0] && tabs[0].tabRenderer && tabs[0].tabRenderer.content;
  var musicQueue = firstTabContent && firstTabContent.musicQueueRenderer;
  if (!musicQueue || typeof musicQueue !== "object") return { data: remixData, changed: false, added: 0 };

  var existingPanel = musicQueue.content && musicQueue.content.playlistPanelRenderer;
  var remixContents = existingPanel && Array.isArray(existingPanel.contents) ? existingPanel.contents : [];

  var bySetId = {};
  var byVid = {};
  var usedRemix = {};
  for (var i = 0; i < remixContents.length; i++) {
    var entry = remixContents[i];
    var rv = entry && entry.playlistPanelVideoRenderer;
    if (!rv) continue;
    if (rv.playlistSetVideoId && !bySetId[rv.playlistSetVideoId]) {
      bySetId[rv.playlistSetVideoId] = { idx: i, item: entry };
    }
    if (rv.videoId && !byVid[rv.videoId]) {
      byVid[rv.videoId] = [];
    }
    if (rv.videoId) byVid[rv.videoId].push({ idx: i, item: entry });
  }

  function findMatchingRemix(wv) {
    if (wv.playlistSetVideoId && bySetId[wv.playlistSetVideoId]) {
      var hit = bySetId[wv.playlistSetVideoId];
      if (!usedRemix[hit.idx]) {
        usedRemix[hit.idx] = true;
        return hit.item;
      }
    }
    var list = byVid[wv.videoId];
    if (list) {
      for (var k = 0; k < list.length; k++) {
        if (!usedRemix[list[k].idx]) {
          usedRemix[list[k].idx] = true;
          return list[k].item;
        }
      }
    }
    return null;
  }

  var merged = [];
  var added = 0;
  for (var j = 0; j < webContents.length; j++) {
    var wEntry = webContents[j];
    var wv = wEntry && wEntry.playlistPanelVideoRenderer;
    if (!wv || typeof wv.videoId !== "string" || !wv.videoId) continue;

    var existing = findMatchingRemix(wv);
    if (existing) {
      merged.push(existing);
      continue;
    }

    added += 1;
    var titleRuns = toRuns(wv.title);
    var bylineRuns = toRuns(wv.shortBylineText);
    if (bylineRuns.length === 0) bylineRuns = toRuns(wv.longBylineText);
    var lenRuns = toRuns(wv.lengthText);
    var thumbs =
      wv.thumbnail && Array.isArray(wv.thumbnail.thumbnails) && wv.thumbnail.thumbnails.length > 0
        ? wv.thumbnail.thumbnails
        : [{ url: "https://i.ytimg.com/vi/" + wv.videoId + "/hqdefault.jpg", width: 480, height: 360 }];
    var isSelected = currentVideoId ? wv.videoId === currentVideoId : Boolean(wv.selected);
    var watchEp = {
      videoId: wv.videoId,
      playlistId: playlistId || pl.playlistId || "",
      index: merged.length,
      watchEndpointMusicSupportedConfigs: {
        watchEndpointMusicConfig: {
          hasPersistentPlaylistPanel: true,
          musicVideoType: "MUSIC_VIDEO_TYPE_UGC",
        },
      },
    };
    if (wv.playlistSetVideoId) watchEp.playlistSetVideoId = wv.playlistSetVideoId;

    var converted = {
      title: { runs: titleRuns.length > 0 ? titleRuns : [{ text: wv.videoId }] },
      longBylineText: { runs: bylineRuns },
      shortBylineText: { runs: bylineRuns },
      thumbnail: { thumbnails: thumbs },
      selected: isSelected,
      videoId: wv.videoId,
      canReorder: true,
      navigationEndpoint: { watchEndpoint: watchEp },
      queueNavigationEndpoint: { queueAddEndpoint: { queueInsertPosition: "INSERT_AFTER_CURRENT_VIDEO" } },
    };
    if (lenRuns.length > 0) {
      converted.lengthText = {
        runs: lenRuns,
        accessibility: { accessibilityData: { label: firstText(wv.lengthText) } },
      };
    }
    if (wv.playlistSetVideoId) converted.playlistSetVideoId = wv.playlistSetVideoId;
    merged.push({ playlistPanelVideoRenderer: converted });
  }

  if (added === 0) return { data: remixData, changed: false, added: 0 };

  // Preserve any extra WEB_REMIX items not returned in the WEB window (e.g. autoplay tail)
  for (var m = 0; m < remixContents.length; m++) {
    if (!usedRemix[m]) merged.push(remixContents[m]);
  }

  if (!musicQueue.content || typeof musicQueue.content !== "object") {
    musicQueue.content = {};
  }
  musicQueue.content.playlistPanelRenderer = Object.assign({}, existingPanel || {}, {
    contents: merged,
    playlistId: playlistId || (existingPanel && existingPanel.playlistId) || pl.playlistId || "",
    isInfinite: Boolean(existingPanel && existingPanel.isInfinite),
    numItemsToShow: merged.length,
  });
  if (musicQueue.hack) delete musicQueue.hack;

  return { data: remixData, changed: true, added: added };
}

// Pure helper: when addToTopOfPlaylist is enabled, prepends ACTION_SET_ADD_TO_TOP before
// ACTION_ADD_VIDEO / ACTION_ADD_PLAYLIST in /youtubei/v1/browse/edit_playlist payloads.
function patchEditPlaylistBodyForTopInsert(reqJson, enabled) {
  if (!enabled || !reqJson || !Array.isArray(reqJson.actions) || reqJson.actions.length === 0) {
    return { body: reqJson, changed: false };
  }
  var pid = typeof reqJson.playlistId === "string" ? reqJson.playlistId.trim().toUpperCase() : "";
  if (pid === "WL" || pid === "LL" || pid === "LM") {
    return { body: reqJson, changed: false };
  }
  var hasAdd = false;
  var hasTopAction = false;
  for (var i = 0; i < reqJson.actions.length; i++) {
    var act = reqJson.actions[i] && reqJson.actions[i].action;
    if (act === "ACTION_ADD_VIDEO" || act === "ACTION_ADD_PLAYLIST") hasAdd = true;
    if (act === "ACTION_SET_ADD_TO_TOP") hasTopAction = true;
  }
  if (!hasAdd || hasTopAction) return { body: reqJson, changed: false };
  var cloned = Object.assign({}, reqJson, {
    actions: [{ action: "ACTION_SET_ADD_TO_TOP", addToTop: "true" }].concat(reqJson.actions),
  });
  return { body: cloned, changed: true };
}

// Generates the self-contained main-world script injected into music.youtube.com.
// Runs ONLY on music.youtube.com (never on accounts.google.com).
function buildMainWorldScript(nonce, initialAdblock = true) {
  return `(() => {
    if (window.__ytmDesktopMainWorldInstalled) return;
    window.__ytmDesktopMainWorldInstalled = true;

    const NONCE = ${JSON.stringify(nonce)};
    const AD_KEYS = ["adPlacements", "playerAds", "adSlots", "adBreakHeartbeatParams"];
    const EQ_FREQS = [32, 64, 125, 250, 500, 1000, 2000, 4000, 8000, 16000];
    const PLAYER_URL_RE = /\\/youtubei\\/v1\\/(?:player|next)(?:\\?|$)/i;
    const PLAYER_ONLY_RE = /\\/youtubei\\/v1\\/player(?:\\?|$)/i;
    const NEXT_ONLY_RE = /\\/youtubei\\/v1\\/next(?:\\?|$)/i;
    const EDIT_PLAYLIST_RE = /\\/youtubei\\/v1\\/browse\\/edit_playlist(?:\\?|$)/i;
    const YTM_UNAVAILABLE_RE = /video\\s+(?:is\\s+)?unavailable|song\\s+(?:is\\s+)?unavailable/i;
    const RADIO_LIST_RE = /^RD/i;
    const WEB_FALLBACK_CLIENT_VERSION = "2.20261213.00.00";
    ${mergeWebPlaylistIntoRemixQueue.toString()}
    ${patchEditPlaylistBodyForTopInsert.toString()}

    let adblockEnabled = ${Boolean(initialAdblock)};
    let nonStopEnabled = true;
    let addToTopOfPlaylist = false;
    let eqConfig = { enabled: false, preamp: 0, bands: [0,0,0,0,0,0,0,0,0,0] };

    function pruneAds(obj) {
      if (!adblockEnabled || !obj || typeof obj !== "object") return obj;
      for (let i = 0; i < AD_KEYS.length; i++) {
        if (Object.prototype.hasOwnProperty.call(obj, AD_KEYS[i])) {
          delete obj[AD_KEYS[i]];
        }
      }
      return obj;
    }

    async function readRequestBodyJson(input, init) {
      let buf = null;
      if (init && init.body !== undefined && init.body !== null) {
        if (typeof init.body === "string") return JSON.parse(init.body);
        if (init.body instanceof ArrayBuffer) buf = new Uint8Array(init.body);
        else if (ArrayBuffer.isView(init.body)) {
          buf = new Uint8Array(init.body.buffer, init.body.byteOffset, init.body.byteLength);
        }
      } else if (input && typeof input !== "string" && typeof input.clone === "function") {
        buf = new Uint8Array(await input.clone().arrayBuffer());
      }
      if (!buf || !buf.length) return null;
      if (buf.length >= 2 && buf[0] === 0x1f && buf[1] === 0x8b && typeof DecompressionStream === "function") {
        const ds = new DecompressionStream("gzip");
        const text = await new Response(new Blob([buf]).stream().pipeThrough(ds)).text();
        return JSON.parse(text);
      }
      return JSON.parse(new TextDecoder().decode(buf));
    }

    // 1. Prune ytInitialPlayerResponse if already present or assigned later
    try {
      let initialVal = window.ytInitialPlayerResponse;
      if (initialVal && typeof initialVal === "object") pruneAds(initialVal);
      Object.defineProperty(window, "ytInitialPlayerResponse", {
        configurable: true,
        get() { return initialVal; },
        set(v) { initialVal = pruneAds(v); },
      });
    } catch (_) {}

    // 2. Hook window.fetch for /youtubei/v1/player and /youtubei/v1/next
    //    - Prunes ad fields when adblock is enabled
    //    - Transparently retries non-music YouTube videos rejected by WEB_REMIX using the WEB client
    //    - Merges non-music playlist items from WEB /next into WEB_REMIX /next so they appear in UP NEXT
    const origFetch = window.fetch;
    if (typeof origFetch === "function") {
      window.fetch = async function patchedFetch(input, init) {
        const url = typeof input === "string" ? input : (input && input.url ? input.url : "");

        if (addToTopOfPlaylist && EDIT_PLAYLIST_RE.test(url)) {
          try {
            const epJson = await readRequestBodyJson(input, init);
            const patched = patchEditPlaylistBodyForTopInsert(epJson, true);
            if (patched && patched.changed) {
              const epHeaders = new Headers(
                (init && init.headers) || (input && typeof input !== "string" ? input.headers : undefined)
              );
              epHeaders.delete("content-encoding");
              epHeaders.delete("content-length");
              epHeaders.set("content-type", "application/json");
              const epRes = await origFetch.call(window, url, {
                method: (init && init.method) || (input && typeof input !== "string" && input.method) || "POST",
                headers: epHeaders,
                body: JSON.stringify(patched.body),
                credentials: (init && init.credentials) || (input && typeof input !== "string" && input.credentials) || "include",
              });
              if (epRes && epRes.ok) return epRes;
            }
          } catch (_) {}
          return origFetch.apply(this, arguments);
        }

        if (!PLAYER_URL_RE.test(url)) return origFetch.apply(this, arguments);

        const isPlayerCall = PLAYER_ONLY_RE.test(url);
        const isNextCall = !isPlayerCall && NEXT_ONLY_RE.test(url);
        let reqJson = null;
        let reqHeaders = null;
        try {
          reqJson = await readRequestBodyJson(input, init);
          reqHeaders = new Headers(
            (init && init.headers) || (input && typeof input !== "string" ? input.headers : undefined)
          );
        } catch (_) {}

        const shouldFetchWebQueue =
          isNextCall &&
          reqJson &&
          typeof reqJson.playlistId === "string" &&
          reqJson.playlistId.length >= 2 &&
          !RADIO_LIST_RE.test(reqJson.playlistId) &&
          !reqJson.continuation &&
          reqJson.context &&
          reqJson.context.client &&
          reqJson.context.client.clientName === "WEB_REMIX";

        const webQueuePromise = shouldFetchWebQueue
          ? (async () => {
              try {
                const webBody = {
                  context: {
                    client: {
                      clientName: "WEB",
                      clientVersion: WEB_FALLBACK_CLIENT_VERSION,
                      hl: (reqJson.context.client && reqJson.context.client.hl) || "en",
                      gl: (reqJson.context.client && reqJson.context.client.gl) || "US",
                    },
                  },
                  playlistId: reqJson.playlistId,
                };
                if (reqJson.videoId) webBody.videoId = reqJson.videoId;
                const webHeaders = new Headers(reqHeaders || {});
                webHeaders.delete("content-encoding");
                webHeaders.delete("content-length");
                webHeaders.set("content-type", "application/json");
                webHeaders.set("X-YouTube-Client-Name", "1");
                webHeaders.set("X-YouTube-Client-Version", WEB_FALLBACK_CLIENT_VERSION);
                const wRes = await origFetch.call(window, url, {
                  method: "POST",
                  headers: webHeaders,
                  body: JSON.stringify(webBody),
                  credentials: "include",
                });
                if (!wRes || !wRes.ok) return null;
                return await wRes.json();
              } catch (_) {
                return null;
              }
            })()
          : null;

        const res = await origFetch.apply(this, arguments);
        if (!adblockEnabled && !isPlayerCall && !shouldFetchWebQueue) return res;

        try {
          const data = await res.clone().json();
          const ps = data && data.playabilityStatus;
          const vd = data && data.videoDetails;
          const shouldRetryAsWeb =
            isPlayerCall &&
            ps &&
            ps.status === "UNPLAYABLE" &&
            YTM_UNAVAILABLE_RE.test(ps.reason || "") &&
            vd &&
            typeof vd.title === "string" &&
            vd.title.length > 0 &&
            reqJson &&
            reqJson.context &&
            reqJson.context.client &&
            reqJson.context.client.clientName !== "WEB";

          if (shouldRetryAsWeb) {
            try {
              const retryBody = JSON.parse(JSON.stringify(reqJson));
              retryBody.context.client.clientName = "WEB";
              retryBody.context.client.clientVersion = WEB_FALLBACK_CLIENT_VERSION;
              const retryHeaders = new Headers(reqHeaders || {});
              retryHeaders.delete("content-encoding");
              retryHeaders.delete("content-length");
              retryHeaders.set("content-type", "application/json");
              retryHeaders.set("X-YouTube-Client-Name", "1");
              retryHeaders.set("X-YouTube-Client-Version", WEB_FALLBACK_CLIENT_VERSION);
              const retryRes = await origFetch.call(window, url, {
                method: "POST",
                headers: retryHeaders,
                body: JSON.stringify(retryBody),
                credentials: "include",
              });
              const retryData = await retryRes.clone().json();
              if (retryData && retryData.playabilityStatus && retryData.playabilityStatus.status === "OK") {
                pruneAds(retryData);
                const outHeaders = new Headers(retryRes.headers);
                outHeaders.delete("content-length");
                return new Response(JSON.stringify(retryData), {
                  status: retryRes.status,
                  statusText: retryRes.statusText,
                  headers: outHeaders,
                });
              }
            } catch (_) {}
          }

          let queueMerged = false;
          if (webQueuePromise) {
            const webData = await webQueuePromise;
            if (webData) {
              const mergedRes = mergeWebPlaylistIntoRemixQueue(
                data,
                webData,
                reqJson.playlistId,
                reqJson.videoId || ""
              );
              queueMerged = Boolean(mergedRes && mergedRes.changed);
            }
          }

          if (!adblockEnabled && !queueMerged) return res;
          pruneAds(data);
          const headers = new Headers(res.headers);
          headers.delete("content-length");
          return new Response(JSON.stringify(data), {
            status: res.status,
            statusText: res.statusText,
            headers,
          });
        } catch (_) {
          return res;
        }
      };
    }

    // 3. Fast-path JSON.parse hook for inline player payloads
    const origParse = JSON.parse;
    JSON.parse = function patchedJsonParse(text, reviver) {
      const parsed = origParse.call(this, text, reviver);
      if (
        adblockEnabled &&
        typeof text === "string" &&
        (text.indexOf('"adPlacements"') !== -1 || text.indexOf('"playerAds"') !== -1 || text.indexOf('"adSlots"') !== -1)
      ) {
        pruneAds(parsed);
      }
      return parsed;
    };

    // 3b. Non-music videos inside playlists.
    //     YouTube Music lists regular YouTube uploads (e.g. People & Blogs) in playlists but renders
    //     them greyed-out with no play endpoint, so they look dead. We stamp each such row with its
    //     video id (only readable from the main world via row.data) and make it playable through the
    //     same WEB-client fallback used for pasted non-music links.
    (function installNonMusicPlaylistRows() {
      var NM_VID = new RegExp("^[a-zA-Z0-9_-]{11}$");
      var NM_LID = new RegExp("^[a-zA-Z0-9_-]{2,64}$");
      var NM_ATTR = "data-ytm-desktop-vid";
      var NM_TITLE = "Not on YouTube Music \\u2014 click to play here";

      function isPlaylistPath() {
        var p = location.pathname || "";
        return p === "/playlist" || p.indexOf("/browse/VL") === 0;
      }

      function currentListId() {
        try {
          var l = new URLSearchParams(location.search).get("list");
          if (l && NM_LID.test(l)) return l;
        } catch (_) {}
        var p = location.pathname || "";
        if (p.indexOf("/browse/VL") === 0) {
          var id = p.slice("/browse/VL".length);
          if (NM_LID.test(id)) return id;
        }
        return null;
      }

      function ensureCss() {
        if (document.getElementById("ytm-desktop-nonmusic-css") || !document.head) return;
        var st = document.createElement("style");
        st.id = "ytm-desktop-nonmusic-css";
        st.textContent =
          "ytmusic-responsive-list-item-renderer[" + NM_ATTR + "][unplayable]{" +
          "opacity:1 !important;cursor:pointer;}" +
          "ytmusic-responsive-list-item-renderer[" + NM_ATTR + "][unplayable] .title," +
          "ytmusic-responsive-list-item-renderer[" + NM_ATTR + "][unplayable] .left-items{" +
          "opacity:1 !important;pointer-events:auto !important;cursor:pointer;}";
        document.head.appendChild(st);
      }

      function stampRows() {
        if (!isPlaylistPath()) return;
        ensureCss();
        var rows = document.querySelectorAll("ytmusic-playlist-shelf-renderer ytmusic-responsive-list-item-renderer");
        for (var i = 0; i < rows.length; i++) {
          var row = rows[i];
          var vid = null;
          if (row.hasAttribute("unplayable")) {
            try {
              var d = row.data;
              vid = d && d.playlistItemData && d.playlistItemData.videoId;
            } catch (_) {}
          }
          if (vid && NM_VID.test(vid)) {
            if (row.getAttribute(NM_ATTR) !== vid) row.setAttribute(NM_ATTR, vid);
            if (!row.hasAttribute("title")) row.setAttribute("title", NM_TITLE);
          } else if (row.hasAttribute(NM_ATTR)) {
            row.removeAttribute(NM_ATTR);
            if (row.getAttribute("title") === NM_TITLE) row.removeAttribute("title");
          }
        }
      }

      function rowFromEvent(ev) {
        var path = typeof ev.composedPath === "function" ? ev.composedPath() : [];
        var row = null;
        var blocked = false;
        var onPlayZone = false;
        for (var i = 0; i < path.length; i++) {
          var el = path[i];
          var tag = el && el.tagName;
          if (!tag) continue;
          if (tag === "YTMUSIC-MENU-RENDERER" || tag === "YTMUSIC-LIKE-BUTTON-RENDERER" || tag === "A") {
            blocked = true;
          }
          if (
            tag === "YTMUSIC-ITEM-THUMBNAIL-OVERLAY-RENDERER" ||
            tag === "YTMUSIC-PLAY-BUTTON-RENDERER" ||
            tag === "YTMUSIC-THUMBNAIL-RENDERER" ||
            (el.classList &&
              (el.classList.contains("left-items") ||
                el.classList.contains("title-column") ||
                el.classList.contains("title")))
          ) {
            onPlayZone = true;
          }
          if (tag === "YTMUSIC-RESPONSIVE-LIST-ITEM-RENDERER") {
            row = el;
            break;
          }
        }
        if (!row || blocked || !row.hasAttribute(NM_ATTR)) return null;
        return { row: row, onPlayZone: onPlayZone };
      }

      function playNonMusic(vid) {
        var list = currentListId();
        var target = "/watch?v=" + vid + (list ? "&list=" + encodeURIComponent(list) : "");
        try {
          var app = document.querySelector("ytmusic-app");
          if (app) {
            app.dispatchEvent(
              new CustomEvent("yt-navigate", {
                detail: { endpoint: { watchEndpoint: { videoId: vid, playlistId: list || undefined } } },
                bubbles: true,
                composed: true,
              })
            );
          }
        } catch (_) {}
        // If YouTube Music's router ignored the SPA navigation, fall back to a normal navigation.
        setTimeout(function () {
          var cur = null;
          try { cur = new URLSearchParams(location.search).get("v"); } catch (_) {}
          if (location.pathname !== "/watch" || cur !== vid) location.assign(target);
        }, 350);
      }

      function onRowActivate(ev, requirePlayZone) {
        var hit = rowFromEvent(ev);
        if (!hit) return;
        if (requirePlayZone && !hit.onPlayZone) return;
        var vid = hit.row.getAttribute(NM_ATTR);
        if (!vid || !NM_VID.test(vid)) return;
        ev.preventDefault();
        ev.stopPropagation();
        playNonMusic(vid);
      }

      document.addEventListener("click", function (ev) { onRowActivate(ev, true); }, true);
      document.addEventListener("dblclick", function (ev) { onRowActivate(ev, false); }, true);
      setInterval(stampRows, 1000);
    })();

    // 4. Strict opt-in, DRM/EME-aware 10-band Web Audio Equalizer
    let audioCtx = null;
    let preampNode = null;
    let bandNodes = [];
    let attachedVideo = null;
    let sawEncrypted = false;
    let emeFlagged = false;

    function reportEme(active) {
      if (emeFlagged === active) return;
      emeFlagged = active;
      window.postMessage({ source: "ytm-desktop-main", nonce: NONCE, type: "EME_STATE", active }, window.location.origin);
    }

    function getPrimaryVideo() {
      const preferred = document.querySelectorAll("#movie_player video, ytmusic-player video, video.html5-main-video");
      for (const v of preferred) {
        if (!v.paused && v.readyState > 0) return v;
      }
      for (const v of preferred) {
        if (v.currentSrc || v.readyState > 0) return v;
      }
      return preferred[0] || document.querySelector("video") || null;
    }

    function clampDb(v) {
      const n = Number(v);
      return Number.isFinite(n) ? Math.max(-12, Math.min(12, n)) : 0;
    }

    function applyEqParams() {
      if (!audioCtx || !preampNode || bandNodes.length !== EQ_FREQS.length) return;
      const on = Boolean(eqConfig && eqConfig.enabled);
      const preampDb = on ? clampDb(eqConfig.preamp) : 0;
      preampNode.gain.value = Math.pow(10, preampDb / 20);
      const bands = Array.isArray(eqConfig && eqConfig.bands) ? eqConfig.bands : [];
      for (let i = 0; i < bandNodes.length; i++) {
        bandNodes[i].gain.value = on ? clampDb(bands[i] ?? 0) : 0;
      }
      if (on && audioCtx.state === "suspended") {
        audioCtx.resume().catch(() => {});
      }
    }

    function checkEmeOnVideo(video) {
      if (!video) return;
      const attached = attachedVideo === video;
      const isEme = Boolean(attached && (Boolean(video.mediaKeys) || sawEncrypted));
      reportEme(isEme);
    }

    function ensureEqAttachedIfEnabled() {
      if (!eqConfig || !eqConfig.enabled) return;
      const video = getPrimaryVideo();
      if (!video) return;

      if (!video.__ytmDesktopEmeWatched) {
        video.__ytmDesktopEmeWatched = true;
        video.addEventListener("encrypted", () => {
          sawEncrypted = true;
          checkEmeOnVideo(video);
        });
        video.addEventListener("emptied", () => {
          sawEncrypted = false;
          checkEmeOnVideo(video);
        });
        video.addEventListener("playing", () => checkEmeOnVideo(video));
      }

      if (attachedVideo === video) {
        applyEqParams();
        checkEmeOnVideo(video);
        return;
      }
      if (video.__ytmDesktopWebAudioBound) {
        attachedVideo = video;
        applyEqParams();
        checkEmeOnVideo(video);
        return;
      }

      try {
        const AudioCtx = window.AudioContext || window.webkitAudioContext;
        if (!AudioCtx) return;
        if (audioCtx) {
          audioCtx.close().catch(() => {});
        }
        audioCtx = new AudioCtx();
        const source = audioCtx.createMediaElementSource(video);
        preampNode = audioCtx.createGain();
        bandNodes = EQ_FREQS.map((freq, idx) => {
          const f = audioCtx.createBiquadFilter();
          f.type = idx === 0 ? "lowshelf" : idx === EQ_FREQS.length - 1 ? "highshelf" : "peaking";
          f.frequency.value = freq;
          f.Q.value = 1.4;
          f.gain.value = 0;
          return f;
        });

        let prev = source;
        prev.connect(preampNode);
        prev = preampNode;
        for (const node of bandNodes) {
          prev.connect(node);
          prev = node;
        }
        prev.connect(audioCtx.destination);

        video.__ytmDesktopWebAudioBound = true;
        attachedVideo = video;
        sawEncrypted = Boolean(video.mediaKeys);
        applyEqParams();
        checkEmeOnVideo(video);
      } catch (_) {}
    }

    window.addEventListener("message", (ev) => {
      if (ev.source !== window || ev.origin !== window.location.origin) return;
      const msg = ev.data;
      if (!msg || msg.source !== "ytm-desktop-preload" || msg.nonce !== NONCE) return;
      if (msg.type === "CONFIG") {
        if (typeof msg.adblock === "boolean") adblockEnabled = msg.adblock;
        if (typeof msg.nonStop === "boolean") nonStopEnabled = msg.nonStop;
        if (typeof msg.addToTopOfPlaylist === "boolean") addToTopOfPlaylist = msg.addToTopOfPlaylist;
        if (msg.eq && typeof msg.eq === "object") {
          eqConfig = msg.eq;
          if (eqConfig.enabled) {
            ensureEqAttachedIfEnabled();
          } else {
            applyEqParams();
          }
        }
      }
    });

    // Keep EQ/EME synced even when YTM mounts or replaces the <video> element
    setInterval(() => {
      const pv = getPrimaryVideo();
      if (attachedVideo && (!document.contains(attachedVideo) || (pv && pv !== attachedVideo))) {
        attachedVideo = null;
        sawEncrypted = false;
        reportEme(false);
      }
      if (eqConfig && eqConfig.enabled && !attachedVideo) {
        ensureEqAttachedIfEnabled();
      } else if (attachedVideo) {
        checkEmeOnVideo(attachedVideo);
      }
    }, 1500);

    // YouTube NonStop preventive layer: refresh YouTube's internal idle timestamp (_lact)
    setInterval(() => {
      if (!nonStopEnabled) return;
      try {
        window._lact = Date.now();
      } catch (_) {}
    }, 25000);
  })();`;
}

module.exports = {
  buildMainWorldScript,
  mergeWebPlaylistIntoRemixQueue,
  patchEditPlaylistBodyForTopInsert,
};
