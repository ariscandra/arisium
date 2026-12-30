#!/usr/bin/env node
/**
 * Compiles & validates `mochi-persian.pal.json` + free-standing `16x12` pixel bowl
 * into self-hosted TypeScript runtime modules and 6x sign-off preview PNGs.
 *
 * Zero external dependencies (Node 18+ built-in fs, path, zlib).
 */
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ARISIUM_ROOT = path.resolve(__dirname, '..');
const REPO_ROOT = path.resolve(ARISIUM_ROOT, '..');
const PAL_PATH = path.join(__dirname, 'mochi-persian.pal.json');
const PERSIAN_TS_OUT = path.join(ARISIUM_ROOT, 'src', 'lib', 'mochi', 'persian-pal-data.ts');
const BOWL_TS_OUT = path.join(ARISIUM_ROOT, 'src', 'lib', 'mochi', 'bowl-pal-data.ts');
const PREVIEW_DIR = path.join(REPO_ROOT, 'docs', 'revision', 'previews');
const PERSIAN_PREVIEW_OUT = path.join(PREVIEW_DIR, 'mochi-persian-sheet.png');
const BOWL_PREVIEW_OUT = path.join(PREVIEW_DIR, 'bowl-states.png');

// ---------------- Canonical Clip Metadata (ASSETS_V2_MANIFEST.md §1.5) ----------------

const CLIP_META = [
  {
    key: 'IDLE_SIT',
    palKey: 'idle',
    posture: 'sit_front',
    frameDurationMs: 320,
    loop: true,
    tickMs: 100,
    crownAnchor: { x: 16, y: 7, upright: true },
  },
  {
    key: 'BLINK',
    palKey: 'blink',
    posture: 'sit_front',
    frameDurationMs: 110,
    loop: false,
    tickMs: 100,
    crownAnchor: { x: 16, y: 7, upright: true },
  },
  {
    key: 'EAR_TWITCH',
    palKey: 'ear_twitch',
    posture: 'sit_front',
    frameDurationMs: 110,
    loop: false,
    tickMs: 100,
    crownAnchor: { x: 16, y: 7, upright: true },
  },
  {
    key: 'WALK',
    palKey: 'walk',
    posture: 'stand_side',
    frameDurationMs: 140,
    loop: true,
    tickMs: 33,
    crownAnchor: { x: 18, y: 8, upright: true },
  },
  {
    key: 'TROT',
    palKey: 'trot',
    posture: 'stand_side',
    frameDurationMs: 90,
    loop: true,
    tickMs: 33,
    crownAnchor: { x: 19, y: 7, upright: true },
  },
  {
    key: 'HOP',
    palKey: 'hop',
    posture: 'stand_side',
    frameDurationMs: 100,
    loop: false,
    tickMs: 33,
    crownAnchor: { x: 17, y: 7, upright: true },
    frameCrownAnchors: [
      { x: 17, y: 10, upright: true },
      { x: 17, y: 6, upright: true },
      { x: 17, y: 7, upright: true },
      { x: 17, y: 9, upright: true },
    ],
  },
  {
    key: 'EAT',
    palKey: 'eat',
    posture: 'stand_side',
    frameDurationMs: 180,
    loop: true,
    tickMs: 33,
    crownAnchor: { x: 20, y: 12, upright: true },
  },
  {
    key: 'PET_PURR',
    palKey: 'pet_purr',
    posture: 'sit_front',
    frameDurationMs: 220,
    loop: true,
    tickMs: 100,
    crownAnchor: { x: 16, y: 8, upright: true },
  },
  {
    key: 'STRETCH',
    palKey: 'stretch',
    posture: 'stand_side',
    frameDurationMs: 210,
    loop: false,
    tickMs: 100,
    crownAnchor: { x: 20, y: 11, upright: true },
  },
  {
    key: 'CURL_SLEEP',
    palKey: 'curl_sleep',
    posture: 'loaf_curl',
    frameDurationMs: 650,
    loop: true,
    tickMs: 250,
    crownAnchor: { x: 16, y: 14, upright: true },
  },
  {
    key: 'BELLY_UP',
    palKey: 'belly_up',
    posture: 'belly_up',
    frameDurationMs: 260,
    loop: true,
    tickMs: 100,
    crownAnchor: { x: 18, y: 14, upright: false },
  },
  {
    key: 'HELD',
    palKey: 'held',
    posture: 'stand_side',
    frameDurationMs: 220,
    loop: true,
    tickMs: 33,
    crownAnchor: { x: 16, y: 6, upright: true },
  },
  {
    key: 'ATTENTIVE_CHAT',
    palKey: 'attentive_chat',
    posture: 'sit_front',
    frameDurationMs: 220,
    loop: true,
    tickMs: 100,
    crownAnchor: { x: 16, y: 7, upright: true },
  },
  {
    key: 'ALERT_LOOK',
    palKey: 'alert_look',
    posture: 'sit_front',
    frameDurationMs: 160,
    loop: false,
    tickMs: 33,
    crownAnchor: { x: 16, y: 6, upright: true },
  },
];

// All 29 MochiAnimState values mapped cleanly (ASSETS_V2_MANIFEST.md §1.7)
const MOCHI_STATE_TO_CLIP = {
  IDLE_SIT: 'IDLE_SIT',
  PERCH: 'IDLE_SIT',
  BLINK: 'BLINK',
  WALK: 'WALK',
  TROT: 'TROT',
  CROUCH: 'HOP',
  POUNCE: 'HOP',
  JUMP_JOY: 'HOP',
  LAND: 'HOP',
  EAT_TREAT: 'EAT',
  PURR: 'PET_PURR',
  KNEAD: 'PET_PURR',
  GROOM: 'PET_PURR',
  WAKE_STRETCH: 'STRETCH',
  YAWN: 'STRETCH',
  CURL_SLEEP: 'CURL_SLEEP',
  LOAF: 'CURL_SLEEP',
  LIE_DOWN: 'CURL_SLEEP',
  WAKE_UP: 'CURL_SLEEP',
  BELLY_UP: 'BELLY_UP',
  ROLL_OVER: 'BELLY_UP',
  ROLL_BACK: 'BELLY_UP',
  HELD: 'HELD',
  FALL: 'HELD',
  ATTENTIVE_CHAT: 'ATTENTIVE_CHAT',
  MEOW_CHAT: 'ATTENTIVE_CHAT',
  THINKING: 'ATTENTIVE_CHAT',
  CURIOUS_LOOK: 'ALERT_LOOK',
  STARTLED_ALERT: 'ALERT_LOOK',
};

const PERSIAN_AMBER_EYE_OVERRIDES = {
  b: '#D99438',
  c: '#FFE08A',
};

// ---------------- 16x16 Persian Head Icon (MOCHI_HEAD_16) ----------------
// Matching sculpted 10-color Persian palette, tufted cheeks, :3 mouth, jewel sapphire eyes.
const MOCHI_HEAD_16 = [
  '................',
  '..kk........kk..',
  '.kwrk......krwk.',
  '.kwtkkkkkkkktwk.',
  '.kmwmwswmswmwmk.',
  'kmwsmwssmswsmwmk',
  'kmwppcwwcppwmmmk',
  'kmwbpbrrbpbwmwmk',
  'ksmwwtwtwwmwmmsk',
  '.kssmmwwwwmmssk.',
  '..kssmwwwwmssk..',
  '...kkdssssdkk...',
  '.....kkkkkk.....',
  '................',
  '................',
  '................',
];

// ---------------- 16x16 Baked Floating FX (MOCHI_FX_PAL) ----------------
const MOCHI_FX_PALETTE = {
  k: '#4B4459',
  w: '#FFFFFF',
  r: '#F7B4C4',
  h: '#FF6B8B',
  f: '#F2B866',
  g: '#C48A3B',
  b: '#3E9BFF',
  c: '#A4DBFF',
  s: '#DCE3EE',
};

const MOCHI_FX_PAL = {
  heart: {
    frameDurationMs: 360,
    frames: [
      [
        '................',
        '................',
        '................',
        '...kkk....kkk...',
        '..khhhk..khhhk..',
        '.khrwhhkkhhhhhk.',
        '.khwhhhhhhhhhhk.',
        '.khhhhhhhhhhhhk.',
        '..khhhhhhhhhhk..',
        '...khhhhhhhhk...',
        '....khhhhhhk....',
        '.....khhhhk.....',
        '......khhk......',
        '.......kk.......',
        '................',
        '................',
      ],
      [
        '................',
        '................',
        '....kk....kk....',
        '...khhk..khhk...',
        '..khrwhkkhhhhk..',
        '..khhhhhhhhhhk..',
        '..khhhhhhhhhhk..',
        '...khhhhhhhhk...',
        '....khhhhhhk....',
        '.....khhhhk.....',
        '......khhk......',
        '.......kk.......',
        '................',
        '................',
        '................',
        '................',
      ],
    ],
  },
  zzz: {
    frameDurationMs: 700,
    frames: [
      [
        '................',
        '................',
        '................',
        '................',
        '................',
        '................',
        '................',
        '................',
        '.....kkkkkk.....',
        '.....kcccck.....',
        '.......kck......',
        '......kck.......',
        '.....kcccck.....',
        '.....kkkkkk.....',
        '................',
        '................',
      ],
      [
        '................',
        '................',
        '................',
        '.......kkkkk....',
        '.......kccck....',
        '........kck.....',
        '.......kccck....',
        '.......kkkkk....',
        '...kkkkk........',
        '...ksssk........',
        '....ksk.........',
        '...ksssk........',
        '...kkkkk........',
        '................',
        '................',
        '................',
      ],
      [
        '................',
        '.........kkkkk..',
        '.........kwwwk..',
        '..........kwk...',
        '.........kwwwk..',
        '.........kkkkk..',
        '....kkkkk.......',
        '....kccck.......',
        '.....kck........',
        '....kccck.......',
        '....kkkkk.......',
        '................',
        '................',
        '................',
        '................',
        '................',
      ],
    ],
  },
  sparkle: {
    frameDurationMs: 220,
    frames: [
      [
        '................',
        '.......ff.......',
        '.......ff.......',
        '......fwwf......',
        '.....ffwwff.....',
        '....ffwwwwff....',
        '..fffwwwwwwfff..',
        '.ffffwwwwwwffff.',
        '..fffwwwwwwfff..',
        '....ffwwwwff....',
        '.....ffwwff.....',
        '......fwwf......',
        '.......ff.......',
        '.......ff.......',
        '................',
        '................',
      ],
      [
        '................',
        '................',
        '................',
        '.......ff.......',
        '......fwwf......',
        '.....fwwwwf.....',
        '...fffwwwwfff...',
        '.....fwwwwf.....',
        '......fwwf......',
        '.......ff.......',
        '................',
        '................',
        '................',
        '................',
        '................',
        '................',
      ],
    ],
  },
  crumb: {
    frameDurationMs: 1000,
    frames: [
      [
        '................',
        '................',
        '................',
        '................',
        '................',
        '................',
        '......kkkk......',
        '.....kfffgk.....',
        '....kffggggk....',
        '....kggggggk....',
        '.....kkkkkk.....',
        '................',
        '................',
        '................',
        '................',
        '................',
      ],
    ],
  },
  alert: {
    frameDurationMs: 260,
    frames: [
      [
        '................',
        '......kkkk......',
        '.....kffffk.....',
        '.....kfwwfk.....',
        '.....kfwwfk.....',
        '.....kffffk.....',
        '......kffk......',
        '......kffk......',
        '......kkkk......',
        '................',
        '......kkkk......',
        '......kffk......',
        '......kffk......',
        '......kkkk......',
        '................',
        '................',
      ],
      [
        '......kkkk......',
        '.....kffffk.....',
        '.....kfwwfk.....',
        '.....kfwwfk.....',
        '.....kffffk.....',
        '......kffk......',
        '......kffk......',
        '......kkkk......',
        '................',
        '......kkkk......',
        '......kffk......',
        '......kffk......',
        '......kkkk......',
        '................',
        '................',
        '................',
      ],
    ],
  },
  thinking: {
    frameDurationMs: 360,
    frames: [
      [
        '................',
        '................',
        '................',
        '................',
        '................',
        '................',
        '..kkk...........',
        '.kccck..........',
        '.kccck..........',
        '..kkk...........',
        '................',
        '................',
        '................',
        '................',
        '................',
        '................',
      ],
      [
        '................',
        '................',
        '................',
        '................',
        '................',
        '................',
        '..kkk..kkk......',
        '.kccckkccck.....',
        '.kccckkccck.....',
        '..kkk..kkk......',
        '................',
        '................',
        '................',
        '................',
        '................',
        '................',
      ],
      [
        '................',
        '................',
        '................',
        '................',
        '................',
        '................',
        '..kkk.kkk.kkk...',
        '.kccckccckccck..',
        '.kccckccckccck..',
        '..kkk.kkk.kkk...',
        '................',
        '................',
        '................',
        '................',
        '................',
        '................',
      ],
    ],
  },
  lightbulb: {
    frameDurationMs: 1000,
    frames: [
      [
        '................',
        '.....kkkkkk.....',
        '....kffffffk....',
        '...kfwwfffffk...',
        '...kfwffffffk...',
        '...kffffffffk...',
        '....kffffffk....',
        '.....kffffk.....',
        '.....kggggk.....',
        '.....kssssk.....',
        '.....kggggk.....',
        '......kkkk......',
        '................',
        '................',
        '................',
        '................',
      ],
    ],
  },
  fish: {
    frameDurationMs: 420,
    frames: [
      [
        '................',
        '................',
        '................',
        '................',
        '......kkkkkk....',
        '..kk.kccbbbbk...',
        '.kbbkkcwwbbbbk..',
        '.kbbbccbbbwbbk..',
        '.kbbbccbbbbbbk..',
        '.kbbkkbbbbbbk...',
        '..kk..kkkkkk....',
        '................',
        '................',
        '................',
        '................',
        '................',
      ],
      [
        '................',
        '................',
        '................',
        '................',
        '......kkkkkk....',
        '.kk..kccbbbbk...',
        '.kbbkkcwwbbbbk..',
        '..kbbccbbbwbbk..',
        '.kbbkccbbbbbbk..',
        '.kk..kbbbbbbk...',
        '......kkkkkk....',
        '................',
        '................',
        '................',
        '................',
        '................',
      ],
    ],
  },
};

// ---------------- 16x12 Free-Standing Ceramic Food Bowl (ASSETS_V2_MANIFEST.md §2) ----------------
const BOWL_PALETTE = {
  k: '#4B4459', // Exterior outline (identical to Persian Mochi)
  o: '#262B3A', // Deep obsidian-slate ceramic body shadow
  u: '#3C445C', // Mid obsidian-slate ceramic glaze
  l: '#8E9BB5', // Crisp 1px ceramic rim catchlight
  i: '#141722', // Dark hollow ceramic interior
  g: '#C48A3B', // Warm brass horizontal inlay stripe
  a: '#C98C4B', // Warm golden-brown kibble mound mid-tone
  t: '#8C582B', // Toasted deep kibble shadow
  f: '#F2B866', // Warm lamp-gold kibble highlight & sparkle rays
  w: '#FFFFFF', // Crisp 1px sparkle center glint
};

// Clean exact 16x12 bowl frames (outer rim x=2..13, grounded base y=10, y=11 strictly empty)
const BOWL_BASE_FULL = [
  '................', // y=0 (headroom for refill sparkles)
  '................', // y=1
  '.....kkkkkk.....', // y=2 kibble mound crown
  '....kffaaatk....', // y=3 kibble pellets
  '...kfaataaafk...', // y=4 kibble upper mound
  '..kllatafaallk..', // y=5 ceramic rim catchlight + kibble
  '..kuuuuuuuuuuk..', // y=6 upper obsidian-slate ceramic glaze
  '..kugggggggguk..', // y=7 warm brass inlay stripe
  '..kooooooooook..', // y=8 deep obsidian-slate body
  '...kooooooook...', // y=9 tapered ceramic foot
  '....kkkkkkkk....', // y=10 grounded baseline
  '................', // y=11 strictly empty
];

const BOWL_BASE_HALF = [
  '................', // y=0
  '................', // y=1
  '................', // y=2
  '....kkkkkk......', // y=3 lower scooped kibble mound
  '...kfaaaatkkk...', // y=4 kibble + right rim edge
  '..kllataaiillk..', // y=5 rim + sliver of dark interior 'i'
  '..kuuuuuuuuuuk..', // y=6
  '..kugggggggguk..', // y=7
  '..kooooooooook..', // y=8
  '...kooooooook...', // y=9
  '....kkkkkkkk....', // y=10 grounded baseline
  '................', // y=11 strictly empty
];

const BOWL_BASE_EMPTY = [
  '................', // y=0
  '................', // y=1
  '................', // y=2
  '................', // y=3
  '...kkkkkkkkkk...', // y=4 rim top outline
  '..klliiatiiilk..', // y=5 hollow dark interior + 2 stray crumbs (a, t)
  '..kuuuuuuuuuuk..', // y=6
  '..kugggggggguk..', // y=7
  '..kooooooooook..', // y=8
  '...kooooooook...', // y=9
  '....kkkkkkkk....', // y=10 grounded baseline
  '................', // y=11 strictly empty
];

function overlaySparkles(baseRows, pixels) {
  const grid = baseRows.map((r) => [...r]);
  for (const [x, y, ch] of pixels) {
    if (y >= 0 && y < grid.length && x >= 0 && x < grid[0].length) {
      grid[y][x] = ch;
    }
  }
  return grid.map((r) => r.join(''));
}

const BOWL_STATES = {
  full: {
    frameDurationMs: 1000,
    loop: false,
    frames: [BOWL_BASE_FULL],
  },
  half: {
    frameDurationMs: 1000,
    loop: false,
    frames: [BOWL_BASE_HALF],
  },
  empty: {
    frameDurationMs: 1000,
    loop: false,
    frames: [BOWL_BASE_EMPTY],
  },
  refill_sparkle: {
    frameDurationMs: 125,
    loop: true,
    frames: [
      // f0: tiny 1px gold seeds at (3,2) & (12,1)
      overlaySparkles(BOWL_BASE_FULL, [
        [3, 2, 'f'],
        [12, 1, 'f'],
      ]),
      // f1: crisp 3x3 cross sparkle (f arms + w center) + right glint
      overlaySparkles(BOWL_BASE_FULL, [
        [3, 1, 'f'],
        [2, 2, 'f'],
        [3, 2, 'w'],
        [4, 2, 'f'],
        [3, 3, 'f'],
        [12, 1, 'w'],
        [12, 0, 'f'],
        [11, 1, 'f'],
        [13, 1, 'f'],
        [12, 2, 'f'],
      ]),
      // f2: offset secondary 4-point glint at (10,1) + fading primary seeds
      overlaySparkles(BOWL_BASE_FULL, [
        [3, 2, 'f'],
        [10, 0, 'f'],
        [9, 1, 'f'],
        [10, 1, 'w'],
        [11, 1, 'f'],
        [10, 2, 'f'],
        [5, 1, 'f'],
      ]),
      // f3: warm rim shimmer before looping
      overlaySparkles(BOWL_BASE_FULL, [
        [5, 1, 'f'],
        [10, 1, 'f'],
        [3, 5, 'f'],
        [12, 5, 'f'],
      ]),
    ],
  },
};

// ---------------- Validation Engine ----------------

function analyzeFrame(rows, expectedW, expectedH, palette, { checkOutline = true, outlineKey = 'k' } = {}) {
  const errors = [];
  if (rows.length !== expectedH) {
    errors.push(`height ${rows.length} !== ${expectedH}`);
    return { errors, opaque: 0, centroidX: 0, minY: 99, maxY: -1, minX: 99, maxX: -1, orphans: 0, gaps: 0 };
  }

  let opaque = 0;
  let sumX = 0;
  let minX = expectedW;
  let maxX = -1;
  let minY = expectedH;
  let maxY = -1;
  let orphans = 0;
  let gaps = 0;

  for (let y = 0; y < expectedH; y++) {
    const r = rows[y];
    if (r.length !== expectedW) {
      errors.push(`row ${y} width ${r.length} !== ${expectedW}`);
      continue;
    }
    for (let x = 0; x < expectedW; x++) {
      const ch = r[x];
      if (ch === '.') continue;
      if (!palette[ch]) {
        errors.push(`unknown palette key "${ch}" at (${x},${y})`);
        continue;
      }
      opaque++;
      sumX += x;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;

      const neighbors = [
        x > 0 ? rows[y][x - 1] : '.',
        x < expectedW - 1 ? rows[y][x + 1] : '.',
        y > 0 ? rows[y - 1][x] : '.',
        y < expectedH - 1 ? rows[y + 1][x] : '.',
      ];
      const opaqueNeighbors = neighbors.filter((n) => n !== '.').length;
      if (opaqueNeighbors === 0) {
        orphans++;
        errors.push(`orphan pixel "${ch}" at (${x},${y})`);
      }
      if (checkOutline && ch !== outlineKey) {
        if (neighbors.some((n) => n === '.')) {
          gaps++;
          errors.push(`unclosed outline gap for "${ch}" at (${x},${y})`);
        }
      }
    }
  }

  return {
    errors,
    opaque,
    centroidX: opaque > 0 ? sumX / opaque : 0,
    minX,
    maxX,
    minY,
    maxY,
    orphans,
    gaps,
  };
}

function validatePersianPal(pal) {
  const failures = [];
  const metrics = {
    clips: {},
    minCentroidX: Infinity,
    maxCentroidX: -Infinity,
    maxIntraClipVariance: 0,
    maxCrossPostureDelta: 0,
    totalOrphans: 0,
    totalGaps: 0,
  };

  const postureBaselines = {};
  const clipAverages = {};

  for (const meta of CLIP_META) {
    const frames = pal.frames[meta.palKey];
    if (!Array.isArray(frames) || frames.length < 2) {
      failures.push(`Clip ${meta.key} (${meta.palKey}) must have >= 2 frames`);
      continue;
    }

    const masses = [];
    const centroids = [];

    frames.forEach((frame, fi) => {
      const res = analyzeFrame(frame, 32, 32, pal.palette, { checkOutline: true, outlineKey: 'k' });
      metrics.totalOrphans += res.orphans;
      metrics.totalGaps += res.gaps;
      for (const e of res.errors) failures.push(`${meta.key}[${fi}]: ${e}`);

      masses.push(res.opaque);
      centroids.push(res.centroidX);
      if (res.centroidX < metrics.minCentroidX) metrics.minCentroidX = res.centroidX;
      if (res.centroidX > metrics.maxCentroidX) metrics.maxCentroidX = res.centroidX;

      if (res.centroidX < 14.5 || res.centroidX > 17.5) {
        failures.push(`${meta.key}[${fi}]: centroidX=${res.centroidX.toFixed(2)} outside [14.5, 17.5]`);
      }

      // Row y=31 must ALWAYS be strictly empty
      if (frame[31] && /[^.]/.test(frame[31])) {
        failures.push(`${meta.key}[${fi}]: row y=31 is non-empty`);
      }

      // Horizontal margin >= 2px (x = 2..29)
      if (res.minX < 2 || res.maxX > 29) {
        failures.push(`${meta.key}[${fi}]: x span [${res.minX}..${res.maxX}] violates margin [2..29]`);
      }

      // Top headroom >= 4px in idle/walk
      if ((meta.key === 'IDLE_SIT' || meta.key === 'WALK') && res.minY < 4) {
        failures.push(`${meta.key}[${fi}]: top minY=${res.minY} violates headroom >= 4`);
      }

      // Grounding check (y = 30 except HOP[1..2] and HELD)
      const isAirborne = (meta.key === 'HOP' && (fi === 1 || fi === 2)) || meta.key === 'HELD';
      if (!isAirborne && res.maxY !== 30) {
        failures.push(`${meta.key}[${fi}]: grounded maxY=${res.maxY} !== 30`);
      }
      if (isAirborne && res.maxY >= 30) {
        failures.push(`${meta.key}[${fi}]: airborne frame should be lifted off y=30 (maxY=${res.maxY})`);
      }
    });

    const minM = Math.min(...masses);
    const maxM = Math.max(...masses);
    const avgM = masses.reduce((a, b) => a + b, 0) / masses.length;
    const intraVar = avgM > 0 ? (maxM - minM) / avgM : 0;
    if (intraVar > metrics.maxIntraClipVariance) metrics.maxIntraClipVariance = intraVar;
    if (intraVar > 0.12) {
      failures.push(`${meta.key}: intra-clip mass variance ${(intraVar * 100).toFixed(1)}% > 12%`);
    }

    clipAverages[meta.key] = { avgM, posture: meta.posture };
    // Anchor base posture mass on the canonical primary clip for each posture
    if (
      (meta.key === 'IDLE_SIT' && meta.posture === 'sit_front') ||
      (meta.key === 'WALK' && meta.posture === 'stand_side') ||
      (meta.key === 'CURL_SLEEP' && meta.posture === 'loaf_curl') ||
      (meta.key === 'BELLY_UP' && meta.posture === 'belly_up')
    ) {
      postureBaselines[meta.posture] = avgM;
    }

    metrics.clips[meta.key] = {
      frames: frames.length,
      minMass: minM,
      maxMass: maxM,
      avgMass: Number(avgM.toFixed(1)),
      intraVarPct: Number((intraVar * 100).toFixed(2)),
      centroidRange: [
        Number(Math.min(...centroids).toFixed(2)),
        Number(Math.max(...centroids).toFixed(2)),
      ],
    };
  }

  // Cross-posture mass delta <= 18%
  for (const [clipKey, { avgM, posture }] of Object.entries(clipAverages)) {
    const baseAvg = postureBaselines[posture];
    if (!baseAvg) continue;
    const delta = Math.abs(avgM - baseAvg) / baseAvg;
    if (delta > metrics.maxCrossPostureDelta) metrics.maxCrossPostureDelta = delta;
    metrics.clips[clipKey].postureDeltaPct = Number((delta * 100).toFixed(2));
    if (delta > 0.18) {
      failures.push(
        `${clipKey}: cross-posture mass delta ${(delta * 100).toFixed(1)}% > 18% vs ${posture} (${baseAvg.toFixed(1)}px)`,
      );
    }
  }

  // Validate MOCHI_HEAD_16
  const headRes = analyzeFrame(MOCHI_HEAD_16, 16, 16, pal.palette, { checkOutline: true, outlineKey: 'k' });
  for (const e of headRes.errors) failures.push(`MOCHI_HEAD_16: ${e}`);

  // Validate MOCHI_FX_PAL
  for (const [fxName, fxDef] of Object.entries(MOCHI_FX_PAL)) {
    fxDef.frames.forEach((f, i) => {
      const fxRes = analyzeFrame(f, 16, 16, MOCHI_FX_PALETTE, { checkOutline: false });
      for (const e of fxRes.errors) failures.push(`MOCHI_FX_PAL.${fxName}[${i}]: ${e}`);
    });
  }

  // Validate BOWL_STATES
  for (const [stateName, def] of Object.entries(BOWL_STATES)) {
    def.frames.forEach((f, i) => {
      const checkOutline = stateName !== 'refill_sparkle';
      const bRes = analyzeFrame(f, 16, 12, BOWL_PALETTE, { checkOutline, outlineKey: 'k' });
      for (const e of bRes.errors) {
        // Sparkle seeds in refill_sparkle are intentional 1px glints
        if (stateName === 'refill_sparkle' && e.startsWith('orphan')) continue;
        failures.push(`BOWL.${stateName}[${i}]: ${e}`);
      }
      if (/[^.]/.test(f[11])) failures.push(`BOWL.${stateName}[${i}]: row y=11 must be empty`);
      if (bRes.maxY !== 10) failures.push(`BOWL.${stateName}[${i}]: grounded maxY=${bRes.maxY} !== 10`);
    });
  }

  return { failures, metrics };
}

// ---------------- TypeScript Module Emitters ----------------

function emitPersianTs(pal) {
  const clipsObj = {};
  for (const meta of CLIP_META) {
    clipsObj[meta.key] = {
      frames: pal.frames[meta.palKey],
      frameDurationMs: meta.frameDurationMs,
      loop: meta.loop,
      tickMs: meta.tickMs,
      crownAnchor: meta.crownAnchor,
      ...(meta.frameCrownAnchors ? { frameCrownAnchors: meta.frameCrownAnchors } : {}),
    };
  }

  return `// Auto-generated by scripts/compile-mochi-pal.mjs — do not edit by hand.
import type { MochiAnimState } from '@/lib/mochi/events';

export const PERSIAN_ART_SIZE = 32 as const;
export const PERSIAN_GROUND_Y = 30 as const;
export const PERSIAN_FLIP_AXIS_X = 16 as const;

export const PERSIAN_PALETTE = ${JSON.stringify(pal.palette)} as const;

export const PERSIAN_AMBER_EYE_OVERRIDES = ${JSON.stringify(PERSIAN_AMBER_EYE_OVERRIDES)} as const;

export type PersianClipKey =
${CLIP_META.map((m) => `  | '${m.key}'`).join('\n')};

export interface PersianCrownAnchor {
  readonly x: number;
  readonly y: number;
  readonly upright: boolean;
}

export interface PersianClipDef {
  readonly frames: readonly (readonly string[])[];
  readonly frameDurationMs: number;
  readonly loop: boolean;
  readonly tickMs: 33 | 100 | 250;
  readonly crownAnchor: PersianCrownAnchor;
  readonly frameCrownAnchors?: readonly PersianCrownAnchor[];
}

export const PERSIAN_CLIPS: Readonly<Record<PersianClipKey, PersianClipDef>> = ${JSON.stringify(clipsObj)};

export const MOCHI_STATE_TO_CLIP: Readonly<Record<MochiAnimState, PersianClipKey>> = ${JSON.stringify(MOCHI_STATE_TO_CLIP)};

export const MOCHI_HEAD_16: readonly string[] = ${JSON.stringify(MOCHI_HEAD_16)};

export const MOCHI_FX_PALETTE = ${JSON.stringify(MOCHI_FX_PALETTE)} as const;

export type MochiFxPalKey = ${Object.keys(MOCHI_FX_PAL).map((k) => `'${k}'`).join(' | ')};

export interface MochiFxPalDef {
  readonly frameDurationMs: number;
  readonly frames: readonly (readonly string[])[];
}

export const MOCHI_FX_PAL: Readonly<Record<MochiFxPalKey, MochiFxPalDef>> = ${JSON.stringify(MOCHI_FX_PAL)};
`;
}

function emitBowlTs() {
  return `// Auto-generated by scripts/compile-mochi-pal.mjs — do not edit by hand.

export const BOWL_ART_WIDTH = 16 as const;
export const BOWL_ART_HEIGHT = 12 as const;
export const BOWL_GROUND_Y = 10 as const;
export const BOWL_CENTER_X = 8 as const;

export const BOWL_PALETTE = ${JSON.stringify(BOWL_PALETTE)} as const;

export type BowlStateKey = 'full' | 'half' | 'empty' | 'refill_sparkle';

export interface BowlClipDef {
  readonly frameDurationMs: number;
  readonly loop: boolean;
  readonly frames: readonly (readonly string[])[];
}

export const BOWL_STATES: Readonly<Record<BowlStateKey, BowlClipDef>> = ${JSON.stringify(BOWL_STATES)};
`;
}

// ---------------- Zero-Dependency RGBA PNG & Crisp 5x7 Pixel Font Renderer ----------------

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

function pngChunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const td = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const c = Buffer.alloc(4);
  c.writeUInt32BE(crc32(td), 0);
  return Buffer.concat([len, td, c]);
}

function encodePng(w, h, rgba) {
  const stride = w * 4;
  const raw = Buffer.alloc((stride + 1) * h);
  for (let y = 0; y < h; y++) {
    raw[y * (stride + 1)] = 0;
    rgba.copy(raw, y * (stride + 1) + 1, y * stride, (y + 1) * stride);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8;
  ihdr[9] = 6; // RGBA
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', zlib.deflateSync(raw, { level: 9 })),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

function hexToRgba(hex) {
  const clean = hex.replace('#', '');
  return [
    parseInt(clean.slice(0, 2), 16),
    parseInt(clean.slice(2, 4), 16),
    parseInt(clean.slice(4, 6), 16),
    clean.length === 8 ? parseInt(clean.slice(6, 8), 16) : 255,
  ];
}

// Compact 5x7 uppercase/digits/symbols pixel font
const FONT_5X7 = {
  A: ['01110', '10001', '10001', '11111', '10001', '10001', '10001'],
  B: ['11110', '10001', '10001', '11110', '10001', '10001', '11110'],
  C: ['01110', '10001', '10000', '10000', '10000', '10001', '01110'],
  D: ['11110', '10001', '10001', '10001', '10001', '10001', '11110'],
  E: ['11111', '10000', '10000', '11110', '10000', '10000', '11111'],
  F: ['11111', '10000', '10000', '11110', '10000', '10000', '10000'],
  G: ['01110', '10001', '10000', '10111', '10001', '10001', '01110'],
  H: ['10001', '10001', '10001', '11111', '10001', '10001', '10001'],
  I: ['01110', '00100', '00100', '00100', '00100', '00100', '01110'],
  J: ['00111', '00010', '00010', '00010', '10010', '10010', '01100'],
  K: ['10001', '10010', '10100', '11000', '10100', '10010', '10001'],
  L: ['10000', '10000', '10000', '10000', '10000', '10000', '11111'],
  M: ['10001', '11011', '10101', '10101', '10001', '10001', '10001'],
  N: ['10001', '11001', '10101', '10011', '10001', '10001', '10001'],
  O: ['01110', '10001', '10001', '10001', '10001', '10001', '01110'],
  P: ['11110', '10001', '10001', '11110', '10000', '10000', '10000'],
  Q: ['01110', '10001', '10001', '10001', '10101', '10010', '01101'],
  R: ['11110', '10001', '10001', '11110', '10100', '10010', '10001'],
  S: ['01111', '10000', '10000', '01110', '00001', '00001', '11110'],
  T: ['11111', '00100', '00100', '00100', '00100', '00100', '00100'],
  U: ['10001', '10001', '10001', '10001', '10001', '10001', '01110'],
  V: ['10001', '10001', '10001', '10001', '10001', '01010', '00100'],
  W: ['10001', '10001', '10001', '10101', '10101', '11011', '10001'],
  X: ['10001', '10001', '01010', '00100', '01010', '10001', '10001'],
  Y: ['10001', '10001', '01010', '00100', '00100', '00100', '00100'],
  Z: ['11111', '00001', '00010', '00100', '01000', '10000', '11111'],
  '0': ['01110', '10011', '10101', '10101', '11001', '10001', '01110'],
  '1': ['00100', '01100', '00100', '00100', '00100', '00100', '01110'],
  '2': ['01110', '10001', '00001', '00110', '01000', '10000', '11111'],
  '3': ['11110', '00001', '00001', '01110', '00001', '00001', '11110'],
  '4': ['00010', '00110', '01010', '10010', '11111', '00010', '00010'],
  '5': ['11111', '10000', '11110', '00001', '00001', '10001', '01110'],
  '6': ['01110', '10000', '11110', '10001', '10001', '10001', '01110'],
  '7': ['11111', '00001', '00010', '00100', '01000', '01000', '01000'],
  '8': ['01110', '10001', '10001', '01110', '10001', '10001', '01110'],
  '9': ['01110', '10001', '10001', '01111', '00001', '00010', '01100'],
  '_': ['00000', '00000', '00000', '00000', '00000', '00000', '11111'],
  '-': ['00000', '00000', '00000', '11111', '00000', '00000', '00000'],
  '.': ['00000', '00000', '00000', '00000', '00000', '01100', '01100'],
  ':': ['00000', '01100', '01100', '00000', '01100', '01100', '00000'],
  '#': ['01010', '11111', '01010', '01010', '11111', '01010', '00000'],
  '/': ['00001', '00010', '00010', '00100', '01000', '01000', '10000'],
  '(': ['00010', '00100', '01000', '01000', '01000', '00100', '00010'],
  ')': ['01000', '00100', '00010', '00010', '00010', '00100', '01000'],
  '%': ['11001', '11010', '00010', '00100', '01000', '01011', '10011'],
  '=': ['00000', '00000', '11111', '00000', '11111', '00000', '00000'],
  '+': ['00000', '00100', '00100', '11111', '00100', '00100', '00000'],
  '@': ['01110', '10001', '10111', '10101', '10111', '10000', '01110'],
  '[': ['01110', '01000', '01000', '01000', '01000', '01000', '01110'],
  ']': ['01110', '00010', '00010', '00010', '00010', '00010', '01110'],
  ',': ['00000', '00000', '00000', '00000', '00110', '00100', '01000'],
  ' ': ['00000', '00000', '00000', '00000', '00000', '00000', '00000'],
};

class Canvas2D {
  constructor(w, h, bgHex = '#000000') {
    this.w = w;
    this.h = h;
    this.buf = Buffer.alloc(w * h * 4);
    this.fillRect(0, 0, w, h, bgHex);
  }
  setPx(x, y, rgba) {
    if (x < 0 || x >= this.w || y < 0 || y >= this.h) return;
    const i = (y * this.w + x) * 4;
    this.buf[i] = rgba[0];
    this.buf[i + 1] = rgba[1];
    this.buf[i + 2] = rgba[2];
    this.buf[i + 3] = rgba[3];
  }
  fillRect(x, y, w, h, hex) {
    const rgba = hexToRgba(hex);
    for (let dy = 0; dy < h; dy++) {
      for (let dx = 0; dx < w; dx++) {
        this.setPx(x + dx, y + dy, rgba);
      }
    }
  }
  strokeRect(x, y, w, h, hex) {
    this.fillRect(x, y, w, 1, hex);
    this.fillRect(x, y + h - 1, w, 1, hex);
    this.fillRect(x, y, 1, h, hex);
    this.fillRect(x + w - 1, y, 1, h, hex);
  }
  drawText(x, y, text, hex = '#ECE9E2', scale = 2) {
    const rgba = hexToRgba(hex);
    const upper = String(text).toUpperCase();
    let cx = x;
    for (const ch of upper) {
      const glyph = FONT_5X7[ch] || FONT_5X7[' '];
      for (let gy = 0; gy < 7; gy++) {
        for (let gx = 0; gx < 5; gx++) {
          if (glyph[gy][gx] === '1') {
            for (let sy = 0; sy < scale; sy++) {
              for (let sx = 0; sx < scale; sx++) {
                this.setPx(cx + gx * scale + sx, y + gy * scale + sy, rgba);
              }
            }
          }
        }
      }
      cx += 6 * scale;
    }
  }
  drawPalFrame(x, y, rows, palette, scale = 6, overrides = null) {
    const lookup = {};
    for (const [k, hex] of Object.entries(palette)) lookup[k] = hexToRgba(hex);
    if (overrides) {
      for (const [k, hex] of Object.entries(overrides)) lookup[k] = hexToRgba(hex);
    }
    for (let ry = 0; ry < rows.length; ry++) {
      const row = rows[ry];
      for (let rx = 0; rx < row.length; rx++) {
        const ch = row[rx];
        if (ch === '.') continue;
        const rgba = lookup[ch];
        if (!rgba) continue;
        for (let sy = 0; sy < scale; sy++) {
          for (let sx = 0; sx < scale; sx++) {
            this.setPx(x + rx * scale + sx, y + ry * scale + sy, rgba);
          }
        }
      }
    }
  }
  toPngBuffer() {
    return encodePng(this.w, this.h, this.buf);
  }
}

// ---------------- Preview Contact Sheet Generators ----------------

function renderPersianPreviewSheet(pal, metrics) {
  const S = 6; // 6x nearest-neighbor scale -> 192x192 per 32x32 cell
  const cellPx = 32 * S; // 192
  const pad = 16;
  const labelW = 290;
  const maxFrames = 4;
  const oledStripW = maxFrames * (cellPx + pad);
  const obsidianColX = pad + labelW + oledStripW + 24;
  const totalW = obsidianColX + cellPx + pad * 2;

  const headerH = 74;
  const rowH = cellPx + 20;
  const clipsBlockH = CLIP_META.length * rowH;
  const appendixH = 520;
  const totalH = headerH + clipsBlockH + appendixH + pad;

  const img = new Canvas2D(totalW, totalH, '#000000');

  // Header
  img.drawText(pad, 16, 'ARISIUM V2 - PERSIAN MOCHI SIGN-OFF SHEET (6X)', '#F2B866', 2);
  img.drawText(
    pad,
    42,
    'LEFT: OLED #000000 (Y=30 BASELINE + X=16 AXIS)   RIGHT: OBSIDIAN #121217',
    '#8E9BB5',
    2,
  );
  img.fillRect(pad, headerH - 6, totalW - pad * 2, 2, '#191920');

  // 14 Clip Rows
  CLIP_META.forEach((meta, idx) => {
    const ry = headerH + idx * rowH;
    const frames = pal.frames[meta.palKey];
    const m = metrics.clips[meta.key];

    // Row separator
    img.fillRect(pad, ry + rowH - 4, totalW - pad * 2, 1, '#121217');

    // Left metadata label
    img.drawText(pad, ry + 20, `${idx + 1}. ${meta.key}`, '#ECE9E2', 2);
    img.drawText(pad, ry + 48, `${frames.length}F @ ${meta.frameDurationMs}MS`, '#F2B866', 2);
    img.drawText(pad, ry + 74, `POSTURE: ${meta.posture}`, '#8E9BB5', 1);
    img.drawText(pad, ry + 92, `MASS: ${m.minMass}-${m.maxMass} (${m.intraVarPct}%)`, '#8E9BB5', 1);
    img.drawText(
      pad,
      ry + 110,
      `CX: ${m.centroidRange[0]}-${m.centroidRange[1]}`,
      '#8E9BB5',
      1,
    );

    // OLED #000000 frame cells with subtle #191920 baseline y=30 and x=16 axis ticks
    frames.forEach((frame, fi) => {
      const cx = pad + labelW + fi * (cellPx + pad);
      const cy = ry + 6;
      img.fillRect(cx, cy, cellPx, cellPx, '#000000');
      img.strokeRect(cx, cy, cellPx, cellPx, '#14141B');
      // Subtle y=30 baseline tick
      img.fillRect(cx + 2, cy + 30 * S + S - 1, cellPx - 4, 1, '#191920');
      // Subtle x=16 center flip axis tick at top & bottom
      img.fillRect(cx + 16 * S, cy + 2, 1, 10, '#262B3A');
      img.fillRect(cx + 16 * S, cy + cellPx - 12, 1, 10, '#262B3A');
      img.drawPalFrame(cx, cy, frame, pal.palette, S);
      img.drawText(cx + 6, cy + 6, `F${fi}`, '#4B4459', 1);
    });

    // Raised Obsidian #121217 comparison cell (Frame 0)
    const ox = obsidianColX;
    const oy = ry + 6;
    img.fillRect(ox, oy, cellPx, cellPx, '#121217');
    img.strokeRect(ox, oy, cellPx, cellPx, '#23232E');
    img.fillRect(ox + 2, oy + 30 * S + S - 1, cellPx - 4, 1, '#262B3A');
    img.drawPalFrame(ox, oy, frames[0], pal.palette, S);
    img.drawText(ox + 6, oy + 6, '#121217', '#6E7A94', 1);
  });

  // ---------------- Bottom Appendix ----------------
  const appY = headerH + clipsBlockH + 16;
  img.fillRect(pad, appY - 8, totalW - pad * 2, 2, '#262B3A');
  img.drawText(pad, appY + 4, 'APPENDIX: HEAD ICON / SAPPHIRE VS AMBER EYES / FX / PALETTE', '#F2B866', 2);

  // A. MOCHI_HEAD_16 at 1x, 2x, 6x on #07070A ledge
  const headBoxY = appY + 36;
  img.fillRect(pad, headBoxY, 270, 140, '#07070A');
  img.strokeRect(pad, headBoxY, 270, 140, '#262B3A');
  img.drawText(pad + 10, headBoxY + 10, 'MOCHI_HEAD_16 ON #07070A', '#8E9BB5', 1);
  img.drawPalFrame(pad + 16, headBoxY + 60, MOCHI_HEAD_16, pal.palette, 1);
  img.drawText(pad + 16, headBoxY + 120, '1X', '#8E9BB5', 1);
  img.drawPalFrame(pad + 54, headBoxY + 52, MOCHI_HEAD_16, pal.palette, 2);
  img.drawText(pad + 58, headBoxY + 120, '2X', '#8E9BB5', 1);
  img.drawPalFrame(pad + 120, headBoxY + 28, MOCHI_HEAD_16, pal.palette, 6);
  img.drawText(pad + 156, headBoxY + 126, '6X', '#8E9BB5', 1);

  // B. Sapphire (#3E9BFF) vs Warm Amber (#EFB868) 3-frame Eye Comparison Strip
  const eyeX = pad + 290;
  const eyeBoxW = totalW - eyeX - pad;
  img.fillRect(eyeX, headBoxY, eyeBoxW, 240, '#07070A');
  img.strokeRect(eyeX, headBoxY, eyeBoxW, 240, '#262B3A');
  img.drawText(
    eyeX + 12,
    headBoxY + 10,
    'EYE SIGN-OFF: SAPPHIRE #3E9BFF (DEFAULT) VS AMBER #EFB868 (4X)',
    '#ECE9E2',
    1,
  );
  const sampleClips = [
    ['IDLE_SIT', pal.frames.idle[0]],
    ['WALK', pal.frames.walk[0]],
    ['ATTENTIVE', pal.frames.attentive_chat[0]],
  ];
  const compScale = 4; // 128x128
  sampleClips.forEach(([label, fr], i) => {
    const sx = eyeX + 16 + i * 290;
    img.fillRect(sx, headBoxY + 34, 128, 128, '#000000');
    img.strokeRect(sx, headBoxY + 34, 128, 128, '#191920');
    img.drawPalFrame(sx, headBoxY + 34, fr, pal.palette, compScale);
    img.drawText(sx + 6, headBoxY + 168, `${label} SAPPHIRE`, '#3E9BFF', 1);

    const ax = sx + 140;
    img.fillRect(ax, headBoxY + 34, 128, 128, '#000000');
    img.strokeRect(ax, headBoxY + 34, 128, 128, '#191920');
    img.drawPalFrame(ax, headBoxY + 34, fr, pal.palette, compScale, PERSIAN_AMBER_EYE_OVERRIDES);
    img.drawText(ax + 6, headBoxY + 168, `${label} AMBER`, '#EFB868', 1);
  });

  // C. Baked MOCHI_FX_PAL preview row (4x = 64x64 each)
  const fxY = headBoxY + 258;
  img.drawText(pad, fxY, 'MOCHI_FX_PAL (16X16 @ 4X)', '#ECE9E2', 2);
  let fxCursorX = pad;
  for (const [fxName, fxDef] of Object.entries(MOCHI_FX_PAL)) {
    img.fillRect(fxCursorX, fxY + 24, 64, 64, '#0B0B0F');
    img.strokeRect(fxCursorX, fxY + 24, 64, 64, '#262B3A');
    img.drawPalFrame(fxCursorX, fxY + 24, fxDef.frames[0], MOCHI_FX_PALETTE, 4);
    img.drawText(fxCursorX + 2, fxY + 94, fxName, '#8E9BB5', 1);
    fxCursorX += 110;
  }

  // D. 10-Color Sculpted Persian Palette Swatch Legend
  const palY = fxY + 124;
  img.drawText(pad, palY, 'SCULPTED 10-COLOR PERSIAN PALETTE', '#ECE9E2', 2);
  let px = pad;
  for (const [key, hex] of Object.entries(pal.palette)) {
    img.fillRect(px, palY + 24, 30, 30, hex);
    img.strokeRect(px, palY + 24, 30, 30, '#5A5B72');
    img.drawText(px + 34, palY + 32, `${key.toUpperCase()}:${hex}`, '#ECE9E2', 1);
    px += 126;
  }

  return img.toPngBuffer();
}

function renderBowlPreviewSheet(pal) {
  const S = 6; // 6x nearest-neighbor scale -> 96x72 bowl, 192x192 Mochi proportion check
  const bowlW = 16 * S; // 96
  const bowlH = 12 * S; // 72
  const mochiPx = 32 * S; // 192
  const pad = 20;

  const items = [
    { label: 'FULL', frame: BOWL_STATES.full.frames[0] },
    { label: 'HALF', frame: BOWL_STATES.half.frames[0] },
    { label: 'EMPTY', frame: BOWL_STATES.empty.frames[0] },
    { label: 'REFILL F0', frame: BOWL_STATES.refill_sparkle.frames[0] },
    { label: 'REFILL F1', frame: BOWL_STATES.refill_sparkle.frames[1] },
    { label: 'REFILL F2', frame: BOWL_STATES.refill_sparkle.frames[2] },
    { label: 'REFILL F3', frame: BOWL_STATES.refill_sparkle.frames[3] },
  ];

  const stripW = items.length * (bowlW + 24);
  const totalW = pad * 2 + stripW + mochiPx + 40;
  const totalH = 520;
  const img = new Canvas2D(totalW, totalH, '#000000');

  img.drawText(pad, 16, 'ARISIUM V2 - FREE-STANDING PIXEL FOOD BOWL (16X12 @ 6X)', '#F2B866', 2);
  img.drawText(
    pad,
    42,
    'TOP: OLED #000000   MIDDLE: LEDGE #07070A + MOCHI IDLE_SIT[0] PROPORTION CHECK',
    '#8E9BB5',
    2,
  );

  // Row 1: All 7 bowl state frames on #000000
  const r1Y = 80;
  items.forEach((item, i) => {
    const bx = pad + i * (bowlW + 24);
    img.fillRect(bx, r1Y, bowlW, bowlH, '#000000');
    img.strokeRect(bx, r1Y, bowlW, bowlH, '#191920');
    img.fillRect(bx + 2, r1Y + 10 * S + S - 1, bowlW - 4, 1, '#262B3A');
    img.drawPalFrame(bx, r1Y, item.frame, BOWL_PALETTE, S);
    img.drawText(bx + 4, r1Y + bowlH + 8, item.label, '#ECE9E2', 1);
  });

  // Row 2: Seated on #07070A Desk Ledge right beside Mochi IDLE_SIT[0] at matching 6x scale!
  const r2Y = 186;
  const sceneW = totalW - pad * 2;
  const sceneH = 224;
  img.fillRect(pad, r2Y, sceneW, sceneH, '#000000');
  img.strokeRect(pad, r2Y, sceneW, sceneH, '#262B3A');
  // Ledge horizon directly underneath y=30 (Mochi) & y=10 (Bowl)
  const ledgeTopY = r2Y + 194;
  img.fillRect(pad + 1, ledgeTopY, sceneW - 2, 2, '#5C462D');
  img.fillRect(pad + 1, ledgeTopY + 2, sceneW - 2, sceneH - 196, '#07070A');

  // Place bowls aligned so bowl y=10 bottom sits flush on ledgeTopY
  const bowlAlignY = ledgeTopY - 11 * S;
  items.forEach((item, i) => {
    const bx = pad + 16 + i * (bowlW + 20);
    img.drawPalFrame(bx, bowlAlignY, item.frame, BOWL_PALETTE, S);
    img.drawText(bx + 4, ledgeTopY + 10, item.label, '#8E9BB5', 1);
  });

  // Place Mochi IDLE_SIT[0] right beside the bowls aligned so Mochi y=30 sits flush on ledgeTopY!
  const mochiAlignX = pad + 16 + items.length * (bowlW + 20) + 16;
  const mochiAlignY = ledgeTopY - 31 * S;
  img.drawPalFrame(mochiAlignX, mochiAlignY, pal.frames.idle[0], pal.palette, S);
  img.drawText(mochiAlignX + 20, ledgeTopY + 10, 'MOCHI 6X SCALE CHECK', '#F2B866', 1);

  // Palette Legend
  const palY = r2Y + sceneH + 18;
  img.drawText(pad, palY, '10-COLOR BOWL PALETTE', '#ECE9E2', 2);
  let px = pad;
  let py = palY + 26;
  Object.entries(BOWL_PALETTE).forEach(([key, hex], idx) => {
    if (idx === 5) {
      px = pad;
      py += 30;
    }
    img.fillRect(px, py, 20, 20, hex);
    img.strokeRect(px, py, 20, 20, '#4B4459');
    img.drawText(px + 26, py + 6, `${key.toUpperCase()}: ${hex}`, '#ECE9E2', 1);
    px += 160;
  });

  return img.toPngBuffer();
}

// ---------------- Main ----------------

function main() {
  if (!fs.existsSync(PAL_PATH)) {
    console.error(`Missing ${PAL_PATH}. Run node scripts/mochi-persian-source.mjs first.`);
    process.exit(1);
  }
  const pal = JSON.parse(fs.readFileSync(PAL_PATH, 'utf8'));

  const { failures, metrics } = validatePersianPal(pal);
  if (failures.length > 0) {
    console.error('COMPILE FAILED — Quality Gate Violations:');
    for (const f of failures.slice(0, 40)) console.error('  ✗ ' + f);
    if (failures.length > 40) console.error(`  ... and ${failures.length - 40} more`);
    process.exit(1);
  }

  // Emit TS modules
  const persianTs = emitPersianTs(pal);
  const bowlTs = emitBowlTs();
  fs.mkdirSync(path.dirname(PERSIAN_TS_OUT), { recursive: true });
  fs.writeFileSync(PERSIAN_TS_OUT, persianTs, 'utf8');
  fs.writeFileSync(BOWL_TS_OUT, bowlTs, 'utf8');

  const persianGz = zlib.gzipSync(Buffer.from(persianTs, 'utf8'), { level: 9 }).length;
  const bowlGz = zlib.gzipSync(Buffer.from(bowlTs, 'utf8'), { level: 9 }).length;
  const combinedGz = persianGz + bowlGz;

  // Render preview PNGs strictly outside arisium/public/
  fs.mkdirSync(PREVIEW_DIR, { recursive: true });
  fs.writeFileSync(PERSIAN_PREVIEW_OUT, renderPersianPreviewSheet(pal, metrics));
  fs.writeFileSync(BOWL_PREVIEW_OUT, renderBowlPreviewSheet(pal));

  console.log('✓ All Persian Mochi & Bowl automated quality gates PASSED!');
  console.log(
    `  Intra-clip max mass variance: ${(metrics.maxIntraClipVariance * 100).toFixed(2)}% (limit <= 12%)`,
  );
  console.log(
    `  Cross-posture max mass delta: ${(metrics.maxCrossPostureDelta * 100).toFixed(2)}% (limit <= 18%)`,
  );
  console.log(
    `  Horizontal centroidX range:   [${metrics.minCentroidX.toFixed(2)}, ${metrics.maxCentroidX.toFixed(2)}] (limit [14.5, 17.5])`,
  );
  console.log(`  Orphan pixels:                ${metrics.totalOrphans} (limit 0)`);
  console.log(`  Unclosed outline gaps:        ${metrics.totalGaps} (limit 0)`);
  console.log(
    `  persian-pal-data.ts:          ${Buffer.byteLength(persianTs)} B raw / ${persianGz} B gzip (limit <= 6144 B)`,
  );
  console.log(
    `  bowl-pal-data.ts:             ${Buffer.byteLength(bowlTs)} B raw / ${bowlGz} B gzip (limit <= 820 B)`,
  );
  console.log(
    `  Combined gzipped TS data:     ${combinedGz} B (limit <= 6963 B)`,
  );
  console.log(`  Previews written to:          ${PREVIEW_DIR}`);

  if (persianGz > 6144) {
    console.error(`✗ persian-pal-data.ts gzip ${persianGz} B exceeds 6144 B limit!`);
    process.exit(1);
  }
  if (bowlGz > 820) {
    console.error(`✗ bowl-pal-data.ts gzip ${bowlGz} B exceeds 820 B limit!`);
    process.exit(1);
  }
  if (combinedGz > 6963) {
    console.error(`✗ combined gzip ${combinedGz} B exceeds 6963 B limit!`);
    process.exit(1);
  }
}

main();
