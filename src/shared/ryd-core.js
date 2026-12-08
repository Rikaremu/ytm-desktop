"use strict";

function formatCompactCount(raw) {
  const n = Number(raw);
  if (!Number.isFinite(n) || n < 0) return "";
  if (n < 1000) return String(Math.floor(n));
  const units = [
    { value: 1e9, suffix: "B" },
    { value: 1e6, suffix: "M" },
    { value: 1e3, suffix: "K" },
  ];
  for (const u of units) {
    if (n >= u.value) {
      const scaled = n / u.value;
      if (scaled >= 10) {
        return `${Math.floor(scaled)}${u.suffix}`;
      }
      const oneDec = Math.floor(scaled * 10) / 10;
      return `${Number.isInteger(oneDec) ? oneDec.toFixed(0) : oneDec.toFixed(1)}${u.suffix}`;
    }
  }
  return String(Math.floor(n));
}

module.exports = { formatCompactCount };
