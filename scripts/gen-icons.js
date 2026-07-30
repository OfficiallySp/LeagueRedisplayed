#!/usr/bin/env node
/**
 * Generates app and tray icons as PNGs. No image dependencies.
 * Run with `npm run icons`.
 */
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const OUT = path.join(__dirname, '..', 'assets');

// ---------------------------------------------------------------- PNG encoding

const CRC_TABLE = (() => {
  const table = new Int32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c;
  }
  return table;
})();

function crc32(buf) {
  let c = -1;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ -1) >>> 0;
}

function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body), 0);
  return Buffer.concat([len, body, crc]);
}

/** Encodes RGBA bytes (size*size*4) as an 8-bit truecolor+alpha PNG. */
function encodePng(rgba, size) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // colour type: truecolour with alpha
  // 10..12 = deflate / adaptive filtering / no interlace, all zero

  const stride = size * 4;
  const raw = Buffer.alloc((stride + 1) * size);
  for (let y = 0; y < size; y++) {
    raw[y * (stride + 1)] = 0; // filter type: none
    rgba.copy(raw, y * (stride + 1) + 1, y * stride, y * stride + stride);
  }

  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

// ------------------------------------------------------------------- rendering

/** Signed distance to a rounded rectangle centred on the origin. */
function sdRoundedRect(x, y, halfW, halfH, r) {
  const qx = Math.abs(x) - (halfW - r);
  const qy = Math.abs(y) - (halfH - r);
  const ax = Math.max(qx, 0);
  const ay = Math.max(qy, 0);
  return Math.hypot(ax, ay) + Math.min(Math.max(qx, qy), 0) - r;
}

/** Signed distance to a rhombus (L1 ball), normalised to roughly-euclidean. */
function sdDiamond(x, y, r) {
  return (Math.abs(x) + Math.abs(y) - r) * Math.SQRT1_2;
}

const GOLD = [0xc8, 0xaa, 0x6e];
const GOLD_BRIGHT = [0xf0, 0xe6, 0xd2];
const NAVY_DEEP = [0x06, 0x10, 0x1f];
const NAVY_LIFT = [0x0d, 0x20, 0x38];

function over(dst, src, alpha) {
  // Straight-alpha source composited onto an opaque-or-not destination.
  const a = alpha + dst[3] * (1 - alpha);
  if (a <= 0) return [0, 0, 0, 0];
  return [
    (src[0] * alpha + dst[0] * dst[3] * (1 - alpha)) / a,
    (src[1] * alpha + dst[1] * dst[3] * (1 - alpha)) / a,
    (src[2] * alpha + dst[2] * dst[3] * (1 - alpha)) / a,
    a,
  ];
}

/**
 * Renders the mark at `size` px.
 * @param {number} size
 * @param {boolean} plate whether to draw the navy background plate
 */
function render(size, plate) {
  const rgba = Buffer.alloc(size * size * 4);
  const SS = 4; // supersampling factor per axis
  const c = size / 2;

  // Geometry as fractions of the icon box, so every size stays consistent.
  const plateHalf = size * 0.5;
  const plateRadius = size * 0.22;
  const ringOuter = size * (plate ? 0.345 : 0.44);
  const ringWidth = size * (plate ? 0.062 : 0.086);
  const coreRadius = size * (plate ? 0.125 : 0.155);

  for (let py = 0; py < size; py++) {
    for (let px = 0; px < size; px++) {
      let acc = [0, 0, 0, 0];

      for (let sy = 0; sy < SS; sy++) {
        for (let sx = 0; sx < SS; sx++) {
          const x = px + (sx + 0.5) / SS - c;
          const y = py + (sy + 0.5) / SS - c;
          let s = [0, 0, 0, 0];

          if (plate) {
            const d = sdRoundedRect(x, y, plateHalf, plateHalf, plateRadius);
            const cov = Math.min(Math.max(0.5 - d, 0), 1);
            if (cov > 0) {
              const t = Math.min(Math.max((y / size + 0.5), 0), 1);
              const bg = [
                NAVY_LIFT[0] + (NAVY_DEEP[0] - NAVY_LIFT[0]) * t,
                NAVY_LIFT[1] + (NAVY_DEEP[1] - NAVY_LIFT[1]) * t,
                NAVY_LIFT[2] + (NAVY_DEEP[2] - NAVY_LIFT[2]) * t,
              ];
              s = over(s, bg, cov);
            }
          }

          const dRing = Math.abs(sdDiamond(x, y, ringOuter)) - ringWidth / 2;
          const ringCov = Math.min(Math.max(0.5 - dRing, 0), 1);
          if (ringCov > 0) s = over(s, GOLD, ringCov);

          const dCore = sdDiamond(x, y, coreRadius);
          const coreCov = Math.min(Math.max(0.5 - dCore, 0), 1);
          if (coreCov > 0) s = over(s, GOLD_BRIGHT, coreCov);

          acc[0] += s[0] * s[3];
          acc[1] += s[1] * s[3];
          acc[2] += s[2] * s[3];
          acc[3] += s[3];
        }
      }

      const n = SS * SS;
      const a = acc[3] / n;
      const o = (py * size + px) * 4;
      if (a > 0) {
        rgba[o] = Math.round(Math.min(acc[0] / acc[3], 255));
        rgba[o + 1] = Math.round(Math.min(acc[1] / acc[3], 255));
        rgba[o + 2] = Math.round(Math.min(acc[2] / acc[3], 255));
      }
      rgba[o + 3] = Math.round(a * 255);
    }
  }

  return encodePng(rgba, size);
}

fs.mkdirSync(OUT, { recursive: true });

const targets = [
  ['icon.png', 512, true],
  ['tray.png', 16, false],
  ['tray@2x.png', 32, false],
  ['tray@3x.png', 48, false],
];

for (const [name, size, plate] of targets) {
  const file = path.join(OUT, name);
  fs.writeFileSync(file, render(size, plate));
  console.log(`wrote ${path.relative(process.cwd(), file)} (${size}x${size})`);
}
