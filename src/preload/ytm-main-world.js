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
    // Establish a private MessageChannel once at document_start so page scripts can never
    // steal NONCE or spoof CONFIG / EME_STATE / STREAM_INFO messages over window.postMessage.
    const __privChannel = new MessageChannel();
    const __privPort = __privChannel.port1;
    const __privPost = MessagePort.prototype.postMessage.bind(__privPort);
    __privPort.start();
    try {
      window.postMessage(
        { source: "ytm-desktop-main", nonce: NONCE, type: "PORT_INIT" },
        window.location.origin,
        [__privChannel.port2]
      );
    } catch (_) {}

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
    let audioFxConfig = {
      boostPercent: 100,
      limiter: true,
      reverb: false,
      reverbRoom: 0.45,
      reverbWet: 0.28,
      deEsser: false,
      deEsserAmount: 6,
      compressor: false,
      compressorStrength: 0.5,
      stereoWidth: 1,
      mono: false,
      skipSilence: false,
      skipSilenceThresholdDb: -50,
      visualizer: false,
    };
    let addonPrefsConfig = {
      captionsMode: "default",
      videoQuality: "auto",
    };

    function reportStreamInfo(playerData) {
      try {
        if (!playerData || typeof playerData !== "object") return;
        const vd = playerData.videoDetails || {};
        const sd = playerData.streamingData || {};
        const formats = Array.isArray(sd.adaptiveFormats)
          ? sd.adaptiveFormats
          : Array.isArray(sd.formats)
            ? sd.formats
            : [];
        let best = null;
        for (let i = 0; i < formats.length; i++) {
          const f = formats[i];
          if (!f || typeof f.mimeType !== "string" || f.mimeType.indexOf("audio/") !== 0) continue;
          const br = Number(f.bitrate || f.averageBitrate) || 0;
          const isOpus = f.mimeType.indexOf("opus") !== -1;
          if (!best || (isOpus && !best._isOpus) || (isOpus === best._isOpus && br > best._br)) {
            best = { f: f, _br: br, _isOpus: isOpus };
          }
        }
        if (!best) return;
        const fmt = best.f;
        const codecMatch = /codecs="([^"]+)"/i.exec(fmt.mimeType || "");
        const rawCodec = codecMatch ? codecMatch[1] : (fmt.mimeType || "").split(";")[0];
        const audioCfg = playerData.playerConfig && playerData.playerConfig.audioConfig;
        const loudness = audioCfg && Number.isFinite(Number(audioCfg.loudnessDb))
          ? Number(audioCfg.loudnessDb)
          : null;
        __privPost({
          type: "STREAM_INFO",
          info: {
            videoId: typeof vd.videoId === "string" ? vd.videoId : "",
            itag: Number(fmt.itag) || 0,
            codec: rawCodec,
            bitrateKbps: Math.round((Number(fmt.bitrate || fmt.averageBitrate) || 0) / 1000),
            sampleRate: Number(fmt.audioSampleRate) || 0,
            loudnessDb: loudness,
          },
        });
      } catch (_) {}
    }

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
                reportStreamInfo(retryData);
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

          if (isPlayerCall && data && data.streamingData) {
            reportStreamInfo(data);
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
          "opacity:1 !important;pointer-events:auto !important;cursor:pointer;}" +
          "ytmusic-responsive-list-item-renderer[" + NM_ATTR + "][unplayable] .left-items yt-icon.error," +
          "ytmusic-responsive-list-item-renderer[" + NM_ATTR + "][unplayable] yt-icon.error{" +
          "display:none !important;}" +
          "ytmusic-responsive-list-item-renderer[" + NM_ATTR + "][unplayable] ytmusic-thumbnail-renderer{" +
          "display:block !important;width:32px !important;height:32px !important;min-width:32px !important;min-height:32px !important;" +
          "opacity:1 !important;filter:none !important;position:relative !important;overflow:hidden !important;border-radius:2px !important;}" +
          "ytmusic-responsive-list-item-renderer[" + NM_ATTR + "][unplayable] ytmusic-thumbnail-renderer yt-img-shadow{" +
          "display:block !important;width:100% !important;height:100% !important;opacity:1 !important;filter:none !important;}" +
          "ytmusic-responsive-list-item-renderer[" + NM_ATTR + "][unplayable] yt-img-shadow img," +
          "ytmusic-responsive-list-item-renderer[" + NM_ATTR + "][unplayable] ytmusic-thumbnail-renderer img{" +
          "opacity:1 !important;filter:none !important;visibility:visible !important;display:block !important;object-fit:cover !important;width:100% !important;height:100% !important;}" +
          "ytmusic-responsive-list-item-renderer[" + NM_ATTR + "][unplayable] ytmusic-item-thumbnail-overlay-renderer yt-icon," +
          "ytmusic-responsive-list-item-renderer[" + NM_ATTR + "][unplayable] ytmusic-item-thumbnail-overlay-renderer .icon," +
          "ytmusic-responsive-list-item-renderer[" + NM_ATTR + "][unplayable] ytmusic-play-button-renderer{" +
          "opacity:0 !important;}" +
          "ytmusic-responsive-list-item-renderer[" + NM_ATTR + "][unplayable] ytmusic-thumbnail-renderer::after{" +
          "content:'\\25B6';position:absolute;inset:0;display:flex;align-items:center;justify-content:center;" +
          "background:rgba(0,0,0,0.48);color:#fff;font-size:13px;opacity:0;transition:opacity 0.14s ease;pointer-events:none;}" +
          "ytmusic-responsive-list-item-renderer[" + NM_ATTR + "][unplayable]:hover ytmusic-thumbnail-renderer::after{" +
          "opacity:1;}";
        document.head.appendChild(st);
      }

      function repairRowThumbnail(row, vid) {
        try {
          var expected = "https://i.ytimg.com/vi/" + vid + "/hqdefault.jpg";
          var errIcons = row.querySelectorAll(".left-items yt-icon.error, yt-icon.error");
          for (var e = 0; e < errIcons.length; e++) {
            errIcons[e].style.display = "none";
          }
          var thumb = row.querySelector("ytmusic-thumbnail-renderer");
          if (thumb) {
            thumb.removeAttribute("hidden");
            thumb.style.display = "block";
            thumb.style.width = "32px";
            thumb.style.height = "32px";
          }
          var imgs = row.querySelectorAll("ytmusic-thumbnail-renderer img, yt-img-shadow img, img#img");
          for (var i = 0; i < imgs.length; i++) {
            var img = imgs[i];
            var cur = (img.getAttribute("src") || "").trim();
            var bad =
              !cur ||
              cur.indexOf("data:image/gif") === 0 ||
              cur.indexOf("no_thumbnail") !== -1 ||
              cur.indexOf("unavailable") !== -1;
            if (bad && cur !== expected) {
              img.setAttribute("src", expected);
              img.removeAttribute("hidden");
            }
            if (img.parentElement && img.parentElement.hasAttribute("empty")) {
              img.parentElement.removeAttribute("empty");
            }
          }
        } catch (_) {}
      }

      function stampRows() {
        var rows = document.querySelectorAll("ytmusic-playlist-shelf-renderer ytmusic-responsive-list-item-renderer");
        if (rows.length === 0 && !isPlaylistPath()) return;
        ensureCss();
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
            repairRowThumbnail(row, vid);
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

    // 4. Strict opt-in, DRM/EME-aware 10-band Web Audio Equalizer + Audio FX Rack
    let audioCtx = null;
    let preampNode = null;
    let bandNodes = [];
    let deEsserNode = null;
    let matrixLL = null;
    let matrixLR = null;
    let matrixRL = null;
    let matrixRR = null;
    let reverbDryNode = null;
    let reverbWetNode = null;
    let reverbConvolver = null;
    let reverbRoomBucket = -1;
    let compressorNode = null;
    let boostGainNode = null;
    let limiterNode = null;
    let analyserNode = null;
    let attachedVideo = null;
    let sawEncrypted = false;
    let emeFlagged = false;
    let silenceSinceMs = 0;
    let lastSilenceSkipMs = 0;
    let silenceBuf = null;
    let visCanvas = null;
    let visCtx = null;
    let visFreqBuf = null;
    let visRafId = 0;

    function hasActiveAudioFxMain(fx) {
      if (!fx || typeof fx !== "object") return false;
      const boost = Number(fx.boostPercent);
      const width = Number(fx.stereoWidth);
      return Boolean(
        (Number.isFinite(boost) && boost > 100.5) ||
          fx.reverb ||
          fx.deEsser ||
          fx.compressor ||
          fx.mono ||
          (Number.isFinite(width) && Math.abs(width - 1) > 0.02) ||
          fx.skipSilence ||
          fx.visualizer
      );
    }

    function needsWebAudio() {
      return Boolean((eqConfig && eqConfig.enabled) || hasActiveAudioFxMain(audioFxConfig));
    }

    function reportEme(active) {
      if (emeFlagged === active) return;
      emeFlagged = active;
      try {
        __privPost({ type: "EME_STATE", active });
      } catch (_) {}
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

    function clampRange(v, lo, hi, fallback) {
      const n = Number(v);
      return Number.isFinite(n) ? Math.max(lo, Math.min(hi, n)) : fallback;
    }

    function buildReverbImpulse(ctx, roomSize) {
      const sr = ctx.sampleRate || 48000;
      const dur = 0.35 + clampRange(roomSize, 0.1, 1, 0.45) * 2.6;
      const len = Math.max(1024, Math.floor(sr * dur));
      const buf = ctx.createBuffer(2, len, sr);
      const decay = 1.6 + clampRange(roomSize, 0.1, 1, 0.45) * 2.4;
      for (let ch = 0; ch < 2; ch++) {
        const data = buf.getChannelData(ch);
        for (let i = 0; i < len; i++) {
          const env = Math.pow(1 - i / len, decay);
          data[i] = (Math.random() * 2 - 1) * env * 0.5;
        }
      }
      return buf;
    }

    function stopVisualizer() {
      if (visRafId) {
        cancelAnimationFrame(visRafId);
        visRafId = 0;
      }
      if (visCanvas && visCanvas.parentNode) {
        visCanvas.parentNode.removeChild(visCanvas);
      }
      visCanvas = null;
      visCtx = null;
    }

    function syncVisualizer() {
      const want = Boolean(audioFxConfig && audioFxConfig.visualizer && analyserNode);
      if (!want) {
        stopVisualizer();
        return;
      }
      if (!visCanvas && document.body) {
        visCanvas = document.createElement("canvas");
        visCanvas.id = "ytm-desktop-visualizer";
        visCanvas.style.position = "fixed";
        visCanvas.style.left = "0";
        visCanvas.style.right = "0";
        visCanvas.style.bottom = "72px";
        visCanvas.style.width = "100%";
        visCanvas.style.height = "46px";
        visCanvas.style.pointerEvents = "none";
        visCanvas.style.zIndex = "4";
        visCanvas.style.opacity = "0.75";
        document.body.appendChild(visCanvas);
        visCtx = visCanvas.getContext("2d");
      }
      if (!visRafId && visCanvas && visCtx) {
        if (!visFreqBuf || visFreqBuf.length !== analyserNode.frequencyBinCount) {
          visFreqBuf = new Uint8Array(analyserNode.frequencyBinCount);
        }
        const draw = () => {
          visRafId = 0;
          if (!visCanvas || !visCtx || !analyserNode || !(audioFxConfig && audioFxConfig.visualizer)) {
            stopVisualizer();
            return;
          }
          if (!document.hidden && attachedVideo && !attachedVideo.paused) {
            const w = visCanvas.clientWidth || window.innerWidth || 800;
            const h = 46;
            if (visCanvas.width !== w || visCanvas.height !== h) {
              visCanvas.width = w;
              visCanvas.height = h;
            }
            analyserNode.getByteFrequencyData(visFreqBuf);
            visCtx.clearRect(0, 0, w, h);
            const bars = Math.min(48, visFreqBuf.length);
            const gap = 3;
            const barW = Math.max(2, (w - gap * (bars + 1)) / bars);
            const grad = visCtx.createLinearGradient(0, h, 0, 0);
            grad.addColorStop(0, "rgba(255, 68, 88, 0.35)");
            grad.addColorStop(1, "rgba(255, 110, 128, 0.9)");
            visCtx.fillStyle = grad;
            for (let i = 0; i < bars; i++) {
              const mag = visFreqBuf[i] / 255;
              const bh = Math.max(2, mag * (h - 4));
              const x = gap + i * (barW + gap);
              visCtx.fillRect(x, h - bh, barW, bh);
            }
          }
          visRafId = requestAnimationFrame(draw);
        };
        visRafId = requestAnimationFrame(draw);
      }
    }

    function applyEqParams() {
      if (!audioCtx || !preampNode || bandNodes.length !== EQ_FREQS.length) return;
      const eqOn = Boolean(eqConfig && eqConfig.enabled);
      const preampDb = eqOn ? clampDb(eqConfig.preamp) : 0;
      preampNode.gain.value = Math.pow(10, preampDb / 20);
      const bands = Array.isArray(eqConfig && eqConfig.bands) ? eqConfig.bands : [];
      for (let i = 0; i < bandNodes.length; i++) {
        bandNodes[i].gain.value = eqOn ? clampDb(bands[i] ?? 0) : 0;
      }

      const fx = audioFxConfig || {};
      if (deEsserNode) {
        deEsserNode.gain.value = fx.deEsser ? -clampRange(fx.deEsserAmount, 0, 12, 6) : 0;
      }
      if (matrixLL && matrixLR && matrixRL && matrixRR) {
        const w = fx.mono ? 0 : clampRange(fx.stereoWidth, 0, 2, 1);
        const same = (1 + w) / 2;
        const cross = (1 - w) / 2;
        matrixLL.gain.value = same;
        matrixRR.gain.value = same;
        matrixLR.gain.value = cross;
        matrixRL.gain.value = cross;
      }
      if (reverbDryNode && reverbWetNode && reverbConvolver) {
        if (fx.reverb) {
          const wet = clampRange(fx.reverbWet, 0, 0.85, 0.28);
          const room = clampRange(fx.reverbRoom, 0.1, 1, 0.45);
          const bucket = Math.round(room * 20);
          if (bucket !== reverbRoomBucket) {
            reverbRoomBucket = bucket;
            try {
              reverbConvolver.buffer = buildReverbImpulse(audioCtx, room);
            } catch (_) {}
          }
          reverbDryNode.gain.value = 1 - wet * 0.45;
          reverbWetNode.gain.value = wet;
        } else {
          reverbDryNode.gain.value = 1;
          reverbWetNode.gain.value = 0;
        }
      }
      if (compressorNode) {
        if (fx.compressor) {
          const str = clampRange(fx.compressorStrength, 0, 1, 0.5);
          compressorNode.threshold.value = -10 - str * 28;
          compressorNode.knee.value = 18;
          compressorNode.ratio.value = 2 + str * 10;
          compressorNode.attack.value = 0.008;
          compressorNode.release.value = 0.18;
        } else {
          compressorNode.threshold.value = 0;
          compressorNode.knee.value = 0;
          compressorNode.ratio.value = 1;
        }
      }
      const boostPct = clampRange(fx.boostPercent, 100, 1000, 100);
      if (boostGainNode) {
        boostGainNode.gain.value = boostPct / 100;
      }
      if (limiterNode) {
        if (fx.limiter !== false && boostPct > 100) {
          limiterNode.threshold.value = -1;
          limiterNode.knee.value = 2;
          limiterNode.ratio.value = 20;
          limiterNode.attack.value = 0.002;
          limiterNode.release.value = 0.08;
        } else {
          limiterNode.threshold.value = 0;
          limiterNode.knee.value = 0;
          limiterNode.ratio.value = 1;
        }
      }

      if (needsWebAudio() && audioCtx.state === "suspended") {
        audioCtx.resume().catch(() => {});
      }
      syncVisualizer();
    }

    function checkEmeOnVideo(video) {
      if (!video) return;
      const attached = attachedVideo === video;
      const isEme = Boolean(attached && (Boolean(video.mediaKeys) || sawEncrypted));
      reportEme(isEme);
    }

    function ensureEqAttachedIfEnabled() {
      if (!needsWebAudio()) return;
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
        deEsserNode = audioCtx.createBiquadFilter();
        deEsserNode.type = "peaking";
        deEsserNode.frequency.value = 6500;
        deEsserNode.Q.value = 2.2;
        deEsserNode.gain.value = 0;

        // Stereo Width / Mono matrix
        const splitter = audioCtx.createChannelSplitter(2);
        const merger = audioCtx.createChannelMerger(2);
        matrixLL = audioCtx.createGain();
        matrixLR = audioCtx.createGain();
        matrixRL = audioCtx.createGain();
        matrixRR = audioCtx.createGain();
        splitter.connect(matrixLL, 0);
        splitter.connect(matrixRL, 0);
        splitter.connect(matrixLR, 1);
        splitter.connect(matrixRR, 1);
        matrixLL.connect(merger, 0, 0);
        matrixLR.connect(merger, 0, 0);
        matrixRL.connect(merger, 0, 1);
        matrixRR.connect(merger, 0, 1);

        // Parallel Reverb (dry + convolver wet)
        reverbDryNode = audioCtx.createGain();
        reverbWetNode = audioCtx.createGain();
        reverbConvolver = audioCtx.createConvolver();
        reverbRoomBucket = -1;

        compressorNode = audioCtx.createDynamicsCompressor();
        boostGainNode = audioCtx.createGain();
        limiterNode = audioCtx.createDynamicsCompressor();
        analyserNode = audioCtx.createAnalyser();
        analyserNode.fftSize = 128;
        analyserNode.smoothingTimeConstant = 0.78;

        let prev = source;
        prev.connect(preampNode);
        prev = preampNode;
        for (const node of bandNodes) {
          prev.connect(node);
          prev = node;
        }
        prev.connect(deEsserNode);
        deEsserNode.connect(splitter);
        merger.connect(reverbDryNode);
        merger.connect(reverbConvolver);
        reverbConvolver.connect(reverbWetNode);
        reverbDryNode.connect(compressorNode);
        reverbWetNode.connect(compressorNode);
        compressorNode.connect(boostGainNode);
        boostGainNode.connect(limiterNode);
        limiterNode.connect(analyserNode);
        analyserNode.connect(audioCtx.destination);

        video.__ytmDesktopWebAudioBound = true;
        attachedVideo = video;
        sawEncrypted = Boolean(video.mediaKeys);
        applyEqParams();
        checkEmeOnVideo(video);
      } catch (_) {}
    }

    // Skip Dead Silence (runs only when audioFxConfig.skipSilence is enabled and graph is attached)
    setInterval(() => {
      if (
        !audioFxConfig ||
        !audioFxConfig.skipSilence ||
        !analyserNode ||
        !attachedVideo ||
        emeFlagged ||
        sawEncrypted ||
        attachedVideo.mediaKeys
      ) {
        silenceSinceMs = 0;
        return;
      }
      if (attachedVideo.paused || !Number.isFinite(attachedVideo.duration) || attachedVideo.duration < 8) {
        silenceSinceMs = 0;
        return;
      }
      if (!silenceBuf || silenceBuf.length !== analyserNode.fftSize) {
        silenceBuf = new Float32Array(analyserNode.fftSize);
      }
      analyserNode.getFloatTimeDomainData(silenceBuf);
      let sum = 0;
      for (let i = 0; i < silenceBuf.length; i++) {
        sum += silenceBuf[i] * silenceBuf[i];
      }
      const rms = Math.sqrt(sum / silenceBuf.length);
      const db = rms > 1e-6 ? 20 * Math.log10(rms) : -120;
      const thresh = clampRange(audioFxConfig.skipSilenceThresholdDb, -70, -20, -48);
      const tNow = Date.now();
      if (db < thresh) {
        if (!silenceSinceMs) silenceSinceMs = tNow;
        if (tNow - silenceSinceMs >= 1300 && tNow - lastSilenceSkipMs >= 350) {
          const nextTime = Math.min(attachedVideo.duration - 0.5, attachedVideo.currentTime + 0.5);
          if (nextTime > attachedVideo.currentTime + 0.1) {
            attachedVideo.currentTime = nextTime;
            lastSilenceSkipMs = tNow;
          }
        }
      } else {
        silenceSinceMs = 0;
      }
    }, 140);

    // Captions Selector & Video Quality Lock
    let lastAppliedPrefsSig = "";
    function applyPlayerAddonPrefs() {
      const capMode = (addonPrefsConfig && addonPrefsConfig.captionsMode) || "default";
      const qual = (addonPrefsConfig && addonPrefsConfig.videoQuality) || "auto";
      if (capMode === "default" && qual === "auto") return;
      const player = document.getElementById("movie_player");
      if (!player) return;
      let vid = "";
      try {
        const vd = typeof player.getVideoData === "function" ? player.getVideoData() : null;
        vid = (vd && vd.video_id) || "";
      } catch (_) {}
      const sig = vid + "|" + capMode + "|" + qual;
      if (sig === lastAppliedPrefsSig) return;
      lastAppliedPrefsSig = sig;
      try {
        if (capMode === "off") {
          if (typeof player.unloadModule === "function") player.unloadModule("captions");
          if (typeof player.setOption === "function") player.setOption("captions", "track", {});
        } else if (capMode !== "default") {
          if (typeof player.loadModule === "function") player.loadModule("captions");
          if (typeof player.setOption === "function") {
            player.setOption("captions", "track", { languageCode: capMode });
          }
        }
      } catch (_) {}
      try {
        if (qual !== "auto") {
          if (typeof player.setPlaybackQualityRange === "function") {
            player.setPlaybackQualityRange(qual, qual);
          }
          if (typeof player.setPlaybackQuality === "function") {
            player.setPlaybackQuality(qual);
          }
        }
      } catch (_) {}
    }

    __privPort.onmessage = (ev) => {
      const msg = ev && ev.data;
      if (!msg || typeof msg !== "object") return;
      if (msg.type === "CONFIG") {
        if (typeof msg.adblock === "boolean") adblockEnabled = msg.adblock;
        if (typeof msg.nonStop === "boolean") nonStopEnabled = msg.nonStop;
        if (typeof msg.addToTopOfPlaylist === "boolean") addToTopOfPlaylist = msg.addToTopOfPlaylist;
        if (msg.eq && typeof msg.eq === "object") {
          eqConfig = msg.eq;
        }
        if (msg.audioFx && typeof msg.audioFx === "object") {
          audioFxConfig = Object.assign({}, audioFxConfig, msg.audioFx);
        }
        if (msg.addonPrefs && typeof msg.addonPrefs === "object") {
          addonPrefsConfig = Object.assign({}, addonPrefsConfig, msg.addonPrefs);
          lastAppliedPrefsSig = "";
          applyPlayerAddonPrefs();
        }
        if (needsWebAudio()) {
          ensureEqAttachedIfEnabled();
        } else {
          applyEqParams();
        }
      }
    };

    // Keep EQ/FX/EME/Prefs synced even when YTM mounts or replaces the <video> element
    setInterval(() => {
      const pv = getPrimaryVideo();
      if (attachedVideo && (!document.contains(attachedVideo) || (pv && pv !== attachedVideo))) {
        attachedVideo = null;
        sawEncrypted = false;
        reportEme(false);
      }
      if (needsWebAudio() && !attachedVideo) {
        ensureEqAttachedIfEnabled();
      } else if (attachedVideo) {
        checkEmeOnVideo(attachedVideo);
      }
      applyPlayerAddonPrefs();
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
