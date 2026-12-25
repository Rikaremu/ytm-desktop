"use strict";

// Optional Live Audio Stream (WebRTC P2P Host Broadcaster) ported from ytm-rpc v1.5.1.
// Only activates when the host chooses Live Audio mode and receives RTC_ASSIGN from ytm_bridge.exe.

const RTC_HOST_ICE = {
  iceServers: [{ urls: ["stun:stun.cloudflare.com:3478", "stun:stun.l.google.com:19302"] }],
};
const MAX_HOST_PEERS = 8;
const MAX_PEER_ID_LEN = 32;
const MAX_SDP_LEN = 32768;
const MAX_CANDIDATE_LEN = 512;
const ILLEGAL_CTRL_RE = /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/;
const DISALLOWED_ICE_ADDR_RE = /\s(?:127\.\d{1,3}\.\d{1,3}\.\d{1,3}|0\.0\.0\.0|::1|::)\s+\d+\s+typ\s+/i;

function isValidPeerId(id) {
  return typeof id === "string" && id.length > 0 && id.length <= MAX_PEER_ID_LEN && !ILLEGAL_CTRL_RE.test(id);
}

function isSafeIceCandidate(cand) {
  if (!cand || typeof cand !== "object") return false;
  if (typeof cand.candidate !== "string" || cand.candidate.length > MAX_CANDIDATE_LEN) return false;
  if (ILLEGAL_CTRL_RE.test(cand.candidate)) return false;
  if (DISALLOWED_ICE_ADDR_RE.test(cand.candidate)) return false;
  if (cand.sdpMLineIndex !== undefined && cand.sdpMLineIndex !== null) {
    if (
      typeof cand.sdpMLineIndex !== "number" ||
      !Number.isInteger(cand.sdpMLineIndex) ||
      cand.sdpMLineIndex < 0 ||
      cand.sdpMLineIndex > 16
    ) {
      return false;
    }
  }
  return true;
}

function sanitizeRtcBitrate(val) {
  const n = Number(val);
  return n === 96 || n === 192 ? n : 128;
}

function enableHiFiOpus(sdp, bitrateBps) {
  if (!sdp || typeof sdp !== "string") return sdp;
  const m = sdp.match(/a=rtpmap:(\d+)\s+opus\/48000\/2/i);
  if (!m) return sdp;
  const pt = m[1];
  const bps = Number(bitrateBps) || 128000;
  const desired = [
    "stereo=1",
    "sprop-stereo=1",
    "maxaveragebitrate=" + bps,
    "usedtx=0",
    "cbr=0",
    "useinbandfec=1",
  ].join(";");
  const fmtpRe = new RegExp("a=fmtp:" + pt + "\\s+([^\\r\\n]+)");
  if (fmtpRe.test(sdp)) {
    return sdp.replace(fmtpRe, (_match, existing) => {
      const cleaned = existing
        .split(";")
        .map((p) => p.trim())
        .filter((p) => p && !/^(stereo|sprop-stereo|maxaveragebitrate|usedtx|cbr|useinbandfec)=/i.test(p))
        .join(";");
      return "a=fmtp:" + pt + " " + (cleaned ? cleaned + ";" : "") + desired;
    });
  }
  return sdp.replace(
    new RegExp("(a=rtpmap:" + pt + "\\s+opus\\/48000\\/2[^\\r\\n]*)"),
    "$1\r\na=fmtp:" + pt + " " + desired
  );
}

function createWebRtcHost({
  getPrimaryVideo,
  isHostAdShowing,
  sendToBridge,
  onAdEnded = null,
  initialBitrateKbps = 128,
  RTCPeerConnectionCtor = typeof RTCPeerConnection !== "undefined" ? RTCPeerConnection : null,
  RTCSessionDescriptionCtor = typeof RTCSessionDescription !== "undefined" ? RTCSessionDescription : null,
  RTCIceCandidateCtor = typeof RTCIceCandidate !== "undefined" ? RTCIceCandidate : null,
  MediaStreamCtor = typeof MediaStream !== "undefined" ? MediaStream : null,
} = {}) {
  const rtcHostPcs = new Map();
  let rtcBitrateKbps = sanitizeRtcBitrate(initialBitrateKbps);
  let rtcCapturedVideo = null;
  let rtcCapturedSrc = "";
  let rtcCapturedStream = null;
  let rtcSwappedForSrc = "";
  let rtcRefreshTimers = [];
  let rtcRefreshPendingForce = false;
  let rtcNeedsTrackSwap = false;
  let rtcSilenceTimer = null;
  let rtcSilenceInnerTimer = null;
  let watchdogGen = 0;
  let rtcAdMuted = false;
  let rtcAdStateSynced = false;
  let rtcAdUnmuteTimer = null;

  function applyHostTracksEnabled(enabled) {
    if (rtcCapturedStream && typeof rtcCapturedStream.getAudioTracks === "function") {
      for (const t of rtcCapturedStream.getAudioTracks()) {
        try {
          t.enabled = enabled;
        } catch (_) {}
      }
    }
    for (const pc of rtcHostPcs.values()) {
      try {
        if (typeof pc.getSenders === "function") {
          for (const s of pc.getSenders()) {
            if (s && s.track && s.track.kind === "audio") {
              s.track.enabled = enabled;
            }
          }
        }
      } catch (_) {}
    }
  }

  function applyHostSenderBitrate(pc) {
    if (!pc || typeof pc.getSenders !== "function") return;
    const maxBitrate = rtcBitrateKbps * 1000;
    for (const sender of pc.getSenders()) {
      if (!sender || !sender.track || sender.track.kind !== "audio" || typeof sender.getParameters !== "function") {
        continue;
      }
      try {
        const params = sender.getParameters() || {};
        if (!Array.isArray(params.encodings) || params.encodings.length === 0) {
          params.encodings = [{}];
        }
        params.encodings[0].maxBitrate = maxBitrate;
        Promise.resolve(sender.setParameters(params)).catch(() => {});
      } catch (_) {}
    }
  }

  function clearRtcRefreshTimers() {
    for (const id of rtcRefreshTimers) clearTimeout(id);
    rtcRefreshTimers = [];
    rtcRefreshPendingForce = false;
    watchdogGen += 1;
    if (rtcSilenceTimer) {
      clearTimeout(rtcSilenceTimer);
      rtcSilenceTimer = null;
    }
    if (rtcSilenceInnerTimer) {
      clearTimeout(rtcSilenceInnerTimer);
      rtcSilenceInnerTimer = null;
    }
  }

  function closeAll({ clearAdState = false } = {}) {
    clearRtcRefreshTimers();
    if (rtcAdUnmuteTimer) {
      clearTimeout(rtcAdUnmuteTimer);
      rtcAdUnmuteTimer = null;
    }
    const wasAd = rtcAdMuted;
    if (clearAdState) {
      rtcAdMuted = false;
      rtcAdStateSynced = false;
    }
    rtcNeedsTrackSwap = false;
    for (const pc of rtcHostPcs.values()) {
      try {
        pc.close();
      } catch (_) {}
    }
    rtcHostPcs.clear();
    rtcCapturedVideo = null;
    rtcCapturedSrc = "";
    rtcCapturedStream = null;
    rtcSwappedForSrc = "";
    if (clearAdState && wasAd && typeof sendToBridge === "function") {
      sendToBridge({ type: "HOST_AD_STATE", adPlaying: false });
    }
  }

  function pushTrackToHostPeers(track) {
    if (!track) return;
    try {
      if ("contentHint" in track) track.contentHint = "music";
    } catch (_) {}
    try {
      track.enabled = !rtcAdMuted;
    } catch (_) {}
    for (const pc of rtcHostPcs.values()) {
      if (pc._lastTrackId === track.id) continue;
      try {
        let sender = pc._audioSender || null;
        if (!sender && typeof pc.getSenders === "function") {
          const list = pc.getSenders();
          sender = list.find((s) => s.track && s.track.kind === "audio") || list[0] || null;
        }
        if (sender && typeof sender.replaceTrack === "function") {
          pc._audioSender = sender;
          pc._lastTrackId = track.id;
          Promise.resolve(sender.replaceTrack(track))
            .then(() => applyHostSenderBitrate(pc))
            .catch(() => {
              pc._lastTrackId = null;
            });
        }
      } catch (_) {}
    }
  }

  function scheduleSilenceWatchdog(attemptNum = 0) {
    watchdogGen += 1;
    const myGen = watchdogGen;
    if (rtcSilenceTimer) {
      clearTimeout(rtcSilenceTimer);
      rtcSilenceTimer = null;
    }
    if (rtcSilenceInnerTimer) {
      clearTimeout(rtcSilenceInnerTimer);
      rtcSilenceInnerTimer = null;
    }
    if (rtcHostPcs.size === 0 || rtcAdMuted || attemptNum >= 2) return;
    rtcSilenceTimer = setTimeout(() => {
      rtcSilenceTimer = null;
      if (myGen !== watchdogGen || rtcHostPcs.size === 0 || rtcAdMuted) return;
      const video = typeof getPrimaryVideo === "function" ? getPrimaryVideo() : null;
      if (!video || video.paused || video.muted || video.volume <= 0.01 || (video.currentTime || 0) < 1.5) {
        return;
      }
      const firstPc = rtcHostPcs.values().next().value;
      if (
        !firstPc ||
        typeof firstPc.getStats !== "function" ||
        (firstPc.iceConnectionState !== "connected" && firstPc.iceConnectionState !== "completed")
      ) {
        return;
      }
      const readStats = () =>
        firstPc
          .getStats()
          .then((report) => {
            let energy = null;
            let bytes = null;
            report.forEach((st) => {
              if (st.type === "media-source" && st.kind === "audio" && typeof st.totalAudioEnergy === "number") {
                energy = st.totalAudioEnergy;
              }
              if (
                st.type === "outbound-rtp" &&
                (st.kind === "audio" || st.mediaType === "audio") &&
                typeof st.bytesSent === "number"
              ) {
                bytes = st.bytesSent;
              }
            });
            return { energy, bytes };
          })
          .catch(() => null);

      readStats().then((s1) => {
        if (myGen !== watchdogGen || !s1 || s1.energy === null || rtcHostPcs.size === 0 || rtcAdMuted) return;
        rtcSilenceInnerTimer = setTimeout(() => {
          rtcSilenceInnerTimer = null;
          if (myGen !== watchdogGen || rtcHostPcs.size === 0 || rtcAdMuted) return;
          const v2 = typeof getPrimaryVideo === "function" ? getPrimaryVideo() : null;
          if (!v2 || v2.paused || v2.muted || v2.volume <= 0.01) return;
          readStats().then((s2) => {
            if (myGen !== watchdogGen || !s2 || s2.energy === null || rtcHostPcs.size === 0 || rtcAdMuted) return;
            const dEnergy = s2.energy - s1.energy;
            const dBytes = s1.bytes !== null && s2.bytes !== null ? s2.bytes - s1.bytes : 0;
            if (dEnergy < 0.000001 && (s1.bytes === null || dBytes < 1500)) {
              const res = getHostAudioStream(true);
              if (res && res.stream) {
                const t = res.stream.getAudioTracks()[0];
                if (t && t.readyState === "live") pushTrackToHostPeers(t);
              }
              scheduleSilenceWatchdog(attemptNum + 1);
            }
          });
        }, 1100);
      });
    }, 1800);
  }

  function scheduleHostAudioRefresh(forceRecapture = false, immediate = false) {
    if (rtcHostPcs.size === 0 || rtcAdMuted) return;
    if (!forceRecapture && rtcRefreshPendingForce) return;
    const effectiveForce = Boolean(forceRecapture || rtcRefreshPendingForce);
    clearRtcRefreshTimers();
    rtcRefreshPendingForce = effectiveForce;
    const runOnce = () => {
      rtcRefreshPendingForce = false;
      if (rtcHostPcs.size === 0 || rtcAdMuted) return;
      const res = getHostAudioStream(effectiveForce);
      if (res && res.stream) {
        const t = res.stream.getAudioTracks()[0];
        if (t && t.readyState === "live") {
          pushTrackToHostPeers(t);
        }
      }
      scheduleSilenceWatchdog(0);
    };
    rtcRefreshTimers.push(setTimeout(runOnce, immediate ? 120 : 1400));
  }

  function markTrackNeedsSwap(forceEvenIfSameSrc = false) {
    if (rtcHostPcs.size === 0 || rtcAdMuted) return;
    const v = typeof getPrimaryVideo === "function" ? getPrimaryVideo() : null;
    const curSrc = v ? v.currentSrc || v.src || "" : "";
    if (!forceEvenIfSameSrc && curSrc && curSrc === rtcSwappedForSrc && rtcCapturedStream) {
      return;
    }
    rtcNeedsTrackSwap = true;
    scheduleHostAudioRefresh(true, false);
  }

  function getHostAudioStream(forceRecapture = false) {
    const video = typeof getPrimaryVideo === "function" ? getPrimaryVideo() : null;
    if (!video) return { stream: null, error: "No active video element to capture audio from." };
    const curSrc = video.currentSrc || video.src || "";
    const sameSource = rtcCapturedVideo === video && rtcCapturedSrc === curSrc;
    if (
      !forceRecapture &&
      sameSource &&
      rtcCapturedStream &&
      rtcCapturedStream.getAudioTracks().some((t) => t.readyState === "live" && !t.muted)
    ) {
      return { stream: rtcCapturedStream, error: null };
    }
    try {
      let raw = null;
      if (typeof video.captureStream === "function") {
        raw = video.captureStream();
      } else if (typeof video.mozCaptureStream === "function") {
        raw = video.mozCaptureStream();
      } else {
        return { stream: null, error: "Renderer does not support media element audio capture." };
      }
      const audioTracks = raw.getAudioTracks();
      if (!audioTracks || audioTracks.length === 0) {
        return { stream: null, error: "No audio track available yet - start playing a track first." };
      }
      for (const tr of audioTracks) {
        try {
          if ("contentHint" in tr) tr.contentHint = "music";
        } catch (_) {}
      }
      const audioOnly = MediaStreamCtor ? new MediaStreamCtor(audioTracks) : raw;
      rtcCapturedVideo = video;
      rtcCapturedSrc = curSrc;
      rtcSwappedForSrc = curSrc;
      rtcCapturedStream = audioOnly;

      const primaryTrack = audioTracks[0];
      if (primaryTrack && typeof primaryTrack.addEventListener === "function") {
        primaryTrack.addEventListener(
          "ended",
          () => {
            if (rtcCapturedStream === audioOnly) {
              rtcCapturedStream = null;
              markTrackNeedsSwap();
            }
          },
          { once: true }
        );
        primaryTrack.addEventListener("mute", () => {
          if (rtcCapturedStream === audioOnly && rtcHostPcs.size > 0) {
            const pv = typeof getPrimaryVideo === "function" ? getPrimaryVideo() : null;
            if (pv && !pv.paused && pv.readyState >= 2) {
              markTrackNeedsSwap(true);
            }
          }
        });
      }
      if (typeof raw.addEventListener === "function") {
        raw.addEventListener("addtrack", (ev) => {
          if (rtcCapturedStream === audioOnly && ev && ev.track && ev.track.kind === "audio" && rtcHostPcs.size > 0) {
            markTrackNeedsSwap(true);
          }
        });
      }
      pushTrackToHostPeers(primaryTrack);
      return { stream: audioOnly, error: null };
    } catch (err) {
      return {
        stream: null,
        error: (err && err.message) || "Audio capture blocked (DRM or restricted media).",
      };
    }
  }

  function syncAdMute() {
    const adNow = Boolean(typeof isHostAdShowing === "function" && isHostAdShowing());
    if (!rtcAdStateSynced) {
      rtcAdStateSynced = true;
      rtcAdMuted = adNow;
      if (adNow) applyHostTracksEnabled(false);
      if (typeof sendToBridge === "function") {
        sendToBridge({ type: "HOST_AD_STATE", adPlaying: adNow });
      }
      return;
    }
    if (adNow === rtcAdMuted) {
      if (rtcAdMuted && rtcHostPcs.size > 0) applyHostTracksEnabled(false);
      return;
    }
    rtcAdMuted = adNow;
    if (rtcAdUnmuteTimer) {
      clearTimeout(rtcAdUnmuteTimer);
      rtcAdUnmuteTimer = null;
    }
    if (adNow) {
      applyHostTracksEnabled(false);
      if (typeof sendToBridge === "function") {
        sendToBridge({ type: "HOST_AD_STATE", adPlaying: true });
      }
    } else {
      if (typeof sendToBridge === "function") {
        sendToBridge({ type: "HOST_AD_STATE", adPlaying: false });
      }
      rtcAdUnmuteTimer = setTimeout(() => {
        rtcAdUnmuteTimer = null;
        if (rtcAdMuted) return;
        applyHostTracksEnabled(true);
        if (rtcHostPcs.size > 0) markTrackNeedsSwap(true);
        if (typeof onAdEnded === "function") onAdEnded();
      }, 150);
    }
  }

  function handleAssign(peerId) {
    if (!isValidPeerId(peerId) || !RTCPeerConnectionCtor) return;
    if (rtcHostPcs.has(peerId)) {
      try {
        rtcHostPcs.get(peerId).close();
      } catch (_) {}
      rtcHostPcs.delete(peerId);
    } else if (rtcHostPcs.size >= MAX_HOST_PEERS) {
      return;
    }
    const { stream, error } = getHostAudioStream(rtcHostPcs.size === 0);
    if (!stream) {
      if (typeof sendToBridge === "function") {
        sendToBridge({ type: "HOST_RTC_UNAVAILABLE", reason: error });
      }
      return;
    }
    const pc = new RTCPeerConnectionCtor(RTC_HOST_ICE);
    pc._remoteSet = false;
    pc._pendingIce = [];
    pc._audioSender = null;
    pc._lastTrackId = null;
    rtcHostPcs.set(peerId, pc);
    for (const track of stream.getAudioTracks()) {
      try {
        if ("contentHint" in track) track.contentHint = "music";
      } catch (_) {}
      try {
        track.enabled = !rtcAdMuted;
      } catch (_) {}
      try {
        const sender = pc.addTrack(track, stream);
        if (!pc._audioSender) {
          pc._audioSender = sender;
          pc._lastTrackId = track.id;
        }
      } catch (_) {}
    }
    applyHostSenderBitrate(pc);
    pc.onicecandidate = (ev) => {
      if (rtcHostPcs.get(peerId) !== pc) return;
      if (ev && ev.candidate && typeof sendToBridge === "function") {
        const cand = ev.candidate.toJSON
          ? ev.candidate.toJSON()
          : {
              candidate: ev.candidate.candidate,
              sdpMid: ev.candidate.sdpMid,
              sdpMLineIndex: ev.candidate.sdpMLineIndex,
            };
        sendToBridge({ type: "HOST_RTC_SIGNAL", to: peerId, signal: { candidate: cand } });
      }
    };
    pc.oniceconnectionstatechange = () => {
      if (pc.iceConnectionState === "connected" || pc.iceConnectionState === "completed") {
        scheduleSilenceWatchdog(0);
      } else if (pc.iceConnectionState === "failed" || pc.iceConnectionState === "closed") {
        if (rtcHostPcs.get(peerId) === pc) {
          try {
            pc.close();
          } catch (_) {}
          rtcHostPcs.delete(peerId);
          if (rtcHostPcs.size === 0) closeAll();
        }
      }
    };
    Promise.resolve(pc.createOffer({ offerToReceiveAudio: false, offerToReceiveVideo: false }))
      .then((offer) => {
        if (rtcHostPcs.get(peerId) !== pc) return null;
        return Promise.resolve(pc.setLocalDescription(offer)).then(() => offer);
      })
      .then((offer) => {
        if (!offer || rtcHostPcs.get(peerId) !== pc) return;
        const wireSdp = enableHiFiOpus(offer.sdp, rtcBitrateKbps * 1000);
        if (typeof sendToBridge === "function") {
          sendToBridge({
            type: "HOST_RTC_SIGNAL",
            to: peerId,
            signal: { sdp: { type: offer.type, sdp: wireSdp } },
          });
        }
      })
      .catch(() => {
        if (rtcHostPcs.get(peerId) === pc) {
          try {
            pc.close();
          } catch (_) {}
          rtcHostPcs.delete(peerId);
          if (rtcHostPcs.size === 0) closeAll();
        }
      });
  }

  function handleSignal(fromId, sig) {
    if (!isValidPeerId(fromId)) return;
    const pc = rtcHostPcs.get(fromId);
    if (!pc || !sig || typeof sig !== "object") return;
    if (sig.sdp && sig.sdp.type === "answer") {
      if (pc._remoteSet) return;
      if (
        typeof sig.sdp.sdp !== "string" ||
        sig.sdp.sdp.length === 0 ||
        sig.sdp.sdp.length > MAX_SDP_LEN ||
        !sig.sdp.sdp.startsWith("v=0") ||
        ILLEGAL_CTRL_RE.test(sig.sdp.sdp)
      ) {
        return;
      }
      const mungedAns = {
        type: "answer",
        sdp: enableHiFiOpus(sig.sdp.sdp, rtcBitrateKbps * 1000),
      };
      const wrapDesc = (d) => (RTCSessionDescriptionCtor ? new RTCSessionDescriptionCtor(d) : d);
      const wrapCand = (c) => (RTCIceCandidateCtor ? new RTCIceCandidateCtor(c) : c);
      Promise.resolve(pc.setRemoteDescription(wrapDesc(mungedAns)))
        .catch(() => pc.setRemoteDescription(wrapDesc(sig.sdp)))
        .then(() => {
          if (rtcHostPcs.get(fromId) !== pc) return;
          pc._remoteSet = true;
          applyHostSenderBitrate(pc);
          if (pc._pendingIce && pc._pendingIce.length) {
            const list = pc._pendingIce.splice(0, pc._pendingIce.length);
            for (const c of list) {
              Promise.resolve(pc.addIceCandidate(wrapCand(c))).catch(() => {});
            }
          }
        })
        .catch(() => {});
    } else if (sig.candidate) {
      if (!isSafeIceCandidate(sig.candidate)) return;
      const wrapCand = (c) => (RTCIceCandidateCtor ? new RTCIceCandidateCtor(c) : c);
      if (pc._remoteSet) {
        Promise.resolve(pc.addIceCandidate(wrapCand(sig.candidate))).catch(() => {});
      } else {
        if (!pc._pendingIce) pc._pendingIce = [];
        if (pc._pendingIce.length < 64) pc._pendingIce.push(sig.candidate);
      }
    }
  }

  function handleBridgeMessage(msg) {
    if (!msg || typeof msg !== "object") return;
    if (msg.type === "RTC_ASSIGN" && msg.role === "offerer" && msg.peerId) {
      handleAssign(msg.peerId);
    } else if (msg.type === "RTC_SIGNAL" && msg.from && msg.signal) {
      handleSignal(msg.from, msg.signal);
    } else if (msg.type === "RTC_PEER_LEFT" && msg.peerId) {
      const pc = rtcHostPcs.get(msg.peerId);
      if (pc) {
        try {
          pc.close();
        } catch (_) {}
        rtcHostPcs.delete(msg.peerId);
      }
      if (rtcHostPcs.size === 0) closeAll();
    } else if (msg.type === "RTC_RESET") {
      closeAll();
    }
  }

  function onVideoMediaEvent(video) {
    syncAdMute();
    if (!video || rtcHostPcs.size === 0 || rtcAdMuted) return;
    const curSrc = video.currentSrc || video.src || "";
    if (curSrc && curSrc !== rtcCapturedSrc) {
      markTrackNeedsSwap();
    }
  }

  function onVideoTimeUpdate(video) {
    syncAdMute();
    if (!video || rtcHostPcs.size === 0 || rtcAdMuted) return;
    const curSrc = video.currentSrc || video.src || "";
    if (curSrc && curSrc !== rtcCapturedSrc) {
      markTrackNeedsSwap();
    }
    if (rtcNeedsTrackSwap && !video.paused && video.readyState >= 3 && (video.currentTime || 0) >= 0.25) {
      rtcNeedsTrackSwap = false;
      scheduleHostAudioRefresh(true, true);
    }
  }

  function onVideoEmptied() {
    syncAdMute();
    if (rtcHostPcs.size > 0) {
      rtcNeedsTrackSwap = true;
    }
  }

  function setBitrate(kbps) {
    const next = sanitizeRtcBitrate(kbps);
    if (next === rtcBitrateKbps) return;
    rtcBitrateKbps = next;
    for (const pc of rtcHostPcs.values()) {
      applyHostSenderBitrate(pc);
    }
  }

  return {
    handleBridgeMessage,
    syncAdMute,
    markTrackNeedsSwap,
    onVideoMediaEvent,
    onVideoTimeUpdate,
    onVideoEmptied,
    setBitrate,
    closeAll,
    hasActivePeers: () => rtcHostPcs.size > 0,
    isAdMuted: () => rtcAdMuted,
    getBitrate: () => rtcBitrateKbps,
  };
}

module.exports = {
  RTC_HOST_ICE,
  sanitizeRtcBitrate,
  enableHiFiOpus,
  createWebRtcHost,
};
