'use strict';
// Genere les icones PNG de l'app (aucune dependance) : carre arrondi + egaliseur.
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const OUT = path.join(__dirname, '..', 'public', 'icons');

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const body = Buffer.concat([Buffer.from(type, 'latin1'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body), 0);
  return Buffer.concat([len, body, crc]);
}

function encodePng(width, height, rgba) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;   // bit depth
  ihdr[9] = 6;   // RGBA
  const raw = Buffer.alloc((width * 4 + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (width * 4 + 1)] = 0;
    rgba.copy(raw, y * (width * 4 + 1) + 1, y * width * 4, (y + 1) * width * 4);
  }
  const idat = zlib.deflateSync(raw, { level: 9 });
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', idat),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

// --- dessin ---
const ACCENT_A = [255, 176, 58];
const ACCENT_B = [255, 107, 53];
const INK = [23, 18, 10];

function roundRectSdf(x, y, cx, cy, hw, hh, r) {
  const qx = Math.abs(x - cx) - (hw - r);
  const qy = Math.abs(y - cy) - (hh - r);
  const ax = Math.max(qx, 0);
  const ay = Math.max(qy, 0);
  return Math.hypot(ax, ay) + Math.min(Math.max(qx, qy), 0) - r;
}

function roundBarSdf(x, y, cx, halfW, halfH, r) {
  return roundRectSdf(x, y, cx, 0.5, halfW, halfH, r);
}

function makeIcon(size, maskable) {
  const SS = 3; // supersampling
  const buf = Buffer.alloc(size * size * 4);
  const pad = maskable ? 0.14 : 0;      // zone de securite pour les icones maskables
  const radius = maskable ? 0.5 : 0.22; // maskable : plein carre (l'OS masque)
  const bars = [0.30, 0.52, 0.74, 0.52, 0.30];
  const barW = 0.052 * (1 - pad);

  for (let py = 0; py < size; py++) {
    for (let px = 0; px < size; px++) {
      let r = 0, g = 0, b = 0, a = 0;
      for (let sy = 0; sy < SS; sy++) {
        for (let sx = 0; sx < SS; sx++) {
          const x = (px + (sx + 0.5) / SS) / size;
          const y = (py + (sy + 0.5) / SS) / size;
          // fond
          const d = roundRectSdf(x, y, 0.5, 0.5, 0.5, 0.5, radius);
          const bgA = d <= 0 ? 1 : 0;
          if (!bgA) continue;
          const t = Math.min(1, Math.max(0, (x + y) / 2));
          let cr = ACCENT_A[0] + (ACCENT_B[0] - ACCENT_A[0]) * t;
          let cg = ACCENT_A[1] + (ACCENT_B[1] - ACCENT_A[1]) * t;
          let cb = ACCENT_A[2] + (ACCENT_B[2] - ACCENT_A[2]) * t;
          // barres de l'egaliseur
          const inner = pad / 2;
          const usable = 1 - pad;
          let onBar = false;
          for (let i = 0; i < bars.length; i++) {
            const cx = inner + usable * ((i + 0.5) / bars.length);
            const halfH = (bars[i] * usable) / 2;
            const bw = barW / 2;
            if (roundBarSdf(x, y, cx, bw, halfH, Math.min(bw, 0.02)) <= 0) { onBar = true; break; }
          }
          if (onBar) { cr = INK[0]; cg = INK[1]; cb = INK[2]; }
          r += cr; g += cg; b += cb; a += 255;
        }
      }
      const n = SS * SS;
      const alpha = a / n;
      const i = (py * size + px) * 4;
      if (alpha > 0) {
        buf[i] = Math.round(r / (a / 255));
        buf[i + 1] = Math.round(g / (a / 255));
        buf[i + 2] = Math.round(b / (a / 255));
      }
      buf[i + 3] = Math.round(alpha);
    }
  }
  return encodePng(size, size, buf);
}

fs.mkdirSync(OUT, { recursive: true });
const targets = [
  ['icon-192.png', 192, false],
  ['icon-512.png', 512, false],
  ['icon-maskable-512.png', 512, true],
  ['favicon-32.png', 32, false],
];
for (const [name, size, maskable] of targets) {
  const png = makeIcon(size, maskable);
  fs.writeFileSync(path.join(OUT, name), png);
  console.log('  ' + name + ' (' + Math.round(png.length / 1024) + ' Ko)');
}
console.log('Icones generees dans public/icons');
