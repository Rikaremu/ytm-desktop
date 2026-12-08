"use strict";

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

    let adblockEnabled = ${Boolean(initialAdblock)};
    let nonStopEnabled = true;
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
    const origFetch = window.fetch;
    if (typeof origFetch === "function") {
      window.fetch = async function patchedFetch(input, init) {
        const res = await origFetch.apply(this, arguments);
        if (!adblockEnabled) return res;
        const url = typeof input === "string" ? input : (input && input.url ? input.url : "");
        if (!PLAYER_URL_RE.test(url)) return res;
        try {
          const clone = res.clone();
          const data = await clone.json();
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

module.exports = { buildMainWorldScript };
