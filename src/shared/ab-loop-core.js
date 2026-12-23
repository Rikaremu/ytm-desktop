"use strict";

function round3(n) {
  return Math.round(n * 1000) / 1000;
}

function parseTimestampInput(raw) {
  if (typeof raw === "number") {
    return Number.isFinite(raw) && raw >= 0 && raw <= 86400 ? round3(raw) : null;
  }
  if (typeof raw !== "string") return null;
  const s = raw.trim();
  if (!s) return null;

  // Plain seconds with optional decimals: "12", "12.345", "12.5s"
  const plain = s.match(/^(\d+(?:\.\d{1,3})?)\s*s?$/i);
  if (plain) {
    const val = Number(plain[1]);
    return Number.isFinite(val) && val >= 0 && val <= 86400 ? round3(val) : null;
  }

  // mm:ss(.mmm) or hh:mm:ss(.mmm)
  const parts = s.split(":");
  if (parts.length < 2 || parts.length > 3) return null;
  const secPart = parts[parts.length - 1];
  if (!/^\d{1,2}(?:\.\d{1,3})?$/.test(secPart)) return null;
  const sec = Number(secPart);
  if (sec >= 60) return null;

  let total = sec;
  if (parts.length === 2) {
    if (!/^\d{1,4}$/.test(parts[0])) return null;
    total += Number(parts[0]) * 60;
  } else {
    if (!/^\d{1,2}$/.test(parts[0]) || !/^\d{1,2}$/.test(parts[1])) return null;
    const mins = Number(parts[1]);
    if (mins >= 60) return null;
    total += Number(parts[0]) * 3600 + mins * 60;
  }
  return Number.isFinite(total) && total >= 0 && total <= 86400 ? round3(total) : null;
}

function formatTimestampMs(sec) {
  if (!Number.isFinite(sec) || sec < 0) return "0:00.000";
  const whole = Math.floor(sec);
  const ms = Math.round((sec - whole) * 1000);
  const carry = ms === 1000 ? 1 : 0;
  const finalWhole = whole + carry;
  const finalMs = carry ? 0 : ms;
  const h = Math.floor(finalWhole / 3600);
  const m = Math.floor((finalWhole % 3600) / 60);
  const s = finalWhole % 60;
  const msStr = String(finalMs).padStart(3, "0");
  if (h > 0) {
    return `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}.${msStr}`;
  }
  return `${m}:${String(s).padStart(2, "0")}.${msStr}`;
}

function normalizeAbLoop(raw) {
  if (!raw || typeof raw !== "object") {
    return { a: null, b: null, active: false };
  }
  let a =
    raw.a !== null && raw.a !== undefined && raw.a !== "" && Number.isFinite(Number(raw.a)) && Number(raw.a) >= 0
      ? round3(Number(raw.a))
      : null;
  let b =
    raw.b !== null && raw.b !== undefined && raw.b !== "" && Number.isFinite(Number(raw.b)) && Number(raw.b) >= 0
      ? round3(Number(raw.b))
      : null;

  if (a !== null && b !== null) {
    if (Math.abs(b - a) < 0.05) {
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
  parseTimestampInput,
  formatTimestampMs,
  normalizeAbLoop,
  shouldLoopBack,
};
