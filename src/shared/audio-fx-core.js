"use strict";

const DEFAULT_AUDIO_FX = Object.freeze({
  preset: "off",
  boostPercent: 100, // 100..1000 (100 = unity / off)
  limiter: true,     // soft brickwall safety when boosting > 100%
  reverb: false,
  reverbRoom: 0.45,  // 0.1..1.0
  reverbWet: 0.28,   // 0.0..0.85
  deEsser: false,
  deEsserAmount: 6,  // 0..12 dB cut around 6.5 kHz
  compressor: false,
  compressorStrength: 0.5, // 0..1
  mono: false,
  stereoWidth: 1.0,  // 0..2 (1 = normal)
  skipSilence: false,
  skipSilenceThresholdDb: -50, // -65..-30 dB
  visualizer: false,
});

const AUDIO_FX_PRESETS = Object.freeze({
  off: {
    label: "Off (Bypass)",
    fx: { ...DEFAULT_AUDIO_FX },
  },
  loud_clean: {
    label: "Loud & Clear (200%)",
    fx: { ...DEFAULT_AUDIO_FX, boostPercent: 200, limiter: true, compressor: true, compressorStrength: 0.45 },
  },
  hall_reverb: {
    label: "Concert Hall Reverb",
    fx: { ...DEFAULT_AUDIO_FX, reverb: true, reverbRoom: 0.72, reverbWet: 0.34, stereoWidth: 1.25 },
  },
  night_mode: {
    label: "Late Night (Leveler)",
    fx: { ...DEFAULT_AUDIO_FX, compressor: true, compressorStrength: 0.75, deEsser: true, deEsserAmount: 5 },
  },
  bass_wide: {
    label: "Wide Studio",
    fx: { ...DEFAULT_AUDIO_FX, stereoWidth: 1.45, compressor: true, compressorStrength: 0.35, deEsser: true, deEsserAmount: 4 },
  },
});

function clampNum(v, min, max, fallback, decimals = 2) {
  const n = Number(v);
  if (!Number.isFinite(n)) return fallback;
  const c = Math.max(min, Math.min(max, n));
  const f = Math.pow(10, decimals);
  return Math.round(c * f) / f;
}

function normalizeAudioFx(raw) {
  const src = raw && typeof raw === "object" ? raw : {};
  const preset =
    typeof src.preset === "string" && (src.preset === "custom" || Object.prototype.hasOwnProperty.call(AUDIO_FX_PRESETS, src.preset))
      ? src.preset
      : DEFAULT_AUDIO_FX.preset;
  return {
    preset,
    boostPercent: clampNum(src.boostPercent, 100, 1000, DEFAULT_AUDIO_FX.boostPercent, 0),
    limiter: src.limiter === undefined ? DEFAULT_AUDIO_FX.limiter : Boolean(src.limiter),
    reverb: Boolean(src.reverb),
    reverbRoom: clampNum(src.reverbRoom, 0.1, 1.0, DEFAULT_AUDIO_FX.reverbRoom, 2),
    reverbWet: clampNum(src.reverbWet, 0, 0.85, DEFAULT_AUDIO_FX.reverbWet, 2),
    deEsser: Boolean(src.deEsser),
    deEsserAmount: clampNum(src.deEsserAmount, 0, 12, DEFAULT_AUDIO_FX.deEsserAmount, 1),
    compressor: Boolean(src.compressor),
    compressorStrength: clampNum(src.compressorStrength, 0, 1, DEFAULT_AUDIO_FX.compressorStrength, 2),
    mono: Boolean(src.mono),
    stereoWidth: clampNum(src.stereoWidth, 0, 2, DEFAULT_AUDIO_FX.stereoWidth, 2),
    skipSilence: Boolean(src.skipSilence),
    skipSilenceThresholdDb: clampNum(src.skipSilenceThresholdDb, -65, -30, DEFAULT_AUDIO_FX.skipSilenceThresholdDb, 0),
    visualizer: Boolean(src.visualizer),
  };
}

function hasActiveAudioFx(fx) {
  const n = normalizeAudioFx(fx);
  return Boolean(
    n.boostPercent > 100 ||
      n.reverb ||
      n.deEsser ||
      n.compressor ||
      n.mono ||
      Math.abs(n.stereoWidth - 1) > 0.02 ||
      n.skipSilence ||
      n.visualizer
  );
}

function hasAnyWebAudioFeatureEnabled(eq, fx) {
  return Boolean((eq && eq.enabled) || hasActiveAudioFx(fx));
}

module.exports = {
  DEFAULT_AUDIO_FX,
  AUDIO_FX_PRESETS,
  normalizeAudioFx,
  hasActiveAudioFx,
  hasAnyWebAudioFeatureEnabled,
};
