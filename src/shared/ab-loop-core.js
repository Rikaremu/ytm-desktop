"use strict";

function round2(n) {
  return Math.round(n * 100) / 100;
}

function normalizeAbLoop(raw) {
  if (!raw || typeof raw !== "object") {
    return { a: null, b: null, active: false };
  }
  let a = Number.isFinite(Number(raw.a)) && raw.a !== null && Number(raw.a) >= 0 ? round2(Number(raw.a)) : null;
  let b = Number.isFinite(Number(raw.b)) && raw.b !== null && Number(raw.b) >= 0 ? round2(Number(raw.b)) : null;

  if (a !== null && b !== null) {
    if (Math.abs(b - a) < 0.5) {
      b = null;
    } else if (b < a) {
      const tmp = a;
      a = b;
      b = tmp;
    }
  }

  return {
    a,
    b,
    active: a !== null && b !== null && b > a,
  };
}

function shouldLoopBack(loop, currentTime, paused = false) {
  if (paused || !loop || !loop.active) return false;
  if (!Number.isFinite(currentTime) || !Number.isFinite(loop.a) || !Number.isFinite(loop.b)) {
    return false;
  }
  return currentTime >= loop.b;
}

module.exports = {
  normalizeAbLoop,
  shouldLoopBack,
};
