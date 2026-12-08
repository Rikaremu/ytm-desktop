"use strict";

const fs = require("node:fs");
const path = require("node:path");
const zlib = require("node:zlib");

const ROOT = path.resolve(__dirname, "..");
const ASSETS = path.join(ROOT, "assets");
const THUMBAR = path.join(ASSETS, "thumbar");

fs.mkdirSync(THUMBAR, { recursive: true });

// Minimal pure-Node CRC32 + RGBA PNG encoder
const CRC_TABLE = new Uint32Array(256);
for (let n = 0; n < 256; n++) {
  let c = n;
  for (let k = 0; k < 8; k++) {
    c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
  }
  CRC_TABLE[n] = c >>> 0;
}

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const typeBuf = Buffer.from(type, "ascii");
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32BE(data.length, 0);
  const crcInput = Buffer.concat([typeBuf, data]);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(crcInput), 0);
  return Buffer.concat([lenBuf, typeBuf, data, crcBuf]);
}

function encodePng(width, height, rgba) {
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (stride + 1)] = 0;
    rgba.copy(raw, y * (stride + 1) + 1, y * stride, (y + 1) * stride);
  }
  const idat = zlib.deflateSync(raw, { level: 9 });
  return Buffer.concat([
    sig,
    pngChunk("IHDR", ihdr),
    pngChunk("IDAT", idat),
    pngChunk("IEND", Buffer.alloc(0)),
  ]);
}

function encodeIco(pngEntries) {
  const count = pngEntries.length;
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2); // ICO
  header.writeUInt16LE(count, 4);

  const dirEntries = [];
  let offset = 6 + count * 16;
  for (const { size, png } of pngEntries) {
    const entry = Buffer.alloc(16);
    entry[0] = size >= 256 ? 0 : size;
    entry[1] = size >= 256 ? 0 : size;
    entry[2] = 0;
    entry[3] = 0;
    entry.writeUInt16LE(1, 4);
    entry.writeUInt16LE(32, 6);
    entry.writeUInt32LE(png.length, 8);
    entry.writeUInt32LE(offset, 12);
    dirEntries.push(entry);
    offset += png.length;
  }
  return Buffer.concat([header, ...dirEntries, ...pngEntries.map((e) => e.png)]);
}

function pointInTriangle(px, py, ax, ay, bx, by, cx, cy) {
  const v0x = cx - ax, v0y = cy - ay;
  const v1x = bx - ax, v1y = by - ay;
  const v2x = px - ax, v2y = py - ay;
  const dot00 = v0x * v0x + v0y * v0y;
  const dot01 = v0x * v1x + v0y * v1y;
  const dot02 = v0x * v2x + v0y * v2y;
  const dot11 = v1x * v1x + v1y * v1y;
  const dot12 = v1x * v2x + v1y * v2y;
  const inv = 1 / (dot00 * dot11 - dot01 * dot01);
  const u = (dot11 * dot02 - dot01 * dot12) * inv;
  const v = (dot00 * dot12 - dot01 * dot02) * inv;
  return u >= 0 && v >= 0 && u + v <= 1;
}

function renderAppIcon(size) {
  const rgba = Buffer.alloc(size * size * 4);
  const samples = 4; // 4x4 supersampling for crisp anti-aliased edges
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let rAcc = 0, gAcc = 0, bAcc = 0, aAcc = 0;
      for (let sy = 0; sy < samples; sy++) {
        for (let sx = 0; sx < samples; sx++) {
          const nx = ((x + (sx + 0.5) / samples) / size) * 2 - 1;
          const ny = ((y + (sy + 0.5) / samples) / size) * 2 - 1;
          const dist = Math.hypot(nx, ny);

          let r = 0, g = 0, b = 0, a = 0;
          if (dist <= 0.94) {
            // Deep obsidian base with subtle crimson radial sheen
            const t = Math.max(0, 1 - dist / 0.94);
            r = Math.round(18 + 20 * t);
            g = Math.round(16 + 8 * t);
            b = Math.round(18 + 10 * t);
            a = 255;

            // Outer glowing crimson ring
            if (dist >= 0.72 && dist <= 0.87) {
              const gMix = (ny + 1) * 0.5;
              r = Math.round(255 - 25 * gMix);
              g = Math.round(32 + 24 * gMix);
              b = Math.round(48 + 14 * gMix);
            }

            // Inner filled crimson badge
            if (dist <= 0.64) {
              const gMix = (ny + 0.64) / 1.28;
              r = Math.round(244 - 28 * gMix);
              g = Math.round(28 + 12 * gMix);
              b = Math.round(42 + 8 * gMix);
            }

            // Crisp white play triangle
            if (pointInTriangle(nx, ny, -0.20, -0.32, -0.20, 0.32, 0.36, 0.0)) {
              r = 255;
              g = 255;
              b = 255;
            }
          }
          rAcc += r * (a / 255);
          gAcc += g * (a / 255);
          bAcc += b * (a / 255);
          aAcc += a;
        }
      }
      const n = samples * samples;
      const alpha = Math.round(aAcc / n);
      const idx = (y * size + x) * 4;
      if (alpha > 0) {
        const aNorm = alpha / 255;
        rgba[idx] = Math.min(255, Math.round(rAcc / n / aNorm));
        rgba[idx + 1] = Math.min(255, Math.round(gAcc / n / aNorm));
        rgba[idx + 2] = Math.min(255, Math.round(bAcc / n / aNorm));
        rgba[idx + 3] = alpha;
      }
    }
  }
  return encodePng(size, size, rgba);
}

function renderGlyph(size, testFn, accent = false) {
  const rgba = Buffer.alloc(size * size * 4);
  const samples = 4;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let rAcc = 0, gAcc = 0, bAcc = 0, aAcc = 0;
      for (let sy = 0; sy < samples; sy++) {
        for (let sx = 0; sx < samples; sx++) {
          const nx = (x + (sx + 0.5) / samples) / size;
          const ny = (y + (sy + 0.5) / samples) / size;
          const dist = Math.hypot(nx - 0.5, ny - 0.5);
          let r = 0, g = 0, b = 0, a = 0;

          if (dist <= 0.48) {
            if (testFn(nx, ny)) {
              r = 255;
              g = 255;
              b = 255;
              a = 255;
            } else if (dist >= 0.43) {
              r = accent ? 255 : 88;
              g = accent ? 72 : 88;
              b = accent ? 72 : 96;
              a = 240;
            } else {
              r = accent ? 215 : 28;
              g = accent ? 32 : 28;
              b = accent ? 36 : 32;
              a = 238;
            }
          }
          rAcc += r * (a / 255);
          gAcc += g * (a / 255);
          bAcc += b * (a / 255);
          aAcc += a;
        }
      }
      const n = samples * samples;
      const alpha = Math.round(aAcc / n);
      const idx = (y * size + x) * 4;
      if (alpha > 0) {
        const aNorm = alpha / 255;
        rgba[idx] = Math.min(255, Math.round(rAcc / n / aNorm));
        rgba[idx + 1] = Math.min(255, Math.round(gAcc / n / aNorm));
        rgba[idx + 2] = Math.min(255, Math.round(bAcc / n / aNorm));
        rgba[idx + 3] = alpha;
      }
    }
  }
  return encodePng(size, size, rgba);
}

const icon256 = renderAppIcon(256);
fs.writeFileSync(path.join(ASSETS, "icon.png"), icon256);

const icoEntries = [16, 32, 48, 256].map((size) => ({
  size,
  png: size === 256 ? icon256 : renderAppIcon(size),
}));
fs.writeFileSync(path.join(ASSETS, "icon.ico"), encodeIco(icoEntries));

// Taskbar thumbnail hover buttons (32x32 high-contrast circular buttons visible on light & dark themes)
fs.writeFileSync(
  path.join(THUMBAR, "play.png"),
  renderGlyph(32, (x, y) => pointInTriangle(x, y, 0.37, 0.28, 0.37, 0.72, 0.72, 0.50), true)
);
fs.writeFileSync(
  path.join(THUMBAR, "pause.png"),
  renderGlyph(
    32,
    (x, y) =>
      y >= 0.29 &&
      y <= 0.71 &&
      ((x >= 0.33 && x <= 0.45) || (x >= 0.55 && x <= 0.67)),
    true
  )
);
fs.writeFileSync(
  path.join(THUMBAR, "prev.png"),
  renderGlyph(
    32,
    (x, y) =>
      (x >= 0.28 && x <= 0.36 && y >= 0.30 && y <= 0.70) ||
      pointInTriangle(x, y, 0.69, 0.30, 0.69, 0.70, 0.39, 0.50),
    false
  )
);
fs.writeFileSync(
  path.join(THUMBAR, "next.png"),
  renderGlyph(
    32,
    (x, y) =>
      (x >= 0.64 && x <= 0.72 && y >= 0.30 && y <= 0.70) ||
      pointInTriangle(x, y, 0.31, 0.30, 0.31, 0.70, 0.61, 0.50),
    false
  )
);

console.log("Generated assets/icon.png, assets/icon.ico, and assets/thumbar/*.png");
