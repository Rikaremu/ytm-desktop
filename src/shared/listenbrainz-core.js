"use strict";

function shouldSubmitListenBrainz(state, playedSec) {
  if (!state || state.isLive || !state.title || !state.artist) return false;
  const dur = Number(state.duration) || 0;
  if (dur < 30) return false;
  const threshold = Math.min(240, dur / 2);
  return Number(playedSec) >= threshold;
}

function buildListenPayload(state, listenType, listenedAtSec) {
  const trackMetadata = {
    artist_name: String(state.artist || "").trim(),
    track_name: String(state.title || "").trim(),
    additional_info: {
      media_player: "YTM Desktop by Rika",
      submission_client: "YTM Desktop by Rika",
    },
  };
  if (state.duration && Number.isFinite(state.duration) && state.duration > 0) {
    trackMetadata.additional_info.duration_ms = Math.round(state.duration * 1000);
  }
  if (state.songUrl && typeof state.songUrl === "string") {
    trackMetadata.additional_info.origin_url = state.songUrl;
  }

  const entry = { track_metadata: trackMetadata };
  if (listenType === "single") {
    entry.listened_at = Math.floor(listenedAtSec || Date.now() / 1000);
  }
  return {
    listen_type: listenType,
    payload: [entry],
  };
}

module.exports = {
  shouldSubmitListenBrainz,
  buildListenPayload,
};
