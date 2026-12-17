"use strict";

const EXP_POWER = 2.2;

function clampUnit(v) {
  const n = Number(v);
  if (!Number.isFinite(n)) return 0;
  return Math.max(0, Math.min(1, n));
}

function clampVolumeStep(stepPct) {
  const n = Number(stepPct);
  if (!Number.isFinite(n)) return 2;
  return Math.max(1, Math.min(10, Math.round(n)));
}

// Maps linear slider position [0..1] to perceptual output volume [0..1]
function applyVolumeCurve(linearVol, exponential) {
  const v = clampUnit(linearVol);
  if (!exponential) return v;
  if (v <= 0) return 0;
  if (v >= 1) return 1;
  return Math.pow(v, EXP_POWER);
}

// Recovers linear slider position [0..1] from an applied output volume [0..1]
function invertVolumeCurve(outputVol, exponential) {
  const v = clampUnit(outputVol);
  if (!exponential) return v;
  if (v <= 0) return 0;
  if (v >= 1) return 1;
  return Math.pow(v, 1 / EXP_POWER);
}

function stepLinearVolume(currentLinear, direction, stepPct = 2) {
  const dir = direction > 0 ? 1 : direction < 0 ? -1 : 0;
  if (dir === 0) return clampUnit(currentLinear);
  const delta = clampVolumeStep(stepPct) / 100;
  return Math.round(clampUnit(currentLinear + dir * delta) * 1000) / 1000;
}

module.exports = {
  EXP_POWER,
  clampUnit,
  clampVolumeStep,
  applyVolumeCurve,
  invertVolumeCurve,
  stepLinearVolume,
};
