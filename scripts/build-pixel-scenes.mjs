#!/usr/bin/env node
/**
 * build-pixel-scenes.mjs — Pass 10 Deterministic Indexed PNG-8 Pixel Scenery,
 * Animated Props Atlas & 9-Slice Pixel Chrome Generator + Automated Audit.
 *
 * Spec authority:
 *   - docs/revision/ASSETS_V2_MANIFEST.md (§3, §4, §5)
 *   - docs/revision/DESIGN_V2.md (§1, §2)
 *   - docs/revision/HOVER_AND_CHROME_SPEC.md (§2, §3)
 *
 * Zero external dependencies — pure Node.js (fs, path, zlib).
 */

import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ARISIUM_ROOT = path.resolve(__dirname, '..');
const REPO_ROOT = path.resolve(ARISIUM_ROOT, '..');

const OUT_SCENES = path.join(ARISIUM_ROOT, 'public', 'scenes');
const OUT_UI = path.join(ARISIUM_ROOT, 'public', 'ui');
const OUT_PREVIEWS = path.join(REPO_ROOT, 'docs', 'revision', 'previews');

fs.mkdirSync(OUT_SCENES, { recursive: true });
fs.mkdirSync(OUT_UI, { recursive: true });
fs.mkdirSync(OUT_PREVIEWS, { recursive: true });

// ---------------------------------------------------------------------------
// 1. Minimal Indexed PNG-8 (+ RGBA Fallback for Preview) Encoder
// ---------------------------------------------------------------------------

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

function makeChunk(type, data) {
  const len = data.length;
  const out = Buffer.alloc(len + 12);
  out.writeUInt32BE(len, 0);
  out.write(type, 4, 4, 'ascii');
  data.copy(out, 8);
  const crc = crc32(out.subarray(4, 8 + len));
  out.writeUInt32BE(crc, 8 + len);
  return out;
}

const PNG_SIG = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

function filterScanlines(raw, width, height, bpp, mode) {
  const stride = width * bpp;
  const out = Buffer.alloc((stride + 1) * height);

  const paeth = (a, b, c) => {
    const p = a + b - c;
    const pa = Math.abs(p - a);
    const pb = Math.abs(p - b);
    const pc = Math.abs(p - c);
    if (pa <= pb && pa <= pc) return a;
    if (pb <= pc) return b;
    return c;
  };

  for (let y = 0; y < height; y++) {
    const rowOff = y * stride;
    const prevOff = (y - 1) * stride;
    let bestFilter = mode;
    let bestRow = null;

    const candidates = mode === 'auto' ? [0, 1, 2, 4] : [mode];
    let bestScore = Infinity;

    for (const f of candidates) {
      const tmp = Buffer.alloc(stride);
      let score = 0;
      for (let x = 0; x < stride; x++) {
        const cur = raw[rowOff + x];
        const a = x >= bpp ? raw[rowOff + x - bpp] : 0;
        const b = y > 0 ? raw[prevOff + x] : 0;
        const c = (x >= bpp && y > 0) ? raw[prevOff + x - bpp] : 0;
        let val;
        if (f === 0) val = cur;
        else if (f === 1) val = (cur - a) & 0xff;
        else if (f === 2) val = (cur - b) & 0xff;
        else val = (cur - paeth(a, b, c)) & 0xff;
        tmp[x] = val;
        score += val < 128 ? val : 256 - val;
      }
      if (score < bestScore) {
        bestScore = score;
        bestFilter = f;
        bestRow = tmp;
      }
    }

    const outOff = y * (stride + 1);
    out[outOff] = bestFilter;
    bestRow.copy(out, outOff + 1);
  }
  return out;
}

function encodeBestIDAT(raw, width, height, bpp) {
  let best = null;
  for (const mode of [0, 1, 2, 'auto']) {
    const filtered = filterScanlines(raw, width, height, bpp, mode);
    const compressed = zlib.deflateSync(filtered, { level: 9 });
    if (!best || compressed.length < best.length) {
      best = compressed;
    }
  }
  return best;
}

/**
 * Encode an RGBA canvas into a true Indexed PNG-8 (colorType=3, PLTE + optional tRNS).
 * Throws if unique colors exceed 256.
 */
function encodeIndexedPNG8(canvas) {
  const { width, height, data } = canvas;
  const colorMap = new Map();
  const colors = [];

  for (let i = 0; i < data.length; i += 4) {
    let r = data[i];
    let g = data[i + 1];
    let b = data[i + 2];
    const a = data[i + 3];
    if (a === 0) {
      r = 0; g = 0; b = 0; // canonical transparent key
    }
    const key = ((a << 24) | (r << 16) | (g << 8) | b) >>> 0;
    if (!colorMap.has(key)) {
      colorMap.set(key, colors.length);
      colors.push({ r, g, b, a, key });
    }
  }

  if (colors.length > 256) {
    throw new Error(`Indexed PNG-8 overflow: ${colors.length} unique colors (> 256)`);
  }

  // Sort: transparent & semi-transparent first so tRNS stays minimal
  colors.sort((x, y) => {
    if (x.a !== y.a) return x.a - y.a;
    if (x.r !== y.r) return x.r - y.r;
    if (x.g !== y.g) return x.g - y.g;
    return x.b - y.b;
  });

  const indexOf = new Map();
  colors.forEach((c, idx) => indexOf.set(c.key, idx));

  const indices = Buffer.alloc(width * height);
  for (let p = 0, i = 0; i < data.length; p++, i += 4) {
    const a = data[i + 3];
    const r = a === 0 ? 0 : data[i];
    const g = a === 0 ? 0 : data[i + 1];
    const b = a === 0 ? 0 : data[i + 2];
    const key = ((a << 24) | (r << 16) | (g << 8) | b) >>> 0;
    indices[p] = indexOf.get(key);
  }

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 3; // indexed color
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const plte = Buffer.alloc(colors.length * 3);
  let lastAlphaIdx = -1;
  for (let i = 0; i < colors.length; i++) {
    plte[i * 3] = colors[i].r;
    plte[i * 3 + 1] = colors[i].g;
    plte[i * 3 + 2] = colors[i].b;
    if (colors[i].a < 255) lastAlphaIdx = i;
  }

  const chunks = [PNG_SIG, makeChunk('IHDR', ihdr), makeChunk('PLTE', plte)];
  if (lastAlphaIdx >= 0) {
    const trns = Buffer.alloc(lastAlphaIdx + 1);
    for (let i = 0; i <= lastAlphaIdx; i++) trns[i] = colors[i].a;
    chunks.push(makeChunk('tRNS', trns));
  }

  const idat = encodeBestIDAT(indices, width, height, 1);
  chunks.push(makeChunk('IDAT', idat), makeChunk('IEND', Buffer.alloc(0)));

  return {
    buffer: Buffer.concat(chunks),
    paletteCount: colors.length,
    colors,
  };
}

/**
 * Truecolor RGBA PNG-32 encoder (used ONLY for composite contact preview sheet if > 256 colors).
 */
function encodePreviewPNG(canvas) {
  const { width, height, data } = canvas;
  // Try indexed first for small preview size
  try {
    return encodeIndexedPNG8(canvas).buffer;
  } catch {
    const ihdr = Buffer.alloc(13);
    ihdr.writeUInt32BE(width, 0);
    ihdr.writeUInt32BE(height, 4);
    ihdr[8] = 8;
    ihdr[9] = 6; // RGBA
    const idat = encodeBestIDAT(Buffer.from(data), width, height, 4);
    return Buffer.concat([
      PNG_SIG,
      makeChunk('IHDR', ihdr),
      makeChunk('IDAT', idat),
      makeChunk('IEND', Buffer.alloc(0)),
    ]);
  }
}

// ---------------------------------------------------------------------------
// 2. Deterministic Pixel Canvas & 2x2 Bayer Dither Primitives
// ---------------------------------------------------------------------------

function hex(str, a = 255) {
  const s = str.startsWith('#') ? str.slice(1) : str;
  return [
    parseInt(s.slice(0, 2), 16),
    parseInt(s.slice(2, 4), 16),
    parseInt(s.slice(4, 6), 16),
    a,
  ];
}

const CLEAR = [0, 0, 0, 0];

// Exact 2x2 Bayer ordered dither matrix normalized to [0..3]
const BAYER2 = [
  [0, 2],
  [3, 1],
];

// Threshold helper: t in [0, 1] -> true if pixel should pick high color
function bayer2(x, y, t) {
  if (t <= 0) return false;
  if (t >= 1) return true;
  const level = BAYER2[((y % 2) + 2) % 2][((x % 2) + 2) % 2];
  return t * 4 > level;
}

class PixelCanvas {
  constructor(width, height, fill = CLEAR) {
    this.width = width;
    this.height = height;
    this.data = new Uint8Array(width * height * 4);
    if (fill !== CLEAR) this.fill(fill);
  }

  fill(c) {
    for (let i = 0; i < this.data.length; i += 4) {
      this.data[i] = c[0];
      this.data[i + 1] = c[1];
      this.data[i + 2] = c[2];
      this.data[i + 3] = c[3];
    }
  }

  px(x, y, c) {
    x = Math.floor(x);
    y = Math.floor(y);
    if (x < 0 || y < 0 || x >= this.width || y >= this.height) return;
    const i = (y * this.width + x) * 4;
    this.data[i] = c[0];
    this.data[i + 1] = c[1];
    this.data[i + 2] = c[2];
    this.data[i + 3] = c[3];
  }

  get(x, y) {
    if (x < 0 || y < 0 || x >= this.width || y >= this.height) return CLEAR;
    const i = (y * this.width + x) * 4;
    return [this.data[i], this.data[i + 1], this.data[i + 2], this.data[i + 3]];
  }

  blendPx(x, y, c) {
    x = Math.floor(x);
    y = Math.floor(y);
    if (x < 0 || y < 0 || x >= this.width || y >= this.height) return;
    const sa = c[3] / 255;
    if (sa <= 0) return;
    if (sa >= 1) {
      this.px(x, y, c);
      return;
    }
    const i = (y * this.width + x) * 4;
    const da = this.data[i + 3] / 255;
    const oa = sa + da * (1 - sa);
    if (oa <= 0) return;
    this.data[i] = Math.round((c[0] * sa + this.data[i] * da * (1 - sa)) / oa);
    this.data[i + 1] = Math.round((c[1] * sa + this.data[i + 1] * da * (1 - sa)) / oa);
    this.data[i + 2] = Math.round((c[2] * sa + this.data[i + 2] * da * (1 - sa)) / oa);
    this.data[i + 3] = Math.round(oa * 255);
  }

  rect(x, y, w, h, c) {
    const x0 = Math.max(0, Math.floor(x));
    const y0 = Math.max(0, Math.floor(y));
    const x1 = Math.min(this.width, Math.floor(x + w));
    const y1 = Math.min(this.height, Math.floor(y + h));
    for (let yy = y0; yy < y1; yy++) {
      for (let xx = x0; xx < x1; xx++) {
        this.px(xx, yy, c);
      }
    }
  }

  strokeRect(x, y, w, h, c, t = 1) {
    this.rect(x, y, w, t, c);
    this.rect(x, y + h - t, w, t, c);
    this.rect(x, y, t, h, c);
    this.rect(x + w - t, y, t, h, c);
  }

  hline(x, y, len, c) {
    this.rect(x, y, len, 1, c);
  }

  vline(x, y, len, c) {
    this.rect(x, y, 1, len, c);
  }

  line(x0, y0, x1, y1, c) {
    x0 = Math.round(x0); y0 = Math.round(y0);
    x1 = Math.round(x1); y1 = Math.round(y1);
    const dx = Math.abs(x1 - x0);
    const dy = -Math.abs(y1 - y0);
    const sx = x0 < x1 ? 1 : -1;
    const sy = y0 < y1 ? 1 : -1;
    let err = dx + dy;
    while (true) {
      this.px(x0, y0, c);
      if (x0 === x1 && y0 === y1) break;
      const e2 = 2 * err;
      if (e2 >= dy) { err += dy; x0 += sx; }
      if (e2 <= dx) { err += dx; y0 += sy; }
    }
  }

  circleFill(cx, cy, r, c) {
    const r2 = r * r;
    for (let y = Math.floor(cy - r); y <= Math.ceil(cy + r); y++) {
      for (let x = Math.floor(cx - r); x <= Math.ceil(cx + r); x++) {
        const dx = x + 0.5 - cx;
        const dy = y + 0.5 - cy;
        if (dx * dx + dy * dy <= r2) this.px(x, y, c);
      }
    }
  }

  bayerRect(x, y, w, h, cLow, cHigh, ratio) {
    const x0 = Math.max(0, Math.floor(x));
    const y0 = Math.max(0, Math.floor(y));
    const x1 = Math.min(this.width, Math.floor(x + w));
    const y1 = Math.min(this.height, Math.floor(y + h));
    for (let yy = y0; yy < y1; yy++) {
      for (let xx = x0; xx < x1; xx++) {
        this.px(xx, yy, bayer2(xx, yy, ratio) ? cHigh : cLow);
      }
    }
  }

  /**
   * Stepped 2x2 Bayer radial glow onto an existing region (skips transparent pixels
   * and respects an optional predicate so center safe zone stays strictly protected).
   */
  bayerGlow(cx, cy, rx, ry, stops, guard = null) {
    // stops: array of { r: 0..1, c: [r,g,b,a] } ordered inner->outer
    const x0 = Math.max(0, Math.floor(cx - rx));
    const y0 = Math.max(0, Math.floor(cy - ry));
    const x1 = Math.min(this.width - 1, Math.ceil(cx + rx));
    const y1 = Math.min(this.height - 1, Math.ceil(cy + ry));
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        if (guard && !guard(x, y)) continue;
        const cur = this.get(x, y);
        if (cur[3] === 0) continue;
        const dx = (x - cx) / rx;
        const dy = (y - cy) / ry;
        const d = Math.sqrt(dx * dx + dy * dy);
        if (d >= 1) continue;
        for (let s = 0; s < stops.length; s++) {
          const st = stops[s];
          const prevR = s === 0 ? 0 : stops[s - 1].r;
          if (d <= st.r) {
            const bandT = (d - prevR) / Math.max(0.001, st.r - prevR);
            const innerC = s === 0 ? st.c : stops[s - 1].c;
            const outerC = st.c;
            const picked = bayer2(x, y, 1 - bandT) ? innerC : outerC;
            // Only brighten, never darken existing brighter highlight
            const curLum = cur[0] + cur[1] + cur[2];
            const newLum = picked[0] + picked[1] + picked[2];
            if (newLum > curLum) this.px(x, y, picked);
            break;
          }
        }
      }
    }
  }

  /**
   * Stepped 2x2 Bayer directional lamp cone (top apex -> wider base).
   */
  bayerLampCone(apexX, apexY, baseY, halfTop, halfBottom, stops, guard = null) {
    for (let y = Math.floor(apexY); y <= Math.floor(baseY); y++) {
      const vt = (y - apexY) / Math.max(1, baseY - apexY);
      const halfW = halfTop + (halfBottom - halfTop) * vt;
      for (let x = Math.floor(apexX - halfW); x <= Math.ceil(apexX + halfW); x++) {
        if (guard && !guard(x, y)) continue;
        const cur = this.get(x, y);
        if (cur[3] === 0) continue;
        const ht = Math.abs(x - apexX) / Math.max(1, halfW);
        // Combine vertical falloff and horizontal edge falloff
        const d = Math.min(1, Math.sqrt(ht * ht * 0.72 + vt * vt * 0.55));
        if (d >= 1) continue;
        for (let s = 0; s < stops.length; s++) {
          const st = stops[s];
          const prevR = s === 0 ? 0 : stops[s - 1].r;
          if (d <= st.r) {
            const bandT = (d - prevR) / Math.max(0.001, st.r - prevR);
            const innerC = s === 0 ? st.c : stops[s - 1].c;
            const outerC = st.c;
            const picked = bayer2(x, y, 1 - bandT) ? innerC : outerC;
            if (picked[0] + picked[1] + picked[2] > cur[0] + cur[1] + cur[2]) {
              this.px(x, y, picked);
            }
            break;
          }
        }
      }
    }
  }

  blit(src, dx, dy, sx = 0, sy = 0, sw = src.width, sh = src.height, scale = 1, alphaBlend = true) {
    for (let y = 0; y < sh; y++) {
      for (let x = 0; x < sw; x++) {
        const c = src.get(sx + x, sy + y);
        if (c[3] === 0) continue;
        for (let oy = 0; oy < scale; oy++) {
          for (let ox = 0; ox < scale; ox++) {
            const tx = dx + x * scale + ox;
            const ty = dy + y * scale + oy;
            if (alphaBlend) this.blendPx(tx, ty, c);
            else this.px(tx, ty, c);
          }
        }
      }
    }
  }
}

// ---------------------------------------------------------------------------
// 3. Shared OLED Midnight Room Palette Tokens (Strict <= 48 colors/room)
// ---------------------------------------------------------------------------

const P = {
  // OLED void & strict center safe-zone shades (ALL <= #08090D!)
  void:     hex('#000000'),
  wall0:    hex('#040507'),
  wall1:    hex('#05060A'),
  wall2:    hex('#06070B'),
  wall3:    hex('#07080C'),
  wallCap:  hex('#08090D'), // Exact legal max inside center safe zone!

  // Outer obsidian architectural tones (flanks / top / bottom only)
  obs0:     hex('#0C0D14'),
  obs1:     hex('#12131C'),
  obs2:     hex('#191B26'),
  obs3:     hex('#242736'),
  obs4:     hex('#35394D'),
  obs5:     hex('#4B4459'), // Shared Persian Mochi plum-charcoal outline
  obs6:     hex('#5E6274'),

  // Smoked obsidian-walnut wood
  wood0:    hex('#120D0B'),
  wood1:    hex('#1C1410'),
  wood2:    hex('#2A1E17'),
  wood3:    hex('#3E2B20'),
  wood4:    hex('#573E2D'),
  wood5:    hex('#73533C'),

  // Warm 2700K desk lamp & brushed brass
  glow0:    hex('#181008'),
  glow1:    hex('#2A1A0B'),
  glow2:    hex('#4D2F13'),
  glow3:    hex('#8C561E'),
  brass0:   hex('#6E4B1E'),
  brass1:   hex('#9E6D2E'),
  brass2:   hex('#C48A3B'),
  lamp:     hex('#F2B866'),
  lampHi:   hex('#FFF0C2'),

  // Muted nocturnal jewels (books, foliage, curtains, tech)
  oxblood0: hex('#3B171D'),
  oxblood1: hex('#642A33'),
  oxblood2: hex('#964450'),
  sage0:    hex('#182B22'),
  sage1:    hex('#2B4C3D'),
  sage2:    hex('#4B7D65'),
  sage3:    hex('#74C992'),
  cobalt0:  hex('#16233B'),
  cobalt1:  hex('#263B63'),
  cobalt2:  hex('#436299'),
  plum0:    hex('#271834'),
  plum1:    hex('#472E5B'),
  plum2:    hex('#6E4A8A'),
  teal0:    hex('#142E35'),
  teal1:    hex('#214A54'),
  terra0:   hex('#452217'),
  terra1:   hex('#6D3928'),
  terra2:   hex('#9C553D'),

  // Paper, ceramic, moonlight, rose
  paper0:   hex('#59544C'),
  paper1:   hex('#878074'),
  paper2:   hex('#B8B0A2'),
  ink:      hex('#ECE9E2'),
  moon0:    hex('#1A243D'),
  moon1:    hex('#36496E'),
  moon2:    hex('#6E86B8'),
  moon3:    hex('#B8C5D8'),
  rose:     hex('#F7B4C4'),
  redPin:   hex('#D15A64'),
  blueLed:  hex('#7EB4F0'),
};

// Strict center safe-zone predicate: x = 64..256, y = 26..152 (inclusive)
function inSafeZone(x, y) {
  return x >= 64 && x <= 256 && y >= 26 && y <= 152;
}
function outsideSafeZone(x, y) {
  return !inSafeZone(x, y);
}

// Base quiet midnight wall with subtle <= #08090D wainscoting texture
function paintQuietWall(c, slatStep = 12, darkCenter = false) {
  c.fill(darkCenter ? P.wall0 : P.wall1);
  // Subtle ceiling shadow band (above safe zone y=0..25)
  c.rect(0, 0, 320, 8, P.obs0);
  c.hline(0, 8, 320, P.obs1);
  c.hline(0, 9, 320, P.wall0);

  // Subtle vertical wood-slat / paneling rhythm across room
  for (let x = 0; x < 320; x++) {
    const isGroove = x % slatStep === 0;
    const isRidge = x % slatStep === 1;
    for (let y = 10; y < 154; y++) {
      const safe = inSafeZone(x, y);
      if (isGroove) {
        c.px(x, y, safe ? P.wall0 : P.wall0);
      } else if (isRidge) {
        c.px(x, y, safe ? (darkCenter ? P.wall1 : P.wall2) : P.obs0);
      } else if (!safe && (x < 64 || x > 256)) {
        c.px(x, y, P.wall3);
      }
    }
  }
  // Subtle lower chair-rail molding line (kept strictly <= #08090D in safe zone)
  for (let x = 0; x < 320; x++) {
    const safe = inSafeZone(x, 126);
    c.px(x, 125, safe ? P.wallCap : P.obs1);
    c.px(x, 126, safe ? P.wall0 : P.wall0);
  }
}

// Reusable window cutout with recessed obsidian-walnut frame & 2px mullions
function carveWindow(c, wx, wy, ww, wh, opts = {}) {
  const {
    frameOuter = P.wood1,
    frameInner = P.wood2,
    sillTop = P.wood3,
    sillFront = P.wood1,
    moonCatch = P.moon1,
    vMullions = [],
    hMullions = [],
    sillPad = 4,
  } = opts;

  const pickSafe = (x, y, col, fallback = P.wallCap) =>
    inSafeZone(x, y) ? fallback : col;

  // Outer recessed trim (3px)
  for (let y = wy - 3; y < wy + wh + 3; y++) {
    for (let x = wx - 3; x < wx + ww + 3; x++) {
      if (x >= wx && x < wx + ww && y >= wy && y < wy + wh) continue;
      const isInner = (x >= wx - 1 && x <= wx + ww && y >= wy - 1 && y <= wy + wh);
      const col = isInner ? frameInner : frameOuter;
      c.px(x, y, pickSafe(x, y, col, isInner ? P.wallCap : P.wall2));
    }
  }

  // Clear transparent alpha=0 glass pane
  c.rect(wx, wy, ww, wh, CLEAR);

  // Crisp 2px mullions
  for (const mx of vMullions) {
    for (let y = wy; y < wy + wh; y++) {
      c.px(mx, y, pickSafe(mx, y, P.obs1, P.wall2));
      c.px(mx + 1, y, pickSafe(mx + 1, y, P.obs2, P.wallCap));
    }
  }
  for (const my of hMullions) {
    for (let x = wx; x < wx + ww; x++) {
      c.px(x, my, pickSafe(x, my, P.obs2, P.wallCap));
      c.px(x, my + 1, pickSafe(x, my + 1, P.obs0, P.wall1));
    }
  }

  // Stepped wooden sill underneath window
  const sy = wy + wh;
  for (let x = wx - sillPad; x < wx + ww + sillPad; x++) {
    c.px(x, sy, pickSafe(x, sy, moonCatch, P.wallCap));
    c.px(x, sy + 1, pickSafe(x, sy + 1, sillTop, P.wall3));
    c.px(x, sy + 2, pickSafe(x, sy + 2, sillFront, P.wall1));
    c.px(x, sy + 3, pickSafe(x, sy + 3, P.void, P.wall0));
  }
}

// ---------------------------------------------------------------------------
// 4. Six Independent 320x180 Pixel Room Generators
// ---------------------------------------------------------------------------

function buildDeskRoom() {
  const c = new PixelCanvas(320, 180);
  paintQuietWall(c, 16, false);

  // Crown timber molding at very top (y=0..6)
  c.rect(0, 0, 320, 4, P.wood0);
  c.hline(0, 4, 320, P.wood2);
  c.hline(0, 5, 320, P.wood1);
  c.hline(0, 6, 320, P.void);

  // Left tall leaded window: (14, 14, 44, 58)
  carveWindow(c, 14, 14, 44, 58, {
    vMullions: [35],
    hMullions: [42],
    sillPad: 3,
  });

  // Right wide leaded window: (232, 12, 68, 62)
  // Vertical mullion at x=266 leaves moon (248..259, 20..31) unobstructed in left pane!
  carveWindow(c, 232, 12, 68, 62, {
    vMullions: [266],
    hMullions: [42],
    sillPad: 4,
  });

  // Subtle wall mini-shelf under left window (x=8..56, y=94..99)
  c.rect(8, 94, 48, 2, P.wood3);
  c.rect(8, 96, 48, 2, P.wood1);
  c.rect(12, 98, 3, 5, P.wood2);
  c.rect(49, 98, 3, 5, P.wood2);
  // Tiny hourglass & glass jar on mini-shelf
  c.rect(16, 85, 6, 9, P.obs3);
  c.rect(17, 86, 4, 7, P.obs1);
  c.hline(16, 85, 6, P.brass1);
  c.hline(16, 93, 6, P.brass1);
  c.rect(18, 90, 2, 3, P.lamp);
  c.px(19, 89, P.lamp);
  // Tiny folded postcard on shelf
  c.rect(34, 86, 12, 8, P.paper0);
  c.rect(35, 87, 10, 6, P.obs2);
  c.px(42, 89, P.lamp);

  // Foreground obsidian-walnut desk (y=154..179)
  c.hline(0, 153, 320, P.void);
  c.hline(0, 154, 320, P.wood3);
  c.hline(0, 155, 320, P.wood2);
  c.rect(0, 156, 320, 6, P.wood1);
  c.rect(0, 162, 320, 18, P.wood0);
  // Subtle woodgrain & desk mat edge
  c.rect(72, 158, 176, 16, P.obs0);
  c.hline(72, 158, 176, P.obs2);
  c.vline(72, 158, 16, P.obs1);
  c.vline(247, 158, 16, P.obs1);
  for (let x = 10; x < 310; x += 29) {
    c.hline(x, 165 + (x % 3), 14, P.wood1);
  }

  // Left flank: Potted pixel plant (x=8..28, y=104..154)
  // Terracotta pot with rim & shadow
  c.rect(11, 138, 14, 3, P.terra2);
  c.hline(11, 138, 14, P.brass1);
  c.rect(12, 141, 12, 13, P.terra1);
  c.rect(12, 141, 3, 13, P.terra0);
  c.hline(12, 141, 12, P.terra0);
  c.hline(11, 153, 14, P.void);
  // Lush layered sage pixel leaves reaching y=104
  const leafClusters = [
    [18, 136, 14, 126, 2], [18, 136, 23, 124, 2], [18, 134, 10, 120, 1],
    [18, 132, 26, 118, 1], [18, 130, 17, 108, 2], [17, 122, 11, 110, 1],
    [19, 122, 25, 109, 1], [17, 114, 14, 104, 1], [19, 116, 22, 105, 1],
  ];
  for (const [x0, y0, x1, y1, w] of leafClusters) {
    c.line(x0, y0, x1, y1, P.sage0);
    c.line(x0 + 1, y0, x1 + 1, y1, P.sage1);
    if (w > 1) c.line(x0, y0 - 1, x1, y1 - 1, P.sage1);
    // Leaf blade tip highlight
    c.rect(x1 - 1, y1, 3, 2, P.sage2);
    c.px(x1, y1, P.sage3);
  }
  c.rect(13, 135, 10, 3, P.sage0);
  c.rect(15, 134, 6, 2, P.sage1);

  // Left flank: 3 leaning books beside pot (x=30..54, y=120..154)
  // Book 1 (tall oxblood vertical)
  c.rect(30, 122, 7, 32, P.oxblood1);
  c.vline(30, 122, 32, P.oxblood0);
  c.vline(36, 122, 32, P.oxblood2);
  c.hline(31, 127, 5, P.brass2);
  c.hline(31, 147, 5, P.brass2);
  // Book 2 (cobalt medium)
  c.rect(38, 127, 6, 27, P.cobalt1);
  c.vline(38, 127, 27, P.cobalt0);
  c.vline(43, 127, 27, P.cobalt2);
  c.hline(39, 132, 4, P.paper1);
  // Book 3 (leaning amber book)
  for (let i = 0; i < 24; i++) {
    const bx = 45 + Math.floor(i / 5);
    const by = 130 + i;
    c.rect(bx, by, 5, 1, P.brass0);
    c.px(bx, by, P.wood0);
    c.px(bx + 4, by, P.brass2);
    if (i === 5 || i === 18) c.hline(bx + 1, by, 3, P.lamp);
  }

  // Stepped 2x2 Bayer warm amber glow cone from right brass desk lamp
  // Tapered cleanly so it fades to zero before x=256 (zero hard vertical clip!)
  c.bayerLampCone(
    285, 92, 174, 8, 28,
    [
      { r: 0.28, c: P.glow3 },
      { r: 0.56, c: P.glow2 },
      { r: 0.82, c: P.glow1 },
      { r: 1.0,  c: P.glow0 },
    ],
    outsideSafeZone
  );

  // Warm lamp reflection strip along right desk rim (y=154..158)
  for (let x = 254; x < 316; x++) {
    const dist = Math.abs(x - 285) / 31;
    if (dist < 1) {
      const col = dist < 0.32 ? P.lamp : (dist < 0.62 ? P.brass2 : P.glow3);
      if (bayer2(x, 154, 1 - dist * 0.45)) c.px(x, 154, col);
      if (bayer2(x, 155, 1 - dist * 0.72)) c.px(x, 155, dist < 0.42 ? P.brass1 : P.glow2);
    }
  }

  // Right flank: Articulated Brass Desk Lamp (x=268..314, y=78..154)
  // Lamp base
  c.rect(291, 150, 22, 4, P.obs2);
  c.rect(293, 148, 18, 2, P.brass1);
  c.hline(295, 148, 12, P.brass2);
  c.hline(291, 153, 22, P.void);
  // Lower articulated arm + pivot joint
  c.line(302, 148, 311, 114, P.brass0);
  c.line(303, 148, 312, 114, P.brass2);
  c.rect(309, 111, 5, 5, P.brass1);
  c.px(311, 113, P.lamp);
  // Upper arm reaching shade cap at (284, 80)
  c.line(311, 112, 286, 80, P.brass0);
  c.line(312, 112, 287, 80, P.brass2);
  c.rect(283, 78, 6, 4, P.brass1);
  // Conical brass shade centered around x=280, y=82..94 (fits (264,82) 32x32 glow!)
  for (let row = 0; row < 12; row++) {
    const w = 8 + Math.floor(row * 1.5);
    const sx = Math.floor(284 - w * 0.62);
    const sy = 81 + row;
    c.hline(sx, sy, w, P.brass0);
    c.hline(sx + 1, sy, Math.max(1, w - 3), P.brass1);
    c.hline(sx + Math.floor(w * 0.55), sy, Math.max(1, Math.floor(w * 0.28)), P.brass2);
    c.px(sx, sy, P.wood0);
    c.px(sx + w - 1, sy, P.wood0);
  }
  // Glowing underside of lamp shade & bulb
  c.hline(271, 93, 21, P.brass2);
  c.hline(273, 94, 17, P.lamp);
  c.hline(277, 95, 9, P.lampHi);
  c.rect(279, 93, 5, 3, P.lampHi);

  // Ceramic Coffee/Tea Mug on right-inner desk corner (x=260..271, y=142..154)
  // Positioned directly under Mug Steam mount (258, 126) -> steam exits x=260..270, y=141!
  c.rect(260, 143, 10, 11, P.obs3);
  c.rect(261, 143, 8, 10, P.obs4);
  c.vline(268, 144, 9, P.lamp);       // warm lamp catchlight facing brass lamp!
  c.vline(267, 144, 9, P.brass1);
  c.vline(260, 143, 11, P.obs1);
  c.hline(261, 142, 8, P.paper1);     // ceramic rim
  c.hline(262, 143, 6, P.wood2);      // dark coffee surface
  c.hline(260, 153, 10, P.void);
  // Mug handle on right
  c.rect(270, 145, 3, 1, P.obs4);
  c.rect(272, 146, 1, 5, P.lamp);
  c.rect(270, 150, 3, 1, P.obs3);

  // Small resting notebook & pen on far bottom-left desk surface (y=160..170)
  c.rect(14, 160, 28, 10, P.cobalt0);
  c.rect(15, 161, 26, 8, P.cobalt1);
  c.vline(17, 161, 8, P.brass1);
  c.hline(45, 165, 14, P.brass2);
  c.px(59, 165, P.paper1);

  return c;
}

function buildLibraryRoom() {
  const c = new PixelCanvas(320, 180);
  paintQuietWall(c, 14, false);

  // Arched top-center night window: (126, 8, 68, 44) -> x=126..193, y=8..51
  // Center of arch semicircle: cx = 160, cy = 26, rx = 34, ry = 18
  const wx = 126, wy = 8, ww = 68, wh = 44;
  const cx = 160, archY = 26;

  // Draw stone/walnut arch frame outside the cutout
  for (let y = 4; y <= wy + wh + 3; y++) {
    for (let x = wx - 4; x <= wx + ww + 3; x++) {
      let insidePane = false;
      let insideFrame = false;
      if (y >= archY) {
        insidePane = (x >= wx && x < wx + ww && y < wy + wh);
        insideFrame = (x >= wx - 4 && x < wx + ww + 4 && y <= wy + wh + 3);
      } else {
        const dx = (x + 0.5 - cx) / 34;
        const dy = (y + 0.5 - archY) / 18;
        const d2 = dx * dx + dy * dy;
        insidePane = d2 <= 1.0;
        const dxF = (x + 0.5 - cx) / 38;
        const dyF = (y + 0.5 - archY) / 22;
        insideFrame = (dxF * dxF + dyF * dyF) <= 1.0;
      }
      if (insidePane) {
        c.px(x, y, CLEAR);
      } else if (insideFrame) {
        const safe = inSafeZone(x, y);
        const col = safe ? P.wallCap : (((x + y) % 5 === 0) ? P.wood3 : P.wood2);
        c.px(x, y, col);
      }
    }
  }
  // Crisp 2px mullion cross inside the arched window
  for (let y = wy; y < wy + wh; y++) {
    for (const mx of [159, 160]) {
      if (c.get(mx, y)[3] === 0) {
        c.px(mx, y, inSafeZone(mx, y) ? P.wallCap : P.obs2);
      }
    }
  }
  for (let x = wx; x < wx + ww; x++) {
    for (const my of [28, 29]) {
      if (c.get(x, my)[3] === 0) {
        c.px(x, my, inSafeZone(x, my) ? P.wallCap : P.obs2);
      }
    }
  }
  // Window sill under arch (inside safe zone -> capped <= #08090D)
  c.rect(wx - 4, wy + wh, ww + 8, 2, P.wallCap);
  c.rect(wx - 4, wy + wh + 2, ww + 8, 2, P.wall1);

  // Subtle warm hanging lantern glow strictly hugging left bookcase flank (fades before x=63!)
  c.bayerGlow(
    49, 34, 14, 22,
    [
      { r: 0.35, c: P.glow3 },
      { r: 0.65, c: P.glow2 },
      { r: 0.88, c: P.glow1 },
      { r: 1.0,  c: P.glow0 },
    ],
    (x, y) => x < 63 && outsideSafeZone(x, y)
  );

  // Helper to paint packed obsidian-walnut bookshelves on left (0..56) & right (264..319)
  const bookPalettes = [
    [P.oxblood0, P.oxblood1, P.oxblood2],
    [P.sage0, P.sage1, P.sage2],
    [P.cobalt0, P.cobalt1, P.cobalt2],
    [P.wood3, P.brass0, P.brass2],
    [P.plum0, P.plum1, P.plum2],
    [P.teal0, P.teal1, P.obs5],
  ];

  function paintBookcase(bx, bw, seedOffset) {
    // Carcass background
    c.rect(bx, 0, bw, 180, P.wood0);
    // Top crown cornice
    c.rect(bx, 0, bw, 9, P.wood2);
    c.hline(bx, 2, bw, P.wood3);
    c.hline(bx, 8, bw, P.wood1);
    c.hline(bx, 9, bw, P.void);
    // Outer/inner vertical stiles (4px)
    c.rect(bx, 9, 4, 171, P.wood2);
    c.vline(bx + 3, 9, 171, P.wood3);
    c.rect(bx + bw - 4, 9, 4, 171, P.wood2);
    c.vline(bx + bw - 4, 9, 171, P.wood3);

    const shelfYs = [42, 74, 106, 138, 172];
    let seed = 17 + seedOffset * 97;
    const nextRand = () => {
      seed = (seed * 1103515245 + 12345) & 0x7fffffff;
      return seed;
    };

    for (let s = 0; s < shelfYs.length; s++) {
      const sy = shelfYs[s];
      const topY = s === 0 ? 10 : shelfYs[s - 1] + 5;
      // Dark shelf bay interior
      c.rect(bx + 4, topY, bw - 8, sy - topY, P.wall0);
      // Shelf plank
      c.rect(bx + 3, sy, bw - 6, 4, P.wood2);
      c.hline(bx + 3, sy, bw - 6, P.wood4);
      c.hline(bx + 3, sy + 4, bw - 6, P.void);

      // Populate shelf with varied pixel book spines (skip bottom-most bay partially for stacked tomes)
      if (s < 4) {
        let curX = bx + 5;
        const maxX = bx + bw - 5;
        while (curX < maxX - 4) {
          const r = nextRand();
          // Occasional tiny gap or leaning book
          if (r % 9 === 0 && curX > bx + 12 && curX < maxX - 10) {
            curX += 3;
            continue;
          }
          const w = 4 + (r % 4);
          if (curX + w > maxX) break;
          const h = Math.min(sy - topY - 2, 16 + ((r >> 3) % 10));
          const pal = bookPalettes[(r >> 6) % bookPalettes.length];
          const by = sy - h;
          c.rect(curX, by, w, h, pal[1]);
          c.vline(curX, by, h, pal[0]);
          c.vline(curX + w - 1, by, h, pal[2]);
          c.hline(curX, by, w, pal[2]);
          // Gold or ivory spine bands
          if ((r >> 9) % 2 === 0) {
            c.hline(curX + 1, by + 3, Math.max(1, w - 2), P.brass2);
            c.hline(curX + 1, sy - 4, Math.max(1, w - 2), P.brass1);
          } else {
            c.hline(curX + 1, by + 5, Math.max(1, w - 2), P.paper0);
          }
          curX += w + (r % 2);
        }
      }
    }
  }

  paintBookcase(0, 56, 1);
  paintBookcase(264, 56, 2);

  // Stacked leather tomes at lower corners (y=142..176)
  function paintTomeStack(x, y, flip = false) {
    // Bottom large folio
    c.rect(x, y + 18, 44, 10, P.oxblood1);
    c.hline(x, y + 18, 44, P.oxblood2);
    c.rect(flip ? x + 2 : x + 6, y + 20, 36, 6, P.paper0);
    c.hline(flip ? x + 2 : x + 6, y + 22, 36, P.paper1);
    c.hline(x, y + 27, 44, P.oxblood0);
    // Middle cobalt tome
    c.rect(x + 4, y + 9, 36, 9, P.cobalt1);
    c.hline(x + 4, y + 9, 36, P.cobalt2);
    c.rect(x + 7, y + 11, 30, 5, P.paper0);
    c.hline(x + 7, y + 13, 30, P.paper1);
    // Top amber tome + brass bookmark ribbon
    c.rect(x + 8, y + 1, 28, 8, P.brass0);
    c.hline(x + 8, y + 1, 28, P.brass2);
    c.rect(x + 11, y + 3, 22, 4, P.paper1);
    c.vline(x + 28, y + 4, 11, P.lamp);
    c.px(x + 28, y + 15, P.brass1);
  }
  paintTomeStack(6, 144, false);
  paintTomeStack(268, 144, true);

  // Wrought-brass hanging lantern bracket at upper-left (x=52..62, y=14..24)
  // Connects directly to lantern mount (52, 22) -> lantern top ring sits at (60, 22)!
  c.rect(52, 13, 3, 14, P.obs3);
  c.hline(54, 16, 8, P.brass1);
  c.hline(54, 17, 8, P.brass2);
  c.line(54, 23, 59, 18, P.brass0);
  c.rect(59, 18, 2, 4, P.brass2); // hook down to (60, 22)

  // Bottom dark walnut floor / reading rail (y=168..179)
  c.hline(56, 168, 208, P.wood2);
  c.rect(56, 169, 208, 11, P.wood0);

  return c;
}

function buildNotesRoom() {
  const c = new PixelCanvas(320, 180);
  paintQuietWall(c, 10, true); // Extra-quiet #040507 writing nook center

  // Subtle dark vertical wood-slat wainscoting along outer edges (x=0..63, x=257..319)
  for (let x = 0; x < 320; x++) {
    if (x >= 64 && x <= 256) continue;
    const isLine = x % 8 === 0;
    for (let y = 10; y < 156; y++) {
      c.px(x, y, isLine ? P.wood0 : (x % 8 === 1 ? P.wood2 : P.wood1));
    }
  }
  // Top beam
  c.rect(0, 0, 320, 5, P.wood0);
  c.hline(0, 5, 320, P.wood2);
  c.hline(0, 6, 320, P.void);

  // Tall narrow midnight window on right flank: (266, 16, 40, 88)
  carveWindow(c, 266, 16, 40, 88, {
    vMullions: [],
    hMullions: [44, 74],
    sillPad: 4,
    moonCatch: P.moon2,
  });

  // Cool subtle moonlight falloff on right wall beneath window (fades cleanly before x=257)
  c.bayerGlow(
    286, 108, 22, 24,
    [
      { r: 0.4, c: P.obs2 },
      { r: 0.75, c: P.obs1 },
      { r: 1.0, c: P.obs0 },
    ],
    outsideSafeZone
  );

  // Warm banker's/study lamp Bayer glow cone along left edge (fades naturally before x=63!)
  c.bayerLampCone(
    30, 99, 174, 10, 29,
    [
      { r: 0.28, c: P.glow3 },
      { r: 0.56, c: P.glow2 },
      { r: 0.82, c: P.glow1 },
      { r: 1.0,  c: P.glow0 },
    ],
    outsideSafeZone
  );

  // Writing desk foreground (y=154..179)
  c.hline(0, 153, 320, P.void);
  c.hline(0, 154, 320, P.wood3);
  c.rect(0, 155, 320, 7, P.wood1);
  c.rect(0, 162, 320, 18, P.wood0);
  // Warm glow reflection across left writing desk edge
  for (let x = 6; x < 64; x++) {
    const d = Math.abs(x - 32) / 30;
    if (d < 1 && bayer2(x, 154, 1 - d * 0.5)) {
      c.px(x, 154, d < 0.4 ? P.lamp : P.brass1);
    }
  }

  // Banker's / Study Lamp on left (x=8..46, y=84..156)
  // Shade sits right at x=19..43, y=91..102 to match glow mount (16, 88) 32x32!
  // Weighted brass base
  c.rect(12, 149, 22, 5, P.brass0);
  c.rect(14, 147, 18, 2, P.brass2);
  c.hline(12, 153, 22, P.void);
  // Curved brass stem rising to shade
  c.vline(22, 103, 44, P.brass1);
  c.vline(23, 103, 44, P.brass2);
  c.vline(21, 103, 44, P.wood0);
  c.line(22, 103, 30, 91, P.brass1);
  c.line(23, 103, 31, 91, P.brass2);
  // Classic curved emerald-brass banker's shade
  c.rect(20, 90, 22, 2, P.brass2);
  c.rect(18, 92, 26, 3, P.sage1);
  c.rect(17, 95, 28, 4, P.sage2);
  c.hline(19, 93, 22, P.sage3);
  c.hline(17, 99, 28, P.brass2);
  // Warm bulb glow underside
  c.hline(19, 100, 24, P.lamp);
  c.hline(23, 101, 16, P.lampHi);

  // Bottom-left: Parchment stack & Glass Inkwell + Feather Quill (x=8..60, y=146..176)
  // Parchment stack
  c.rect(8, 160, 34, 12, P.paper0);
  c.rect(10, 158, 32, 10, P.paper1);
  c.rect(12, 156, 30, 8, P.paper2);
  c.hline(14, 159, 18, P.wood3); // neat written lines
  c.hline(14, 161, 22, P.wood3);
  // Faceted glass inkwell (x=46..56, y=148..159)
  c.rect(47, 151, 9, 8, P.obs3);
  c.rect(48, 152, 7, 6, P.cobalt0);
  c.rect(49, 148, 5, 3, P.obs4);
  c.px(50, 153, P.moon2); // glass glint
  c.hline(47, 159, 9, P.void);
  // Ivory feather quill angling up-right from inkwell (stays x < 64)
  c.line(51, 149, 60, 134, P.paper2);
  c.line(52, 149, 61, 135, P.paper1);
  c.line(54, 144, 62, 136, P.ink);
  c.px(59, 135, P.ink);

  // Bottom-right: Closed leather journal & wooden pen tray (x=262..312, y=150..174)
  c.rect(266, 156, 42, 14, P.oxblood0);
  c.rect(268, 154, 38, 12, P.oxblood1);
  c.hline(268, 154, 38, P.oxblood2);
  c.rect(271, 156, 32, 8, P.paper0);
  c.vline(275, 154, 12, P.brass2); // elastic band
  // Wooden pen rest
  c.rect(264, 149, 28, 3, P.wood3);
  c.hline(266, 148, 22, P.brass1);

  return c;
}

function buildBoardRoom() {
  const c = new PixelCanvas(320, 180);
  paintQuietWall(c, 16, false);

  // Upper workshop header timber & eaves (y=0..33)
  c.rect(0, 0, 320, 33, P.wood1);
  for (let y = 0; y < 33; y++) {
    for (let x = 0; x < 320; x++) {
      if (inSafeZone(x, y)) {
        c.px(x, y, y === 32 ? P.wall0 : P.wall3);
      } else if (y % 6 === 0) {
        c.px(x, y, P.wood0);
      }
    }
  }
  // Eaves bottom rail
  for (let x = 0; x < 320; x++) {
    c.px(x, 32, inSafeZone(x, 32) ? P.wallCap : P.wood3);
    c.px(x, 33, inSafeZone(x, 33) ? P.wall0 : P.void);
  }

  // Three compact upper transom sky windows: (24,8,46,20), (137,8,46,20), (250,8,46,20)
  for (const tx of [24, 137, 250]) {
    carveWindow(c, tx, 8, 46, 20, {
      vMullions: [tx + 22],
      hMullions: [],
      sillPad: 2,
      moonCatch: P.moon1,
    });
  }

  // Outer charcoal-cork workshop border strips on flanks (x=0..38, x=282..319, y=34..156)
  function paintCorkFlank(fx, fw) {
    // Timber outer rails
    c.rect(fx, 34, fw, 124, P.wood2);
    c.rect(fx + 3, 37, fw - 6, 118, P.obs1);
    // Stippled dark charcoal-cork texture
    for (let y = 37; y < 155; y++) {
      for (let x = fx + 3; x < fx + fw - 3; x++) {
        const h = ((x * 37) ^ (y * 91)) & 7;
        c.px(x, y, h === 0 ? P.obs2 : (h === 1 ? P.wood0 : P.obs0));
      }
    }
    // Inner timber frame highlight
    c.strokeRect(fx + 2, 36, fw - 4, 120, P.wood3, 1);
    // Dark-brass corner brackets with 1px rivets
    for (const [bx, by] of [[fx + 1, 35], [fx + fw - 7, 35], [fx + 1, 149], [fx + fw - 7, 149]]) {
      c.rect(bx, by, 6, 6, P.brass0);
      c.px(bx + 2, by + 2, P.lamp);
    }
  }

  paintCorkFlank(0, 38);
  paintCorkFlank(282, 38);

  // Pinned micro-index cards & brass/red thumbtacks on flanks
  function paintPinnedCard(x, y, w, h, paperCol, pinCol) {
    c.rect(x + 1, y + 1, w, h, P.void); // tiny drop shadow
    c.rect(x, y, w, h, paperCol);
    c.hline(x + 2, y + 5, w - 4, P.obs2);
    if (h >= 12) c.hline(x + 2, y + 8, w - 6, P.obs2);
    if (h >= 16) c.hline(x + 2, y + 11, w - 5, P.obs3);
    // 2x2 thumbtack
    const px = x + Math.floor(w / 2) - 1;
    c.rect(px, y + 1, 2, 2, pinCol);
    c.px(px, y + 1, P.lampHi);
  }

  // Left flank cards
  paintPinnedCard(8, 52, 22, 16, P.paper1, P.redPin);
  paintPinnedCard(10, 76, 18, 14, P.obs4, P.lamp);
  paintPinnedCard(7, 100, 23, 18, P.paper0, P.brass2);
  paintPinnedCard(12, 126, 18, 15, P.cobalt1, P.redPin);

  // Right flank cards
  paintPinnedCard(290, 50, 22, 17, P.paper0, P.lamp);
  paintPinnedCard(289, 76, 20, 14, P.sage1, P.redPin);
  paintPinnedCard(291, 98, 21, 18, P.paper1, P.brass2);
  paintPinnedCard(288, 124, 22, 16, P.plum1, P.lamp);

  // Subtle red workshop string linking two pinned index cards on each flank
  c.line(19, 54, 19, 77, P.oxblood2);
  c.line(19, 77, 18, 101, P.oxblood2);
  c.line(300, 52, 298, 77, P.oxblood2);
  c.line(298, 77, 301, 99, P.oxblood2);

  // Subtle warm fairy-light ambient wash along upper eaves (smoothly inside flanks)
  for (const fx of [34, 286]) {
    c.bayerGlow(
      fx, 36, 21, 14,
      [
        { r: 0.38, c: P.glow2 },
        { r: 0.72, c: P.glow1 },
        { r: 1.0,  c: P.glow0 },
      ],
      outsideSafeZone
    );
  }

  // Fairy-light brass anchor pegs at exact mount ends: (18,28)/(49,28) & (270,28)/(301,28)
  for (const [px, py] of [[18, 28], [49, 28], [270, 28], [301, 28]]) {
    c.rect(px - 1, py - 1, 3, 3, P.brass1);
    c.px(px, py, P.lamp);
  }

  // Bottom workshop tray / rail (y=156..179)
  c.hline(0, 155, 320, P.void);
  c.hline(0, 156, 320, P.wood3);
  c.rect(0, 157, 320, 6, P.wood1);
  c.rect(0, 163, 320, 17, P.wood0);
  // Tiny pin box & chalk stick silhouettes at far bottom corners
  c.rect(12, 153, 18, 4, P.brass0);
  c.hline(13, 153, 16, P.brass2);
  c.rect(288, 154, 16, 3, P.paper1);
  c.rect(276, 155, 8, 2, P.redPin);

  return c;
}

function buildSettingsRoom() {
  const c = new PixelCanvas(320, 180);
  paintQuietWall(c, 16, false);

  // Subtle architectural steel trim along ceiling (y=0..6)
  c.rect(0, 0, 320, 4, P.obs0);
  c.hline(0, 4, 320, P.obs2);
  c.hline(0, 5, 320, P.void);

  // Upper-right compact round pixel porthole window: (268, 20, 32, 32)
  // Center (284, 36), inner radius 12.5 -> cutout, bezel radius 12.5..16
  const pcx = 284, pcy = 36;
  for (let y = 18; y <= 54; y++) {
    for (let x = 266; x <= 302; x++) {
      const dx = x + 0.5 - pcx;
      const dy = y + 0.5 - pcy;
      const d = Math.sqrt(dx * dx + dy * dy);
      if (d <= 12.2) {
        c.px(x, y, CLEAR);
      } else if (d <= 13.5) {
        c.px(x, y, P.brass1); // inner brass ring
      } else if (d <= 15.8) {
        c.px(x, y, P.obs3);   // heavy obsidian steel bezel
      } else if (d <= 16.8) {
        c.px(x, y, P.obs0);   // outer shadow rim
      }
    }
  }
  // 8 brass rivets around porthole bezel
  for (let i = 0; i < 8; i++) {
    const ang = (i * Math.PI) / 4;
    const rx = Math.round(pcx + Math.cos(ang) * 14.3 - 0.5);
    const ry = Math.round(pcy + Math.sin(ang) * 14.3 - 0.5);
    c.px(rx, ry, P.lamp);
  }

  // Left Flank: Equipment Rack & Control Chassis (x=0..52, y=10..179)
  c.rect(0, 10, 52, 170, P.obs0);
  c.rect(48, 10, 4, 170, P.obs2);
  c.vline(51, 10, 170, P.obs3);
  c.vline(52, 10, 170, P.void);
  // Vertical rack rail with mounting holes
  c.rect(4, 12, 3, 166, P.obs2);
  c.rect(44, 12, 3, 166, P.obs2);
  for (let y = 16; y < 172; y += 6) {
    c.px(5, y, P.obs4);
    c.px(45, y, P.obs4);
  }

  // Rack Unit 1 (y=18..48): Louvered ventilation bay
  c.rect(8, 18, 35, 30, P.obs1);
  c.strokeRect(8, 18, 35, 30, P.obs3);
  for (let y = 22; y < 44; y += 4) {
    c.hline(12, y, 27, P.void);
    c.hline(12, y + 1, 27, P.obs2);
  }

  // Rack Unit 2 (y=52..88): Analog patch / rotary dials unit
  c.rect(8, 52, 35, 36, P.obs1);
  c.strokeRect(8, 52, 35, 36, P.obs3);
  // Small VU meter window
  c.rect(12, 57, 27, 11, P.wall0);
  c.strokeRect(12, 57, 27, 11, P.obs4);
  c.hline(15, 61, 21, P.glow3);
  c.line(25, 67, 30, 59, P.lamp); // meter needle
  // 3 rotary knobs
  for (const kx of [14, 24, 34]) {
    c.rect(kx, 73, 5, 5, P.obs3);
    c.rect(kx + 1, 74, 3, 3, P.obs4);
    c.px(kx + 2, 74, P.brass2);
  }

  // Rack Unit 3 (y=92..136): Hardware LED Bay + Mini Oscilloscope Bay
  c.rect(8, 92, 39, 44, P.obs1);
  c.strokeRect(8, 92, 39, 44, P.obs3);
  // LED Bay recessed faceplate around mount (18, 96) 16x16
  c.rect(16, 94, 20, 20, P.wall0);
  c.strokeRect(16, 94, 20, 20, P.obs4);
  // Tiny brass toggle switches beside LED bay
  c.rect(39, 98, 4, 5, P.obs3); c.px(40, 99, P.brass2);
  c.rect(39, 106, 4, 5, P.obs3); c.px(40, 109, P.brass2);

  // Mini Oscilloscope CRT bezel around mount (18, 118) 16x8
  c.rect(16, 116, 20, 12, P.sage0);
  c.strokeRect(16, 116, 20, 12, P.obs4);
  c.rect(17, 117, 18, 10, P.wall0);
  // Calibration knobs beside CRT
  c.rect(39, 117, 4, 4, P.brass0); c.px(40, 118, P.lamp);
  c.rect(39, 123, 4, 4, P.brass0); c.px(41, 124, P.lamp);

  // Rack Unit 4 (y=140..174): Power supply & coiled cable
  c.rect(8, 140, 35, 34, P.obs1);
  c.strokeRect(8, 140, 35, 34, P.obs2);
  c.rect(13, 147, 8, 6, P.oxblood1); // power rocker switch
  c.px(19, 148, P.lamp);

  // Right Flank: Shelving, Analog Desk Clock, Tiny Potted Cactus & Audio Unit (x=268..319)
  // Upper shelf (y=112..116)
  c.rect(268, 112, 52, 2, P.obs4);
  c.rect(268, 114, 52, 3, P.obs1);
  c.rect(272, 117, 3, 6, P.obs2);
  c.rect(310, 117, 3, 6, P.obs2);

  // Analog Pixel Desk Clock on upper shelf (x=274..292, y=94..112)
  c.circleFill(283, 102, 8.5, P.brass1);
  c.circleFill(283, 102, 7.0, P.obs1);
  c.circleFill(283, 102, 6.0, P.obs0);
  // Clock ticks & hands (11:10)
  c.px(283, 97, P.paper1); c.px(283, 107, P.paper1);
  c.px(278, 102, P.paper1); c.px(288, 102, P.paper1);
  c.line(283, 102, 281, 98, P.ink);
  c.line(283, 102, 287, 100, P.lamp);
  c.px(283, 102, P.brass2);
  // Twin alarm bells & feet
  c.rect(276, 93, 4, 2, P.brass2);
  c.rect(286, 93, 4, 2, P.brass2);
  c.rect(277, 110, 2, 2, P.brass1);
  c.rect(287, 110, 2, 2, P.brass1);

  // Tiny Potted Cactus on upper shelf (x=298..312, y=95..112)
  c.rect(300, 105, 10, 2, P.terra2);
  c.rect(301, 107, 8, 5, P.terra1);
  c.vline(301, 107, 5, P.terra0);
  // Cactus body + side arm + pink flower
  c.rect(303, 96, 4, 9, P.sage1);
  c.vline(305, 96, 9, P.sage2);
  c.rect(307, 99, 3, 2, P.sage1);
  c.rect(309, 97, 2, 4, P.sage2);
  c.px(304, 95, P.rose); // tiny blossom!

  // Lower right shelf & compact audio DAC/amp (y=130..162)
  c.rect(268, 154, 52, 3, P.obs3);
  c.rect(268, 157, 52, 23, P.obs0);
  c.rect(273, 138, 38, 16, P.obs2);
  c.strokeRect(273, 138, 38, 16, P.obs4);
  c.rect(277, 143, 14, 6, P.wall0);
  c.hline(279, 146, 8, P.lamp); // warm amber amp glow
  c.rect(299, 143, 6, 6, P.brass1);
  c.px(301, 144, P.lampHi);

  // Subtle warm ambient aura around VU meter & lower audio DAC on flanks
  c.bayerGlow(
    25, 62, 16, 12,
    [{ r: 0.5, c: P.glow1 }, { r: 1.0, c: P.glow0 }],
    outsideSafeZone
  );
  c.bayerGlow(
    284, 146, 14, 10,
    [{ r: 0.5, c: P.glow1 }, { r: 1.0, c: P.glow0 }],
    outsideSafeZone
  );

  // Bottom dark studio bench connecting flanks (y=164..179)
  c.hline(52, 164, 216, P.obs2);
  c.rect(52, 165, 216, 15, P.obs0);

  return c;
}

function buildLoginRoom() {
  const c = new PixelCanvas(320, 180);
  paintQuietWall(c, 16, false);

  // Wide panoramic midnight centerpiece window: (68, 18, 184, 96) -> x=68..251, y=18..113
  carveWindow(c, 68, 18, 184, 96, {
    vMullions: [128, 190], // keeps moon at (248,20) peeking cleanly near right edge
    hMullions: [42],
    sillPad: 0,
    moonCatch: P.wallCap,
  });

  // One continuous, architecturally grounded windowsill spanning cleanly under the panoramic window
  // (x=56..276, y=114..122). Center x=64..256 stays strictly <= #08090D with crisp stepped profile!
  for (let x = 56; x <= 276; x++) {
    const safe = inSafeZone(x, 114);
    const isLeftWarm = x >= 56 && x <= 63;
    c.px(x, 114, safe ? P.wallCap : (isLeftWarm ? P.wood4 : P.wood3)); // top sill catchlight
    c.px(x, 115, safe ? P.wall2 : (isLeftWarm ? P.wood3 : P.wood2));   // sill bullnose face
    c.px(x, 116, safe ? P.wall1 : P.wood1);                            // lower bullnose
    c.px(x, 117, safe ? P.wall0 : P.void);                             // undercut shadow
    c.px(x, 118, safe ? P.wall2 : P.wood2);                            // apron molding
    c.px(x, 119, safe ? P.wall1 : P.wood1);                            // apron lower edge
    c.px(x, 120, safe ? P.wall0 : P.wood0);
    c.px(x, 121, P.void);                                              // cast shadow under apron
  }
  // Subtle warm lantern glint strictly on the exposed left sill lip (x=58..63)
  c.hline(58, 114, 6, P.brass1);
  c.hline(59, 114, 4, P.brass2);

  // Wooden curtain rod & brass finials across top (y=10..13, above safe zone y=26)
  c.rect(4, 11, 312, 2, P.wood3);
  c.hline(4, 11, 312, P.brass1);
  c.rect(1, 10, 4, 4, P.brass2);
  c.rect(315, 10, 4, 4, P.brass2);
  for (let rx = 10; rx <= 64; rx += 8) c.rect(rx, 10, 2, 4, P.brass2);
  for (let rx = 256; rx <= 310; rx += 8) c.rect(rx, 10, 2, 4, P.brass2);

  // Draped obsidian-velvet curtains falling smoothly from rod (y=13) all the way to floor (y=179)
  // Gently pulled back at waist (y=106) so curtains frame the continuous sill cleanly with zero gaps.
  function paintCurtain(isRight) {
    for (let y = 13; y < 180; y++) {
      const waist = Math.exp(-Math.pow((y - 106) / 34, 2));
      // Right curtain gathers slightly wider (14px) around sill level to reveal the cozy cushion corner
      const gatherOut = Math.round(waist * (isRight ? 15 : 10));
      const innerEdge = isRight ? 253 + gatherOut : 66 - gatherOut;
      const xStart = isRight ? innerEdge : 0;
      const xEnd = isRight ? 319 : innerEdge;

      for (let x = xStart; x <= xEnd; x++) {
        if (inSafeZone(x, y)) {
          c.px(x, y, P.wall3);
          continue;
        }
        const distFromEdge = isRight ? x - innerEdge : innerEdge - x;
        const fold = (distFromEdge + Math.floor(y / 38)) % 10;
        let col;
        if (distFromEdge === 0) col = P.obs3;         // crisp soft-lit velvet edge
        else if (distFromEdge === 1) col = P.obs2;
        else if (fold === 0 || fold === 1) col = P.wall0;
        else if (fold === 2 || fold === 3) col = P.obs0;
        else if (fold === 4 || fold === 5) col = P.obs1;
        else if (fold === 6 || fold === 7) col = P.obs2;
        else if (fold === 8) col = P.plum0;           // whisper-quiet midnight plum velvet shadow
        else col = P.obs0;
        c.px(x, y, col);
      }
    }
    // Brass curtain tie-back sash wrapping cleanly across the gathered waist at y=106
    const waistAt106 = isRight ? 15 : 10;
    const edgeAt106 = isRight ? 253 + waistAt106 : 66 - waistAt106;
    const tx0 = isRight ? edgeAt106 : 0;
    const tw = isRight ? 320 - edgeAt106 : edgeAt106 + 1;
    c.rect(tx0, 105, tw, 2, P.brass0);
    c.hline(tx0 + 2, 105, Math.max(1, tw - 4), P.brass2);
    c.px(isRight ? tx0 + 1 : tx0 + tw - 2, 106, P.lamp);
  }

  paintCurtain(false);
  paintCurtain(true);

  // Subtle warm amber welcome lantern glow around the hanging lantern ONLY (never spills a floating blob below!)
  c.bayerGlow(
    48, 52, 15, 24,
    [
      { r: 0.30, c: P.glow3 },
      { r: 0.58, c: P.glow2 },
      { r: 0.84, c: P.glow1 },
      { r: 1.0,  c: P.glow0 },
    ],
    (x, y) => x < 63 && y < 94 && outsideSafeZone(x, y)
  );

  // Hanging welcome lantern bracket on left frame (x=40..52, y=32..39)
  // Connects directly to lantern mount (42, 38) -> lantern ring at (50, 38)!
  c.rect(40, 31, 3, 12, P.obs3);
  c.hline(42, 34, 9, P.brass1);
  c.hline(42, 35, 9, P.brass2);
  c.line(42, 40, 48, 35, P.brass0);
  c.rect(49, 35, 2, 3, P.lamp);

  // Cozy quilted burgundy sleeping cushion tucked neatly on the right sill corner (x=257..275, y=106..113)
  // Rests directly on the continuous sill (y=114) nestled against the draped right curtain!
  for (let y = 106; y <= 113; y++) {
    const pad = y < 109 ? (109 - y) : 0;
    const x0 = 257 + pad;
    const x1 = 275 - pad;
    for (let x = x0; x <= x1; x++) {
      let col = P.oxblood0;
      if (y === 106) col = P.oxblood2;
      else if (y === 107 || y === 108) col = P.oxblood1;
      else if (y >= 112) col = P.wood0;
      c.px(x, y, col);
    }
  }
  c.hline(258, 111, 17, P.brass0);
  c.px(262, 109, P.brass2);
  c.px(269, 109, P.brass2);
  c.hline(257, 114, 19, P.wood1); // grounded contact shadow on sill lip

  // Lower doorstep wainscoting & floor plinth (y=154..179) behind curtains
  for (let x = 58; x <= 261; x++) {
    c.px(x, 154, P.wood2);
    for (let y = 155; y < 163; y++) c.px(x, y, P.wood1);
    for (let y = 163; y < 180; y++) c.px(x, y, P.wood0);
  }

  return c;
}

// ---------------------------------------------------------------------------
// 5. Animated Props & FX Sprite Sheet (128x96, Non-Overlapping Regions)
// ---------------------------------------------------------------------------

function buildPropsFxSheet() {
  const c = new PixelCanvas(128, 96, CLEAR);

  // Semi-transparent warm glow & steam colors (handled cleanly by PNG-8 tRNS!)
  const glowA1 = hex('#FFF0C2', 190);
  const glowA2 = hex('#F2B866', 135);
  const glowA3 = hex('#C48A3B', 80);
  const glowA4 = hex('#8C561E', 42);
  const steamHi = hex('#ECE9E2', 145);
  const steamLo = hex('#A8ABB6', 78);

  // R1: Warm Desk Lamp Glow Pulse — (0, 0), 32x32, 3 frames (x: 0..95, y: 0..31)
  // Downward-weighted stepped 2x2 Bayer bloom originating under the lamp shade opening (y=12..31)
  for (let f = 0; f < 3; f++) {
    const ox = f * 32;
    const radScale = f === 0 ? 0.88 : (f === 1 ? 0.94 : 1.0);
    const cx = 16;
    const cy = 15;
    for (let y = 9; y < 32; y++) {
      for (let x = 0; x < 32; x++) {
        // Taper upward spill tightly so metal lamp shade stays crisp above y=12
        const yMul = y < cy ? 2.4 : 0.95;
        const dx = (x - cx) / (15 * radScale);
        const dy = ((y - cy) * yMul) / (15 * radScale);
        const d = Math.sqrt(dx * dx + dy * dy);
        if (d >= 1) continue;
        if (d < 0.28) {
          c.px(ox + x, y, bayer2(x, y, f === 2 ? 0.88 : 0.62) ? glowA1 : glowA2);
        } else if (d < 0.56) {
          if (bayer2(x, y, 0.72)) c.px(ox + x, y, glowA2);
          else c.px(ox + x, y, glowA3);
        } else if (d < 0.82) {
          if (bayer2(x, y, 0.48)) c.px(ox + x, y, glowA3);
          else if (bayer2(x + 1, y, 0.48)) c.px(ox + x, y, glowA4);
        } else {
          if (bayer2(x, y, 0.26)) c.px(ox + x, y, glowA4);
        }
      }
    }
  }

  // R2: Mochi FX Heart — (96, 0), 16x16, 2 frames (x: 96..127, y: 0..15)
  const heartFrames = [
    [
      '................',
      '................',
      '....kkk..kkk....',
      '...kRRrkkrRRk...',
      '..kRWWRkkRRRrk..',
      '..kRWRRRRRRRrk..',
      '..kRRRRRRRRrrk..',
      '...kRRRRRRRrk...',
      '....kRRRRRrk....',
      '.....kRRRrk.....',
      '......kRrk......',
      '.......kk.......',
      '................',
      '................',
      '................',
      '................',
    ],
    [
      '................',
      '...kkk....kkk...',
      '..kRRrk..kRRrk..',
      '.kRWWRkkkkRRRrk.',
      '.kRWRRRRRRRRRrk.',
      '.kRRRRRRRRRRRrk.',
      '..kRRRRRRRRRrk..',
      '...kRRRRRRRrk...',
      '....kRRRRRrk....',
      '.....kRRRrk.....',
      '......kRrk......',
      '.......kk.......',
      '................',
      '................',
      '................',
      '................',
    ],
  ];
  const fxKey = {
    k: P.obs5,
    R: P.redPin,
    r: P.rose,
    W: P.ink,
    g: P.lamp,
    w: P.lampHi,
    b: P.brass2,
    i: P.moon3,
    z: P.paper2,
    a: P.brass1,
    t: P.wood4,
  };
  function stampGrid(ox, oy, grid) {
    for (let y = 0; y < grid.length; y++) {
      for (let x = 0; x < grid[y].length; x++) {
        const ch = grid[y][x];
        if (ch !== '.' && fxKey[ch]) c.px(ox + x, oy + y, fxKey[ch]);
      }
    }
  }
  stampGrid(96, 0, heartFrames[0]);
  stampGrid(112, 0, heartFrames[1]);

  // R3: Mochi FX Sparkle — (96, 16), 16x16, 2 frames (x: 96..127, y: 16..31)
  const sparkleFrames = [
    [
      '................',
      '.......g........',
      '.......g........',
      '......gwg.......',
      '....ggwwwgg.....',
      '......gwg.......',
      '.......g........',
      '.......g........',
      '................',
      '...........g....',
      '..........gwg...',
      '...........g....',
      '...g............',
      '..gwg...........',
      '...g............',
      '................',
    ],
    [
      '................',
      '................',
      '.......g........',
      '......gwg.......',
      '.....gwwwg......',
      '......gwg.......',
      '.......g........',
      '................',
      '...........g....',
      '..........gwg...',
      '.........gwwwg..',
      '..........gwg...',
      '...........g....',
      '...g............',
      '...w............',
      '................',
    ],
  ];
  stampGrid(96, 16, sparkleFrames[0]);
  stampGrid(112, 16, sparkleFrames[1]);

  // R4: Library / Doorstep Lantern Sway & Flicker — (0, 32), 16x24, 4 frames (x: 0..63, y: 32..55)
  const swayDx = [0, 1, 0, -1];
  for (let f = 0; f < 4; f++) {
    const ox = f * 16;
    const oy = 32;
    const dx = swayDx[f];
    const bright = f === 1 || f === 2;

    // Soft Bayer warm halo behind lantern
    for (let y = 6; y < 22; y++) {
      for (let x = 1; x < 15; x++) {
        const d = Math.hypot(x - (8 + dx), y - 14) / 7.5;
        if (d < 1 && bayer2(x, y, (1 - d) * (bright ? 0.72 : 0.55))) {
          c.px(ox + x, oy + y, d < 0.55 ? glowA3 : glowA4);
        }
      }
    }
    // Top hook ring fixed at x=8, y=0 (connects to wall bracket!)
    c.rect(ox + 7, oy + 0, 2, 2, P.brass2);
    // Swaying chain (y=2..5)
    c.px(ox + 8, oy + 2, P.obs4);
    c.px(ox + 8 + Math.round(dx * 0.5), oy + 3, P.brass1);
    c.px(ox + 8 + dx, oy + 4, P.obs4);
    c.px(ox + 8 + dx, oy + 5, P.brass2);
    // Lantern roof cap (y=6..8)
    c.hline(ox + 6 + dx, oy + 6, 4, P.obs4);
    c.hline(ox + 5 + dx, oy + 7, 6, P.brass1);
    c.hline(ox + 4 + dx, oy + 8, 8, P.obs5);
    // Glass chamber & iron side bars (y=9..17)
    c.rect(ox + 5 + dx, oy + 9, 6, 8, bright ? P.lamp : P.brass2);
    c.rect(ox + 6 + dx, oy + 10, 4, 6, bright ? P.lampHi : P.lamp);
    c.px(ox + 7 + dx, oy + (bright ? 11 : 12), P.ink); // candle flame core
    c.vline(ox + 4 + dx, oy + 9, 8, P.obs5);
    c.vline(ox + 11 + dx, oy + 9, 8, P.obs5);
    // Lantern base & finial (y=17..20)
    c.hline(ox + 4 + dx, oy + 17, 8, P.obs5);
    c.hline(ox + 5 + dx, oy + 18, 6, P.brass1);
    c.hline(ox + 7 + dx, oy + 19, 2, P.brass2);
  }

  // R5: Mug Steam — (64, 32), 16x16, 4 frames (x: 64..127, y: 32..47)
  for (let f = 0; f < 4; f++) {
    const ox = 64 + f * 16;
    const oy = 32;
    for (let strand = 0; strand < 2; strand++) {
      const baseX = strand === 0 ? 5 : 10;
      for (let row = 0; row < 13; row++) {
        const y = 14 - row;
        const phase = (row + f * 2 + strand * 3) % 8;
        const sway = phase < 2 ? -1 : (phase < 4 ? 0 : (phase < 6 ? 1 : 0));
        // Break wisps gracefully near top
        if ((row + f) % 5 === 0 && row > 6) continue;
        const col = row < 7 ? steamHi : steamLo;
        c.px(ox + baseX + sway, oy + y, col);
        if (row > 2 && row < 9 && (row + f) % 2 === 0) {
          c.px(ox + baseX + sway + 1, oy + y, steamLo);
        }
      }
    }
  }

  // R6a: Window Sill Rain Splash — (64, 48), 16x8, 2 frames (x: 64..95, y: 48..55)
  for (let f = 0; f < 2; f++) {
    const ox = 64 + f * 16;
    const oy = 48;
    const spots = f === 0 ? [3, 11] : [7, 13];
    for (const sx of spots) {
      c.px(ox + sx, oy + 6, P.moon2);
      c.px(ox + sx - 1, oy + 5, P.moon3);
      c.px(ox + sx + 1, oy + 5, P.moon3);
      c.px(ox + sx - 2, oy + 3, P.moon2);
      c.px(ox + sx + 2, oy + 4, P.moon2);
    }
    // Falling incoming raindrop
    const dx = f === 0 ? 7 : 3;
    c.px(ox + dx, oy + 1, P.moon2);
    c.px(ox + dx - 1, oy + 3, P.moon3);
  }

  // R6b: Settings Oscilloscope Pulse — (96, 48), 16x8, 2 frames (x: 96..127, y: 48..55)
  const waveY = [4, 4, 3, 1, 5, 6, 4, 4, 4, 3, 2, 5, 4, 4, 4, 4];
  for (let f = 0; f < 2; f++) {
    const ox = 96 + f * 16;
    const oy = 48;
    // Subtle phosphor grid center line
    for (let x = 0; x < 16; x += 2) c.px(ox + x, oy + 4, P.sage0);
    for (let x = 0; x < 16; x++) {
      const wy = waveY[(x + f * 4) % 16];
      c.px(ox + x, oy + wy, P.sage3);
      if (wy < 7) c.px(ox + x, oy + wy + 1, P.sage1);
    }
  }

  // R7: Fairy Light Twinkle — (0, 56), 32x16, 4 frames (x: 0..127, y: 56..71)
  const bulbX = [4, 10, 16, 22, 27];
  const bulbY = [4, 7, 8, 7, 4];
  for (let f = 0; f < 4; f++) {
    const ox = f * 32;
    const oy = 56;
    // Catenary dark wire from (0,0) to (31,0)
    for (let x = 0; x < 32; x++) {
      const nx = (x - 15.5) / 15.5;
      const wy = Math.round((1 - nx * nx) * 7);
      c.px(ox + x, oy + wy, P.obs3);
    }
    // 5 twinkling warm bulbs
    for (let b = 0; b < bulbX.length; b++) {
      const bx = bulbX[b];
      const by = bulbY[b];
      const phase = (b + f) % 4;
      const isPeak = phase === 0;
      const isMid = phase === 1 || phase === 3;
      // Tiny Bayer glow around active bulbs
      if (isPeak || isMid) {
        for (let dy = -2; dy <= 2; dy++) {
          for (let dx = -2; dx <= 2; dx++) {
            const dist = Math.abs(dx) + Math.abs(dy);
            if (dist > 0 && dist <= (isPeak ? 3 : 2)) {
              c.px(ox + bx + dx, oy + by + dy, dist === 1 ? glowA2 : glowA4);
            }
          }
        }
      }
      c.px(ox + bx, oy + by - 1, P.brass1); // bulb socket
      c.px(ox + bx, oy + by, isPeak ? P.lampHi : (isMid ? P.lamp : P.brass0));
      c.px(ox + bx, oy + by + 1, isPeak ? P.lamp : P.brass0);
    }
  }

  // R8: Settings LED Blink — (0, 72), 16x16, 4 frames (x: 0..63, y: 72..87)
  const ledPos = [
    [3, 3], [8, 3], [12, 3],
    [3, 8], [8, 8], [12, 8],
    [3, 12], [8, 12], [12, 12],
  ];
  for (let f = 0; f < 4; f++) {
    const ox = f * 16;
    const oy = 72;
    ledPos.forEach(([lx, ly], idx) => {
      let col = P.obs2; // dark idle socket
      if (idx === 0) col = P.sage3;                              // power OK steady green
      else if (idx === 1) col = (f % 2 === 0) ? P.lamp : P.glow2; // warm activity blink
      else if (idx === 2) col = (f === 1 || f === 2) ? P.blueLed : P.cobalt0;
      else if (idx === 3) col = P.sage2;
      else if (idx === 4) col = (f === 3) ? P.lampHi : P.brass0;
      else if (idx === 5) col = (f === 0 || f === 2) ? P.sage3 : P.sage0;
      else if (idx === 6) col = (f === 2) ? P.redPin : P.oxblood0;
      else if (idx === 7) col = P.blueLed;
      else if (idx === 8) col = (f % 2 === 1) ? P.lamp : P.obs2;
      c.rect(ox + lx, oy + ly, 2, 2, col);
    });
  }

  // R9: Mochi FX Zzz — (64, 72), 16x16, 3 frames (x: 64..111, y: 72..87)
  const zzzFrames = [
    [
      '................',
      '................',
      '................',
      '................',
      '................',
      '................',
      '....kkkk........',
      '....kzzk........',
      '.....kzk........',
      '....kzk.........',
      '....kzzk........',
      '....kkkk........',
      '................',
      '................',
      '................',
      '................',
    ],
    [
      '................',
      '................',
      '.......kkkkk....',
      '.......kWWWk....',
      '.........kWk....',
      '........kWk.....',
      '.......kWWWk....',
      '.......kkkkk....',
      '..kkkk..........',
      '..kzzk..........',
      '...kzk..........',
      '..kzzk..........',
      '..kkkk..........',
      '................',
      '................',
      '................',
    ],
    [
      '......kkkkkk....',
      '......kWWWWk....',
      '.........kWk....',
      '........kWk.....',
      '.......kWk......',
      '......kWWWWk....',
      '......kkkkkk....',
      '................',
      '....kkkkk.......',
      '....kzzzk.......',
      '......kzk.......',
      '....kzzzk.......',
      '....kkkkk.......',
      '................',
      '................',
      '................',
    ],
  ];
  stampGrid(64, 72, zzzFrames[0]);
  stampGrid(80, 72, zzzFrames[1]);
  stampGrid(96, 72, zzzFrames[2]);

  // R10: Mochi FX Crumb — (112, 72), 16x16, 1 frame (x: 112..127, y: 72..87)
  const crumbFrame = [
    '................',
    '................',
    '................',
    '................',
    '.....kkk........',
    '....kgaak.......',
    '....katk........',
    '.....kk...kkk...',
    '.........kgak...',
    '...kkk....kk....',
    '..kgak..........',
    '..ktk....kkk....',
    '...k....katk....',
    '.........kk.....',
    '................',
    '................',
  ];
  stampGrid(112, 72, crumbFrame);

  // Pad: (0, 88), 128x8 strictly alpha=0
  c.rect(0, 88, 128, 8, CLEAR);

  return c;
}

// ---------------------------------------------------------------------------
// 6. Stretch-Safe Pixel UI Chrome Assets (public/ui/*)
// ---------------------------------------------------------------------------

function buildLedgeEdge() {
  // 24x6 indexed PNG-8, 3-slice horizontal (left 0..7, center stretch 8..15, right 16..23)
  const c = new PixelCanvas(24, 6);
  const c0 = hex('#000000');
  const cCorner = hex('#4B4459');
  const cRim = hex('#5C462D');
  const cGlint = hex('#8C683E');
  const cBevel = hex('#261E18');
  const cStep = hex('#14141B');
  const cBody = hex('#0C0C10');
  const cBase = hex('#07070A');

  c.hline(0, 0, 24, c0);

  // y=1: uniform center x=8..15 (#5C462D), outer corners (#4B4459), brass glints in caps
  c.hline(0, 1, 24, cRim);
  c.px(0, 1, cCorner); c.px(1, 1, cCorner);
  c.px(22, 1, cCorner); c.px(23, 1, cCorner);
  for (const gx of [3, 4, 6, 17, 19, 20]) c.px(gx, 1, cGlint);

  c.hline(0, 2, 24, cBevel);
  c.hline(0, 3, 24, cStep);
  c.hline(0, 4, 24, cBody);
  c.hline(0, 5, 24, cBase);
  return c;
}

function buildChatFrame() {
  // 24x24 indexed PNG-8 with tRNS semi-transparent center fill
  // 9-slice: border-image-slice: 8 fill; border-image-repeat: stretch
  const c = new PixelCanvas(24, 24, hex('#08080C', Math.round(0.92 * 255)));
  const cOuter = hex('#4B4459');
  const cTopCenter = hex('#F2B866');
  const cTopCorner = hex('#8F6B36');
  const cRivet = hex('#C48A3B');
  const cBevel = hex('#23232E');

  // Outer 1px perimeter
  c.hline(1, 0, 22, cOuter);
  c.hline(1, 23, 22, cOuter);
  c.vline(0, 1, 22, cOuter);
  c.vline(23, 1, 22, cOuter);

  // Transparent 1x1 notched outer corners
  c.px(0, 0, CLEAR);
  c.px(23, 0, CLEAR);
  c.px(0, 23, CLEAR);
  c.px(23, 23, CLEAR);

  // Inner chamfer corner closure pixels
  c.px(1, 1, cOuter);
  c.px(22, 1, cOuter);
  c.px(1, 22, cOuter);
  c.px(22, 22, cOuter);

  // Inner top 1px warm brass-amber rim (y=1, x=2..21; uniform x=8..15 for stretch safety!)
  for (let x = 2; x <= 21; x++) {
    c.px(x, 1, (x >= 5 && x <= 18) ? cTopCenter : cTopCorner);
  }

  // Inner side & bottom 1px bevel (#23232E — completely uniform on stretch bands)
  c.vline(1, 2, 20, cBevel);
  c.vline(22, 2, 20, cBevel);
  c.hline(2, 22, 20, cBevel);

  // 4 corner brass rivets inside the 8x8 corners
  c.px(2, 2, cRivet);
  c.px(21, 2, cRivet);
  c.px(2, 21, cRivet);
  c.px(21, 21, cRivet);

  return c;
}

function buildPanelFrame() {
  // 24x24 indexed PNG-8 — quieter obsidian sibling (no bright rivets)
  const c = new PixelCanvas(24, 24, hex('#0B0B0F', Math.round(0.86 * 255)));
  const cOuter = hex('#2D2B38');
  const cBevel = hex('#1A1A22');

  c.hline(1, 0, 22, cOuter);
  c.hline(1, 23, 22, cOuter);
  c.vline(0, 1, 22, cOuter);
  c.vline(23, 1, 22, cOuter);

  c.px(0, 0, CLEAR);
  c.px(23, 0, CLEAR);
  c.px(0, 23, CLEAR);
  c.px(23, 23, CLEAR);

  c.px(1, 1, cOuter);
  c.px(22, 1, cOuter);
  c.px(1, 22, cOuter);
  c.px(22, 22, cOuter);

  c.hline(2, 1, 20, cBevel);
  c.hline(2, 22, 20, cBevel);
  c.vline(1, 2, 20, cBevel);
  c.vline(22, 2, 20, cBevel);

  return c;
}

// ---------------------------------------------------------------------------
// 7. Tier 1 Persistent OLED Midnight Sky (Preview Composite Backing)
// ---------------------------------------------------------------------------

function buildTier1Sky() {
  const c = new PixelCanvas(320, 180, P.void);
  const skyMid = hex('#05070E');
  const skyHor = hex('#0A0F1D');
  const moonHalo = hex('#151D33');
  const moonCore = hex('#F4EFE6');
  const moonEdge = hex('#B8C5D8');
  const starDim = hex('#5B698A');
  const starMid = hex('#A8B8D8');
  const starHi = hex('#ECE9E2');
  const rainTail = hex('#2B3A5E');
  const rainTip = hex('#6E86B8');

  // Stepped Bayer sky bands (ASSETS_V2_MANIFEST §3.1)
  for (let y = 0; y < 180; y++) {
    for (let x = 0; x < 320; x++) {
      if (y <= 75) {
        c.px(x, y, P.void);
      } else if (y <= 111) {
        const t = (y - 75) / 36;
        const step = t < 0.33 ? 0.25 : (t < 0.66 ? 0.5 : 0.75);
        c.px(x, y, bayer2(x, y, step) ? skyMid : P.void);
      } else if (y <= 149) {
        const t = (y - 111) / 38;
        const step = t < 0.33 ? 0.25 : (t < 0.66 ? 0.5 : 0.75);
        c.px(x, y, bayer2(x, y, step) ? skyHor : skyMid);
      } else {
        const t = (y - 149) / 31;
        c.px(x, y, bayer2(x, y, 1 - t) ? skyMid : P.void);
      }
    }
  }

  // 12x12 Pixel Crescent Moon at (248, 20) -> center (254, 26)
  for (let y = 14; y <= 38; y++) {
    for (let x = 242; x <= 266; x++) {
      const d = Math.hypot(x + 0.5 - 254, y + 0.5 - 26);
      if (d > 6.0 && d <= 10.5 && bayer2(x, y, 1 - (d - 6) / 4.5)) {
        c.px(x, y, moonHalo);
      }
    }
  }
  for (let y = 20; y < 32; y++) {
    for (let x = 248; x < 260; x++) {
      const dMain = Math.hypot(x + 0.5 - 254, y + 0.5 - 26);
      const dCut = Math.hypot(x + 0.5 - 257.2, y + 0.5 - 24.4);
      if (dMain <= 5.6 && dCut > 4.6) {
        c.px(x, y, dMain > 4.5 ? moonEdge : moonCore);
      }
    }
  }

  // 28 deterministic twinkling stars across y=6..124 (avoiding moon halo)
  let seed = 42019;
  const rnd = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 0xffffffff;
  };
  let placed = 0;
  while (placed < 28) {
    const sx = 6 + Math.floor(rnd() * 308);
    const sy = 6 + Math.floor(rnd() * 116);
    if (Math.hypot(sx - 254, sy - 26) < 16) continue;
    const kind = placed % 7;
    if (placed < 4) {
      // Hero 3x3 cross twinkle star
      c.px(sx, sy, starHi);
      c.px(sx - 1, sy, starDim); c.px(sx + 1, sy, starDim);
      c.px(sx, sy - 1, starDim); c.px(sx, sy + 1, starDim);
    } else {
      c.px(sx, sy, kind < 2 ? starHi : (kind < 5 ? starMid : starDim));
    }
    placed++;
  }

  // 24 subtle slanted midnight pixel rain streaks
  for (let i = 0; i < 24; i++) {
    const rx = 8 + Math.floor(rnd() * 304);
    const ry = 8 + Math.floor(rnd() * 136);
    c.px(rx + 1, ry, rainTail);
    c.px(rx + 1, ry + 1, rainTail);
    c.px(rx, ry + 2, rainTail);
    c.px(rx, ry + 3, rainTip);
  }

  return c;
}

// ---------------------------------------------------------------------------
// 8. Minimal Crisp 5x7 Pixel Bitmap Font (For Preview Labels Only)
// ---------------------------------------------------------------------------

const FONT_5X7 = {
  ' ': ['000','000','000','000','000'],
  '.': ['000','000','000','000','010'],
  '/': ['001','001','010','100','100'],
  '-': ['000','000','111','000','000'],
  '#': ['01010','11111','01010','11111','01010'],
  '(': ['01','10','10','10','01'],
  ')': ['10','01','01','01','10'],
  '@': ['0110','1001','1011','1000','0111'],
  '0': ['111','101','101','101','111'],
  '1': ['010','110','010','010','111'],
  '2': ['111','001','111','100','111'],
  '3': ['111','001','111','001','111'],
  '4': ['101','101','111','001','001'],
  '5': ['111','100','111','001','111'],
  '6': ['111','100','111','101','111'],
  '7': ['111','001','010','010','010'],
  '8': ['111','101','111','101','111'],
  '9': ['111','101','111','001','111'],
  'A': ['010','101','111','101','101'],
  'B': ['110','101','110','101','110'],
  'C': ['111','100','100','100','111'],
  'D': ['110','101','101','101','110'],
  'E': ['111','100','110','100','111'],
  'F': ['111','100','110','100','100'],
  'G': ['111','100','101','101','111'],
  'H': ['101','101','111','101','101'],
  'I': ['111','010','010','010','111'],
  'J': ['001','001','001','101','111'],
  'K': ['101','101','110','101','101'],
  'L': ['100','100','100','100','111'],
  'M': ['10001','11011','10101','10001','10001'],
  'N': ['1001','1101','1011','1001','1001'],
  'O': ['111','101','101','101','111'],
  'P': ['111','101','111','100','100'],
  'Q': ['111','101','101','111','001'],
  'R': ['110','101','110','101','101'],
  'S': ['111','100','111','001','111'],
  'T': ['111','010','010','010','010'],
  'U': ['101','101','101','101','111'],
  'V': ['101','101','101','101','010'],
  'W': ['10001','10001','10101','11011','10001'],
  'X': ['101','101','010','101','101'],
  'Y': ['101','101','010','010','010'],
  'Z': ['111','001','010','100','111'],
};

function drawPixelText(canvas, text, x, y, color, scale = 2) {
  let curX = x;
  for (const ch of text.toUpperCase()) {
    const g = FONT_5X7[ch] || FONT_5X7[' '];
    for (let r = 0; r < g.length; r++) {
      for (let col = 0; col < g[r].length; col++) {
        if (g[r][col] === '1') {
          canvas.rect(curX + col * scale, y + r * scale, scale, scale, color);
        }
      }
    }
    curX += (g[0].length + 1) * scale;
  }
}

// ---------------------------------------------------------------------------
// 9. Build, Write, Audit & Composite Preview Pipeline
// ---------------------------------------------------------------------------

const ROOM_SPECS = [
  {
    name: 'desk.png',
    label: '1. / DESK',
    builder: buildDeskRoom,
    maxBytes: 7168,
    cutouts: [
      { x: 14, y: 14, w: 44, h: 58 },
      { x: 232, y: 12, w: 68, h: 62 },
    ],
    props: [
      { sx: 0, sy: 0, sw: 32, sh: 32, dx: 264, dy: 82 },    // Lamp glow pulse f0
      { sx: 64, sy: 32, sw: 16, sh: 16, dx: 258, dy: 126 }, // Mug steam f0
      { sx: 64, sy: 48, sw: 16, sh: 8, dx: 242, dy: 70 },   // Sill rain splash f0
    ],
  },
  {
    name: 'library.png',
    label: '2. /LIBRARY LIBRARY',
    builder: buildLibraryRoom,
    maxBytes: 7680,
    cutouts: [{ x: 126, y: 8, w: 68, h: 44 }],
    props: [
      { sx: 0, sy: 32, sw: 16, sh: 24, dx: 52, dy: 22 },    // Library lantern f0
    ],
  },
  {
    name: 'notes.png',
    label: '3. /NOTES WRITING NOOK',
    builder: buildNotesRoom,
    maxBytes: 6656,
    cutouts: [{ x: 266, y: 16, w: 40, h: 88 }],
    props: [
      { sx: 0, sy: 0, sw: 32, sh: 32, dx: 16, dy: 88 },     // Banker's lamp glow f0
    ],
  },
  {
    name: 'board.png',
    label: '4. /BOARD WORKSHOP BOARD',
    builder: buildBoardRoom,
    maxBytes: 6656,
    cutouts: [
      { x: 24, y: 8, w: 46, h: 20 },
      { x: 137, y: 8, w: 46, h: 20 },
      { x: 250, y: 8, w: 46, h: 20 },
    ],
    props: [
      { sx: 0, sy: 56, sw: 32, sh: 16, dx: 18, dy: 28 },    // Left fairy lights f0
      { sx: 0, sy: 56, sw: 32, sh: 16, dx: 270, dy: 28 },   // Right fairy lights f0
    ],
  },
  {
    name: 'settings.png',
    label: '5. /SETTINGS TECH CORNER',
    builder: buildSettingsRoom,
    maxBytes: 6656,
    cutouts: [{ x: 268, y: 20, w: 32, h: 32 }],
    props: [
      { sx: 0, sy: 72, sw: 16, sh: 16, dx: 18, dy: 96 },    // Settings LED blink f0
      { sx: 96, sy: 48, sw: 16, sh: 8, dx: 18, dy: 118 },   // Oscilloscope pulse f0
    ],
  },
  {
    name: 'login.png',
    label: '6. /LOGIN MIDNIGHT DOORSTEP',
    builder: buildLoginRoom,
    maxBytes: 7168,
    cutouts: [{ x: 68, y: 18, w: 184, h: 96 }],
    props: [
      { sx: 0, sy: 32, sw: 16, sh: 24, dx: 42, dy: 38 },    // Doorstep lantern f0
    ],
  },
];

function auditRoomCanvas(spec, canvas, paletteCount, byteLen) {
  if (canvas.width !== 320 || canvas.height !== 180) {
    throw new Error(`${spec.name}: expected 320x180, got ${canvas.width}x${canvas.height}`);
  }
  if (paletteCount > 48) {
    throw new Error(`${spec.name}: palette ${paletteCount} exceeds 48-color cap`);
  }
  if (byteLen > spec.maxBytes) {
    throw new Error(`${spec.name}: size ${byteLen} B exceeds cap ${spec.maxBytes} B`);
  }

  // Strict center legibility audit: x=64..256, y=26..152 opaque pixels <= #08090D (R<=8, G<=9, B<=13)
  for (let y = 26; y <= 152; y++) {
    for (let x = 64; x <= 256; x++) {
      const [r, g, b, a] = canvas.get(x, y);
      if (a > 0 && (r > 8 || g > 9 || b > 13)) {
        throw new Error(
          `${spec.name}: safe-zone legibility violation at (${x},${y}) = rgba(${r},${g},${b},${a}) > #08090D`
        );
      }
    }
  }

  // Verify non-zero alpha=0 pixels inside each cutout rect
  for (const rect of spec.cutouts) {
    let transparentCount = 0;
    for (let y = rect.y; y < rect.y + rect.h; y++) {
      for (let x = rect.x; x < rect.x + rect.w; x++) {
        if (canvas.get(x, y)[3] === 0) transparentCount++;
      }
    }
    if (transparentCount === 0) {
      throw new Error(`${spec.name}: zero alpha=0 pixels inside cutout (${rect.x},${rect.y},${rect.w},${rect.h})`);
    }
  }
}

function auditStretchChrome(name, canvas, mode) {
  if (mode === 'ledge') {
    for (let y = 0; y < 6; y++) {
      const ref = canvas.get(8, y).join(',');
      for (let x = 9; x <= 15; x++) {
        if (canvas.get(x, y).join(',') !== ref) {
          throw new Error(`${name}: non-uniform stretch center at (${x},${y})`);
        }
      }
    }
  } else {
    // 24x24 9-slice with slice=8
    for (let y = 0; y < 24; y++) {
      if (y < 8 || y >= 16) {
        const ref = canvas.get(8, y).join(',');
        for (let x = 9; x <= 15; x++) {
          if (canvas.get(x, y).join(',') !== ref) {
            throw new Error(`${name}: non-uniform horizontal stretch band at (${x},${y})`);
          }
        }
      }
    }
    for (let x = 0; x < 24; x++) {
      if (x < 8 || x >= 16) {
        const ref = canvas.get(x, 8).join(',');
        for (let y = 9; y <= 15; y++) {
          if (canvas.get(x, y).join(',') !== ref) {
            throw new Error(`${name}: non-uniform vertical stretch band at (${x},${y})`);
          }
        }
      }
    }
    const centerRef = canvas.get(8, 8).join(',');
    for (let y = 8; y <= 15; y++) {
      for (let x = 8; x <= 15; x++) {
        if (canvas.get(x, y).join(',') !== centerRef) {
          throw new Error(`${name}: non-uniform 9-slice center fill at (${x},${y})`);
        }
      }
    }
  }
}

function buildCompositePreview(rooms, propsCanvas, uiAssets) {
  const sky = buildTier1Sky();
  const tileW = 640; // 320 * 2x
  const tileH = 360; // 180 * 2x
  const gutter = 24;
  const headerH = 22;
  const cols = 2;
  const rows = 3;

  const gridW = gutter + cols * (tileW + gutter);
  const gridH = gutter + rows * (tileH + headerH + gutter);
  const footerH = 236;

  const preview = new PixelCanvas(gridW, gridH + footerH, P.void);

  rooms.forEach(({ spec, canvas }, idx) => {
    const col = idx % cols;
    const row = Math.floor(idx / cols);
    const ox = gutter + col * (tileW + gutter);
    const oy = gutter + row * (tileH + headerH + gutter);

    // Header label
    drawPixelText(preview, spec.label, ox, oy + 4, P.lamp, 2);

    // Composite: Tier 1 Sky -> Tier 2 Room PNG -> Frame 0 Mounted Props (at 2x)
    const comp = new PixelCanvas(320, 180, P.void);
    comp.blit(sky, 0, 0, 0, 0, 320, 180, 1, false);
    comp.blit(canvas, 0, 0, 0, 0, 320, 180, 1, true);
    for (const pr of spec.props) {
      comp.blit(propsCanvas, pr.dx, pr.dy, pr.sx, pr.sy, pr.sw, pr.sh, 1, true);
    }

    const tileY = oy + headerH;
    preview.blit(comp, ox, tileY, 0, 0, 320, 180, 2, false);
    preview.strokeRect(ox - 1, tileY - 1, tileW + 2, tileH + 2, P.obs2, 1);

    // Subtle corner tick markers showing the verified safe legibility corridor (64..256, 26..152)
    const sx0 = ox + 64 * 2, sy0 = tileY + 26 * 2;
    const sx1 = ox + 256 * 2, sy1 = tileY + 152 * 2;
    const tick = hex('#242736');
    preview.hline(sx0, sy0, 8, tick); preview.vline(sx0, sy0, 8, tick);
    preview.hline(sx1 - 7, sy0, 8, tick); preview.vline(sx1, sy0, 8, tick);
    preview.hline(sx0, sy1, 8, tick); preview.vline(sx0, sy1 - 7, 8, tick);
    preview.hline(sx1 - 7, sy1, 8, tick); preview.vline(sx1, sy1 - 7, 8, tick);
  });

  // Bottom Reference Strip
  const fy = gridH + 4;
  preview.hline(gutter, fy - 4, gridW - gutter * 2, P.obs2);

  // 1) OLED Surface Ladder Swatches
  drawPixelText(preview, 'OLED SURFACE LADDER', gutter, fy + 6, P.ink, 2);
  const swatches = [
    ['#000000', 'VOID'],
    ['#060608', 'INSET'],
    ['#0B0B0F', 'DESK'],
    ['#121217', 'SURF'],
    ['#191920', 'ELEV'],
    ['#F2B866', 'LAMP'],
    ['#ECE9E2', 'INK'],
  ];
  swatches.forEach(([h, lbl], i) => {
    const sx = gutter + i * 74;
    const sy = fy + 26;
    preview.rect(sx, sy, 62, 34, hex(h));
    preview.strokeRect(sx, sy, 62, 34, P.obs4, 1);
    drawPixelText(preview, h, sx, sy + 40, P.paper1, 1);
    drawPixelText(preview, lbl, sx, sy + 50, P.obs6, 1);
  });

  // 2) 4x Zoomed Pixel UI Chrome Previews
  const chromeX = gutter;
  const chromeY = fy + 98;
  drawPixelText(preview, 'PIXEL UI CHROME (4X)', chromeX, chromeY, P.ink, 2);

  // ledge-edge.png @ 4x (96x24)
  preview.rect(chromeX, chromeY + 24, 96, 24, P.void);
  preview.blit(uiAssets.ledge, chromeX, chromeY + 24, 0, 0, 24, 6, 4, true);
  preview.strokeRect(chromeX - 1, chromeY + 23, 98, 26, P.obs2, 1);
  drawPixelText(preview, 'LEDGE 24X6', chromeX, chromeY + 56, P.paper1, 1);

  // chat-frame.png @ 4x (96x96) over dark midnight checkerboard to show notched corners & alpha
  const cx2 = chromeX + 130;
  for (let y = 0; y < 96; y += 8) {
    for (let x = 0; x < 96; x += 8) {
      preview.rect(cx2 + x, chromeY + 20 + y, 8, 8, ((x + y) / 8) % 2 === 0 ? hex('#121626') : hex('#1B2138'));
    }
  }
  preview.blit(uiAssets.chat, cx2, chromeY + 20, 0, 0, 24, 24, 4, true);
  drawPixelText(preview, 'CHAT 24X24', cx2, chromeY + 120, P.paper1, 1);

  // panel-frame.png @ 4x (96x96)
  const cx3 = cx2 + 130;
  for (let y = 0; y < 96; y += 8) {
    for (let x = 0; x < 96; x += 8) {
      preview.rect(cx3 + x, chromeY + 20 + y, 8, 8, ((x + y) / 8) % 2 === 0 ? hex('#121626') : hex('#1B2138'));
    }
  }
  preview.blit(uiAssets.panel, cx3, chromeY + 20, 0, 0, 24, 24, 4, true);
  drawPixelText(preview, 'PANEL 24X24', cx3, chromeY + 120, P.paper1, 1);

  // 3) 2x Preview of props-fx.png (256x192) on #000000
  const pxX = gridW - gutter - 256 - 24;
  const pxY = fy + 6;
  drawPixelText(preview, 'PROPS-FX.PNG (128X96 @ 2X)', pxX, pxY, P.ink, 2);
  preview.rect(pxX, pxY + 22, 256, 192, P.void);
  preview.blit(propsCanvas, pxX, pxY + 22, 0, 0, 128, 96, 2, true);
  preview.strokeRect(pxX - 1, pxY + 21, 258, 194, P.obs3, 1);

  return preview;
}

function main() {
  const report = [];
  let totalRuntimeBytes = 0;

  // 1. Rooms
  const builtRooms = [];
  for (const spec of ROOM_SPECS) {
    const canvas = spec.builder();
    const { buffer, paletteCount } = encodeIndexedPNG8(canvas);
    auditRoomCanvas(spec, canvas, paletteCount, buffer.length);
    const outPath = path.join(OUT_SCENES, spec.name);
    fs.writeFileSync(outPath, buffer);
    totalRuntimeBytes += buffer.length;
    builtRooms.push({ spec, canvas });
    report.push({
      file: `public/scenes/${spec.name}`,
      dims: `${canvas.width}x${canvas.height}`,
      bytes: buffer.length,
      cap: spec.maxBytes,
      palette: paletteCount,
    });
  }

  // 2. props-fx.png
  const propsCanvas = buildPropsFxSheet();
  // Audit transparent bottom guard y=88..95
  for (let y = 88; y < 96; y++) {
    for (let x = 0; x < 128; x++) {
      if (propsCanvas.get(x, y)[3] !== 0) {
        throw new Error(`props-fx.png: non-transparent pixel in bottom guard at (${x},${y})`);
      }
    }
  }
  const propsPng = encodeIndexedPNG8(propsCanvas);
  if (propsPng.buffer.length > 4608) {
    throw new Error(`props-fx.png: size ${propsPng.buffer.length} B exceeds cap 4608 B`);
  }
  fs.writeFileSync(path.join(OUT_SCENES, 'props-fx.png'), propsPng.buffer);
  totalRuntimeBytes += propsPng.buffer.length;
  report.push({
    file: 'public/scenes/props-fx.png',
    dims: '128x96',
    bytes: propsPng.buffer.length,
    cap: 4608,
    palette: propsPng.paletteCount,
  });

  // 3. UI Chrome
  const ledgeCanvas = buildLedgeEdge();
  auditStretchChrome('ledge-edge.png', ledgeCanvas, 'ledge');
  const ledgePng = encodeIndexedPNG8(ledgeCanvas);
  if (ledgePng.buffer.length > 512) {
    throw new Error(`ledge-edge.png: size ${ledgePng.buffer.length} B exceeds cap 512 B`);
  }
  fs.writeFileSync(path.join(OUT_UI, 'ledge-edge.png'), ledgePng.buffer);
  totalRuntimeBytes += ledgePng.buffer.length;
  report.push({
    file: 'public/ui/ledge-edge.png',
    dims: '24x6',
    bytes: ledgePng.buffer.length,
    cap: 512,
    palette: ledgePng.paletteCount,
  });

  const chatCanvas = buildChatFrame();
  auditStretchChrome('chat-frame.png', chatCanvas, '9slice');
  const chatPng = encodeIndexedPNG8(chatCanvas);
  if (chatPng.buffer.length > 1024) {
    throw new Error(`chat-frame.png: size ${chatPng.buffer.length} B exceeds cap 1024 B`);
  }
  fs.writeFileSync(path.join(OUT_UI, 'chat-frame.png'), chatPng.buffer);
  totalRuntimeBytes += chatPng.buffer.length;
  report.push({
    file: 'public/ui/chat-frame.png',
    dims: '24x24',
    bytes: chatPng.buffer.length,
    cap: 1024,
    palette: chatPng.paletteCount,
  });

  const panelCanvas = buildPanelFrame();
  auditStretchChrome('panel-frame.png', panelCanvas, '9slice');
  const panelPng = encodeIndexedPNG8(panelCanvas);
  if (panelPng.buffer.length > 1024) {
    throw new Error(`panel-frame.png: size ${panelPng.buffer.length} B exceeds cap 1024 B`);
  }
  fs.writeFileSync(path.join(OUT_UI, 'panel-frame.png'), panelPng.buffer);
  totalRuntimeBytes += panelPng.buffer.length;
  report.push({
    file: 'public/ui/panel-frame.png',
    dims: '24x24',
    bytes: panelPng.buffer.length,
    cap: 1024,
    palette: panelPng.paletteCount,
  });

  // Combined budget check (<= 49,152 B / 48.0 KB)
  if (totalRuntimeBytes > 49152) {
    throw new Error(`Combined runtime assets ${totalRuntimeBytes} B exceed 49152 B cap`);
  }

  // 4. Composite OLED Preview Sheet (outside arisium/public/)
  const previewCanvas = buildCompositePreview(builtRooms, propsCanvas, {
    ledge: ledgeCanvas,
    chat: chatCanvas,
    panel: panelCanvas,
  });
  const previewBuf = encodePreviewPNG(previewCanvas);
  const previewPath = path.join(OUT_PREVIEWS, 'pixel-scenes-oled-preview.png');
  fs.writeFileSync(previewPath, previewBuf);

  // Print Audit Summary
  console.log('=== Arisium Pass 10 Pixel Scenery & Chrome Audit ===');
  for (const r of report) {
    console.log(
      `${r.file.padEnd(32)} ${r.dims.padEnd(9)} ${String(r.bytes).padStart(6)} B / ${String(r.cap).padStart(5)} B  palette=${r.palette}`
    );
  }
  console.log('-'.repeat(72));
  console.log(
    `TOTAL runtime assets: ${totalRuntimeBytes} B (${(totalRuntimeBytes / 1024).toFixed(2)} KB) / 48.00 KB cap — PASS`
  );
  console.log(
    `Preview contact sheet: ${previewPath} (${previewCanvas.width}x${previewCanvas.height}, ${previewBuf.length} B)`
  );
}

main();
