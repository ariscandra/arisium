#!/usr/bin/env node
/**
 * Deterministic Persian White Cat ("Mochi") pixel-art source generator (v2 — Sculpted Depth).
 * Modeled directly on Aris's lush fluffy white Persian reference:
 *   - Organic tufted fur silhouette (ruffled cheeks, scalloped chest mane, billowy plume tail)
 *   - Rich 4-step warm-cream + cool-silver-blue fur depth (never a flat white block)
 *   - Expressive 3x2 jewel sapphire eyes with crisp specular catchlight
 *   - Classic Persian pink nose + soft mauve-taupe :3 smile & fluffy whisker pads
 *   - Sculpted front legs separated by a deep shadow cleft, recessed haunch, subtle paw toes
 *
 * Composes all 19 canonical clips via part-patching from 4 mass-locked base postures
 * (`sit_front`, `stand_side`, `loaf_curl`, `belly_up`) on a 32x32 grid
 * (facing right, grounded at y = 30, flip axis centered at x = 16).
 *
 * Emits: arisium/scripts/mochi-persian.pal.json (valid piixpal-pal v1 schema)
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const OUT_PATH = path.join(__dirname, 'mochi-persian.pal.json');

export const W = 32;
export const H = 32;

// 10-Color Sculpted Persian OLED Palette (warm cream + cool silver-blue + mauve-taupe depth)
export const PERSIAN_PALETTE = {
  k: '#5A5B72', // Soft slate-lavender 1px exterior outline (crisp on OLED #000 & #121217)
  w: '#FFFDF7', // Warm bright snow-cream fur highlight (muzzle pads, ruff peaks, eye glint)
  m: '#EFEAE0', // Warm ivory-cream fur midtone (layered fur tufts & fluffy volume)
  s: '#CBD6E4', // Cool silver-blue fur shadow (eye sockets, cheek/mane undersides, tail curve)
  d: '#93A0B8', // Deep plush slate-blue occlusion (leg cleft, under-chin ruff, far legs)
  t: '#9E8A96', // Soft warm mauve-taupe (:3 smile contour, ear fold shadow, paw toe ticks)
  p: '#1E2233', // Deep midnight-navy upper eyelash & pupil
  b: '#2E7BE0', // Rich Persian sapphire outer iris
  c: '#8BD0FF', // Luminous sky-blue lower/inner iris catchlight
  r: '#E896A6', // Soft rose-pink nose, inner ear, subtle blush, toe beans, meow mouth
};

export const PERSIAN_AMBER_EYE_OVERRIDES = {
  b: '#D99438',
  c: '#FFE08A',
};

// ---------------- Grid Primitives ----------------

function blankGrid() {
  return Array.from({ length: H }, () => Array(W).fill('.'));
}

function cloneGrid(g) {
  return g.map((row) => [...row]);
}

function toRows(g) {
  return g.map((row) => row.join(''));
}

function setPx(g, x, y, ch) {
  if (x >= 0 && x < W && y >= 0 && y < H) g[y][x] = ch;
}

function stamp(g, ox, oy, lines) {
  for (let dy = 0; dy < lines.length; dy++) {
    const line = lines[dy];
    for (let dx = 0; dx < line.length; dx++) {
      const ch = line[dx];
      if (ch === ' ') continue; // space = skip; '.' = explicit erase
      setPx(g, ox + dx, oy + dy, ch);
    }
  }
  return g;
}

function shiftGrid(g, dx, dy) {
  const out = blankGrid();
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const ch = g[y][x];
      if (ch !== '.') setPx(out, x + dx, y + dy, ch);
    }
  }
  return out;
}

/**
 * Adds a 1px 4-connected cardinal 'k' outline around all non-empty, non-'k'
 * interior pixels. Guarantees 0 unclosed outline gaps and crisp fluffy steps.
 */
function addCardinalOutline(interior) {
  const out = cloneGrid(interior);
  const dirs = [
    [1, 0],
    [-1, 0],
    [0, 1],
    [0, -1],
  ];
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      if (interior[y][x] !== '.') continue;
      for (const [dx, dy] of dirs) {
        const nx = x + dx;
        const ny = y + dy;
        if (nx >= 0 && nx < W && ny >= 0 && ny < H) {
          const nch = interior[ny][nx];
          if (nch !== '.' && nch !== 'k') {
            out[y][x] = 'k';
            break;
          }
        }
      }
    }
  }
  return out;
}

// ---------------- Shared Lush Persian Head Module ----------------
// 16px wide tufted interior (18px outlined) x 10px tall interior (12px outlined).
// Features:
// - Rounded tufted Persian ears with pink inner ear (r) + mauve crease (t) + cream ear tuft
// - Forehead vertical cream/silver fur striations (m / s) matching Aris's reference
// - Expressive 3x2 jewel sapphire eyes (p w p / b b c) framed by cool silver-blue brow shade (s)
// - Centered 2px rose-pink nose (r) + classic :3 mauve-taupe smile (t) + plump white whisker pads (w)
// - Ruffled side cheek tufts + scalloped chin puff shaded with cool silver-blue (s / d)

function drawPersianHead(g, ox, oy, opts = {}) {
  const {
    earLeftDx = 0,
    earLeftDy = 0,
    earRightDx = 0,
    earRightDy = 0,
    eyeStyle = 'calm', // 'calm' | 'half' | 'closed' | 'happy' | 'wide' | 'glance_right' | 'sleep'
    mouth = 'none', // 'none' | 'meow' | 'nibble' | 'yawn'
    extraBlush = false,
    cheekPuff = false,
  } = opts;

  // 1. Small-to-medium rounded-triangular Persian ears with pink inner ear & mauve fold
  // Left ear (ox+1..ox+4, oy+0..oy+2)
  stamp(g, ox + 1 + earLeftDx, oy + earLeftDy, [
    ' wm ',
    'wrtm',
    'wtrw',
  ]);
  // Right ear (ox+11..ox+14, oy+0..oy+2)
  stamp(g, ox + 11 + earRightDx, oy + earRightDy, [
    ' mw ',
    'mtrw',
    'wrtw',
  ]);

  // 2. Sculpted tufted Persian head with forehead fur striations, ruffled cheeks & chin puff
  // Width 16 (dx 0..15), height 8 (dy 2..9) -> total interior dy 0..9 (10px tall)
  const headRows = [
    '  mmwswmswmm  ',   // oy+2 (dx 1..14) crown with vertical fur tuft shading
    ' mwmwswmswmwm ',   // oy+3 (dx 1..14) fluffy forehead & temple fur
    'mmwsmwssmswsmm',   // oy+4 (dx 1..14) soft cool-blue brow & nose-bridge shadow
    'mwwmwwsswwmwwm',   // oy+5 (dx 1..14) eye top row + fluffy side cheeks
    'mwwmwwsswwmwwm',   // oy+6 (dx 1..14) eye bottom row + cheek depth
    'wwmwwwwwwwwmww',   // oy+7 (dx 1..14) bright whisker pads + nose row
    'smmwwwwwwwwmms',   // oy+8 (dx 1..14) :3 smile + soft lower cheek shadow
    ' smmwmmmmwmms ',   // oy+9 (dx 1..14) chin puff + scalloped ruff edge
  ];
  stamp(g, ox + 1, oy + 2, headRows);

  // Organic 1px ruffled cheek fur tufts on outer left (ox+0) and outer right (ox+15)
  setPx(g, ox + 0, oy + 5, 'm');
  setPx(g, ox + 0, oy + 7, 'w');
  setPx(g, ox + 0, oy + 8, 's');
  setPx(g, ox + 15, oy + 5, 'm');
  setPx(g, ox + 15, oy + 7, 'w');
  setPx(g, ox + 15, oy + 8, 's');

  if (cheekPuff) {
    setPx(g, ox + 0, oy + 6, 'w');
    setPx(g, ox + 15, oy + 6, 'w');
  }

  // 3. Expressive 3x2 soulful jewel sapphire eyes (left: ox+3..5, right: ox+10..12, bridge: ox+6..9)
  // Symmetric inward sky-blue catchlights framed by connected dark pupil/lash + rich sapphire lower iris
  const lx = ox + 3;
  const rx = ox + 10;
  const ey = oy + 5;

  if (eyeStyle === 'calm') {
    // Deep soulful Persian jewel eyes matching Aris's reference (connected pupil + lash, bright catchlight, glowing sapphire rim)
    stamp(g, lx, ey, ['ppc', 'bpb']);
    stamp(g, rx, ey, ['cpp', 'bpb']);
  } else if (eyeStyle === 'wide') {
    // Wide alert sparkling jewel eyes (expanded luminous sky-blue glow, zero stray forehead dots)
    stamp(g, lx, ey, ['pcc', 'bpc']);
    stamp(g, rx, ey, ['ccp', 'cpb']);
  } else if (eyeStyle === 'glance_right') {
    // Eager right-directed sapphire gaze toward Chat Box / stimulus
    stamp(g, lx, ey, ['cpp', 'cbp']);
    stamp(g, rx, ey, ['cpp', 'cbp']);
  } else if (eyeStyle === 'half') {
    // Cozy mid-blink / drowsy half-lid
    stamp(g, lx, ey, ['mwm', 'pbp']);
    stamp(g, rx, ey, ['mwm', 'pbp']);
  } else if (eyeStyle === 'closed' || eyeStyle === 'sleep') {
    // Peaceful resting closed eye arc
    stamp(g, lx, ey, ['msm', 'ppp']);
    stamp(g, rx, ey, ['msm', 'ppp']);
  } else if (eyeStyle === 'happy') {
    // Joyful curved ^ ^ Persian smile eyes
    stamp(g, lx, ey, ['wpw', 'pmp']);
    stamp(g, rx, ey, ['wpw', 'pmp']);
  }

  // Soft cool shadow directly under outer eyes for 3D cheek puff depth
  setPx(g, ox + 3, oy + 7, 's');
  setPx(g, ox + 12, oy + 7, 's');

  // 4. Centered warm pink Persian nose (ox+7..8, oy+7) & classic mauve-taupe :3 mouth (oy+8..9)
  setPx(g, ox + 7, oy + 7, 'r');
  setPx(g, ox + 8, oy + 7, 'r');

  if (mouth === 'meow') {
    // Cute open pink talk mouth
    setPx(g, ox + 7, oy + 8, 't');
    setPx(g, ox + 8, oy + 8, 'r');
    setPx(g, ox + 7, oy + 9, 'r');
    setPx(g, ox + 8, oy + 9, 't');
  } else if (mouth === 'yawn') {
    // Cozy wide-open pink Persian yawn
    setPx(g, ox + 6, oy + 8, 't');
    setPx(g, ox + 7, oy + 8, 'r');
    setPx(g, ox + 8, oy + 8, 'r');
    setPx(g, ox + 9, oy + 8, 't');
    setPx(g, ox + 7, oy + 9, 'r');
    setPx(g, ox + 8, oy + 9, 'r');
  } else if (mouth === 'nibble') {
    setPx(g, ox + 7, oy + 8, 'r');
    setPx(g, ox + 8, oy + 8, 'r');
    setPx(g, ox + 7, oy + 9, 't');
    setPx(g, ox + 8, oy + 9, 't');
  } else {
    // Signature Persian :3 smile from Aris's reference:
    // mauve center stem + soft curved smile corners flanking bright white whisker pads
    setPx(g, ox + 5, oy + 8, 't');
    setPx(g, ox + 6, oy + 8, 'w');
    setPx(g, ox + 7, oy + 8, 't');
    setPx(g, ox + 8, oy + 8, 't');
    setPx(g, ox + 9, oy + 8, 'w');
    setPx(g, ox + 10, oy + 8, 't');
    // Bright plush chin puff directly beneath the :3 smile
    setPx(g, ox + 7, oy + 9, 'w');
    setPx(g, ox + 8, oy + 9, 'w');
  }

  // Subtle rosy cheek warmth (extra rosy during purr/eat/held)
  if (extraBlush) {
    setPx(g, ox + 2, oy + 7, 'r');
    setPx(g, ox + 3, oy + 7, 'r');
    setPx(g, ox + 12, oy + 7, 'r');
    setPx(g, ox + 13, oy + 7, 'r');
  } else {
    setPx(g, ox + 2, oy + 8, 'r');
    setPx(g, ox + 13, oy + 8, 'r');
  }

  return g;
}

// ---------------- Base Posture 1: sit_front ----------------
// Directly inspired by Aris's attached Persian reference (mirrored to face slightly 3/4 right):
// - Lush tufted head (y = 5..14, outline top y = 4 -> exact >=4px headroom!)
// - Cascading scalloped chest mane/ruff with warm-cream & cool-blue layered fur depth (y = 14..21)
// - TWO clearly sculpted front legs (x=13..16 & x=19..22) separated by a deep shadow cleft (x=17..18)
// - Delicate paw toes with mauve/pink ticks grounded strictly at y = 29 (outline y = 30)
// - Recessed shaded left haunch (x=9..12) + billowy layered plume tail hugging lower-left (x=4..12)

function buildSitFront(opts = {}) {
  const {
    headOpts = {},
    headDx = 0,
    headDy = 0,
    breathe = 0, // 0 or 1 subtle internal chest mane highlight lift
    tailShift = 0, // -1, 0, +1 gentle plume tail curl sway
    leftPawLift = 0,
    rightPawLift = 0,
    chestLift = 0,
    groomPawPhase = null, // null | 0 | 1 | 2 | 3 lifted right front paw grooming cheek
  } = opts;

  const g = blankGrid();

  // 1. Lush billowy curled plume tail wrapping around lower-left hip (x = 4..12, y = 21..29)
  const ty = 21 + (tailShift < 0 ? -1 : 0);
  const tx = 4 + (tailShift > 0 ? 1 : 0);
  stamp(g, tx, ty, [
    '  wmw   ', // billowy fluffy upper tip
    ' wmmwwm ',
    'wmmwwmms',
    'mmwwmmss',
    'mwwmmssd',
    'smmmssdd',
    ' dssdddd',
    '  dddsd ',
  ]);

  // 2. Sculpted seated body, lush scalloped chest mane hanging over leg tops, organic cleft & haunch
  const cy = 14 - chestLift;
  stamp(g, 9, cy, [
    '  ddssssssssdd  ', // y=14 deep under-chin & ruff shadow pocket
    ' smmwmmwwmmwmms ', // y=15 upper mane cascade
    'smwmwwmwwmwwmwms', // y=16 wide fluffy shoulder/chest ruff
    'mmwmmwwmmwwmmwmm', // y=17 layered warm cream + white mane tufts
    'mwwmwwmmwwmmwwmm', // y=18 rich cascading chest fur fluff
    'smmwwmwwmwwmwmms', // y=19 scalloped lower mane tufts hanging naturally over legs
    'dsmmwswwmmwswmms', // y=20 soft mane shadow transition into leg tops
    'dsmmwwsmddmswwms', // y=21 organic curved V-cleft beginning beneath chest mane
    'dsmswwmddswmwwmd', // y=22 sculpted left & right front legs
    'dsmmwwsddswmwwmd', // y=23
    'dsmswwsddswmwmmd', // y=24
    'ddmswwsddswmwmsd', // y=25
    'ddmswwmddswmwmsd', // y=26
    'ddmswwmddswmwmsd', // y=27 lower ankles
    'dsmswwmddswmwmmd', // y=28 paw tops
    'trmwtmwddmwtmwrt', // y=29 cute sculpted paws with subtle mauve/pink toe ticks (outline y=30!)
  ]);

  // Smooth organic lower-right haunch swell (replaces awkward high shoulder nub!)
  setPx(g, 25, cy + 7, 'm');
  setPx(g, 25, cy + 8, 's');
  setPx(g, 25, cy + 9, 's');
  setPx(g, 25, cy + 10, 'd');

  // Refine bottom cleft cleanly so the two front paws read as separate grounded feet
  setPx(g, 17, 28, 'd');
  setPx(g, 18, 28, 'd');
  setPx(g, 17, 29, '.');
  setPx(g, 18, 29, '.');
  // Subtle separation between tucked back left foot (x=9..11) and front-left paw (x=13..16)
  setPx(g, 12, 29, 'd');
  // Clean paw highlights on front-left (13..16) and front-right (19..22)
  stamp(g, 13, 27, [
    'mwwm',
    'wwwm',
    'wtwr',
  ]);
  stamp(g, 19, 27, [
    'mwwm',
    'wwwm',
    'rtww',
  ]);
  // Cute tucked back-left foot (x=9..11) & back-right hint (x=23..24)
  stamp(g, 9, 28, ['smm', 'rsm']);
  stamp(g, 23, 28, ['ms', 'ds']);

  if (breathe > 0) {
    // Soft internal chest-ruff highlight swell (preserves exact silhouette)
    stamp(g, 12, cy + 2, [
      'mwwwwmwwmwwm',
      'mmwwwwmmwwww',
    ]);
  }

  if (leftPawLift) {
    // Kneading lift on front-left paw
    stamp(g, 13, 26, ['mwwm', 'wwwm', 'rsws']);
    stamp(g, 13, 29, ['....']);
  }
  if (rightPawLift) {
    // Kneading lift on front-right paw
    stamp(g, 19, 26, ['mwwm', 'wwwm', 'swsr']);
    stamp(g, 19, 29, ['....']);
  }

  // 3. Lush Persian head (ox = 9 -> interior x = 9..24, center 16.5; oy = 5 -> outline top y = 4)
  drawPersianHead(g, 9 + headDx, 5 + headDy - chestLift, headOpts);

  // Optional lifted right front paw grooming right cheek tuft (GROOM_PAW)
  if (groomPawPhase !== null) {
    // Tuck right front ankle slightly inward while paw lifts to face
    stamp(g, 19, 27, [
      'smms',
      'dssd',
      'ddsd',
    ]);
    if (groomPawPhase === 0) {
      // f0: paw lifted beneath right cheek, clear shadow rim + pink bean pad
      stamp(g, 19, 14, [
        ' drtw',
        'dswww',
        'dsmwm',
        ' dddd',
      ]);
    } else if (groomPawPhase === 1) {
      // f1: paw presses gently into right cheek tuft as head dips
      stamp(g, 19, 13, [
        ' drtw',
        'dswww',
        'dsmwm',
        ' dddd',
      ]);
    } else if (groomPawPhase === 2) {
      // f2: paw swipes 1px outward along cheek fur
      stamp(g, 20, 13, [
        ' drtw',
        'dswww',
        'dsmwm',
        ' dddd',
      ]);
    } else if (groomPawPhase === 3) {
      // f3: paw lowers halfway across chest ruff with clear underside shadow
      stamp(g, 19, 17, [
        ' smwm',
        'dsrtw',
        'dsmwm',
        ' dddd',
      ]);
    }
  }

  return addCardinalOutline(g);
}

// ---------------- Base Posture 2: stand_side ----------------
// Lush chubby Persian standing side-3/4 right on sculpted non-crossing fluffy paws (y = 30),
// big tufted upright plume tail on the left (x = 3..9), layered cream/silver fur body,
// cascading chest ruff, and the exact same sculpted Persian head (x = 12..27, y = 6..15).

function buildStandSide(opts = {}) {
  const {
    headOpts = {},
    headDx = 0,
    headDy = 0,
    bodyDy = 0,
    tailDx = 0,
    tailDy = 0,
    paws = {
      bf: { dx: 0, lift: 0 },
      bn: { dx: 0, lift: 0 },
      fn: { dx: 0, lift: 0 },
      ff: { dx: 0, lift: 0 },
    },
    squashTorso = false,
  } = opts;

  const g = blankGrid();

  // 1. Lush billowy upright tufted plume tail on the left (x = 3..9, y = 10..23)
  const tx = 3 + tailDx;
  const ty = 10 + tailDy + bodyDy;
  stamp(g, tx, ty, [
    '  wm  ',
    ' wmmw ',
    'wmmwwm',
    'mwwmmw',
    'mwwmms',
    'mmwmss',
    'smwmss',
    ' smssd',
    '  mssd',
    '   sdd',
    '    dd',
  ]);

  // 2. Sculpted fluffy Persian torso with layered fur tufts & cascading chest ruff (x = 7..25, y = 16..24)
  const by = 16 + bodyDy + (squashTorso ? 1 : 0);
  stamp(g, 7, by, [
    '  mwmwmmddssssss ', // y=16 soft back ridge + under-chin ruff pocket
    ' mmwwmmwmwmmwwmwm', // y=17 plush shoulder + upper chest ruff
    'mwwmmwwmwwmwwmmww', // y=18 layered cream/white fur coat
    'mwwmwwmmwmmwwmmwm', // y=19
    'smwmwwsmwsmmwwmms', // y=20 sculpted flank fur tufts
    'smmwwssmmssmmwmms', // y=21 ribcage depth + chest mane underside
    ' ssmmsddssddmmss ', // y=22 lower belly shadow curve
    '  dssddddsddsss  ', // y=23 deep belly occlusion
  ]);

  // 3. Four sculpted fluffy paws grounded at y = 29 (outline y = 30) — near bright, far deep!
  const drawNearLeg = (baseX, paw) => {
    const lx = baseX + (paw.dx || 0);
    const topY = 23 + bodyDy;
    const botY = 29 - (paw.lift || 0);
    for (let y = topY; y <= botY; y++) {
      if (y === botY) {
        setPx(g, lx, y, 'm');
        setPx(g, lx + 1, y, 'w');
        setPx(g, lx + 2, y, 't');
      } else if (y === topY) {
        setPx(g, lx, y, 's');
        setPx(g, lx + 1, y, 'm');
        setPx(g, lx + 2, y, 'w');
      } else {
        setPx(g, lx, y, 's');
        setPx(g, lx + 1, y, 'w');
        setPx(g, lx + 2, y, 'm');
      }
    }
  };

  const drawFarLeg = (baseX, paw) => {
    const lx = baseX + (paw.dx || 0);
    const topY = 23 + bodyDy;
    const botY = 29 - (paw.lift || 0);
    for (let y = topY; y <= botY; y++) {
      setPx(g, lx, y, 'd');
      setPx(g, lx + 1, y, y === botY ? 's' : 'd');
    }
  };

  // Far legs tucked behind near legs (zero spider-legs, zero crossing outlines)
  drawFarLeg(8, paws.bf);
  drawFarLeg(21, paws.ff);
  drawNearLeg(10, paws.bn);
  drawNearLeg(18, paws.fn);

  // 4. Lush Persian head (ox = 12 -> interior x = 12..27, oy = 6 -> outline top y = 5)
  drawPersianHead(g, 12 + headDx, 6 + headDy + bodyDy + (squashTorso ? 1 : 0), headOpts);

  return addCardinalOutline(g);
}

// ---------------- Base Posture 3: loaf_curl ----------------
// Cozy curled snow-cream Persian marshmallow with rich layered fur tufts, tucked shaded plume tail,
// peaceful sleeping eyes & classic :3 mouth, grounded at y = 30.

function buildLoafCurl(opts = {}) {
  const {
    breathe = 0, // 0 or 1 soft dorsal breath rise
    tailTuck = 0, // 0 or 1 subtle tail fluff shift
    headOpts = { eyeStyle: 'sleep' },
  } = opts;

  const g = blankGrid();

  // 1. Plump layered fur back & curled marshmallow cloud (x = 5..26, y = 16..29)
  if (breathe) {
    stamp(g, 8, 15, ['  mwwmmwwm  ']);
  }
  stamp(g, 5, 16, [
    '   mmwwmmwwmm      ', // y=16
    '  mwwmmwwmmwwm     ', // y=17
    ' mwwmmwwmmwwmmw    ', // y=18
    'mmwwmmwwmmwwmmwm   ', // y=19
    'mwwmwwsmwwmwwmmwm  ', // y=20
    'mwwmmssmmwwmmwmms  ', // y=21
    'smwwmssmmwwmmwmms  ', // y=22
    'smmwmssmmwwmmwmmd  ', // y=23
    'ssmwmssdsmmwwmmdd  ', // y=24
    'dsmwmssdsmmwwmmdd  ', // y=25
    'dsmmmssddsmmwmddd  ', // y=26
    'ddssssddddssssddd  ', // y=27
    ' ddddddddddddddd   ', // y=28
  ]);

  // 2. Lush layered plume tail curled snugly around the left-front base (x = 4..16, y = 23..29)
  stamp(g, 4 + tailTuck, 23, [
    '  wmwmwwm  ',
    ' wmmwwmmws ',
    'mwwmmwwmmss',
    'smmwwmmwssd',
    'ssmmwwmmssd',
    ' dssmmmssdd',
    '  dddddddd ', // y=29 grounded -> outline y=30
  ]);

  // 3. Nestled sleeping Persian head (x = 12..27, y = 16..25) + tucked front paws (y = 27..29)
  drawPersianHead(g, 12, 16, headOpts);
  // Soft shaded under-chin & tucked fluffy paws grounded at y = 29
  stamp(g, 14, 26, [
    ' dssssssssd ',
    'smwwmsdsmwwm',
    'swwwmsdswwwm',
    'mtwmdddmwtm ', // y=29 grounded -> outline y=30
  ]);

  return addCardinalOutline(g);
}

// ---------------- Base Posture 4: belly_up ----------------
// Cozy rolled-on-back fluffy Persian showing warm cream fur belly, cool blue-grey side shadows,
// 4 sculpted fluffy upward paws with rose-pink toe beans, and joyful ^ ^ Persian eyes.

function buildBellyUp(opts = {}) {
  const {
    frontPawShift = 0,
    backPawShift = 0,
    tailShift = 0,
    extraBlush = false,
  } = opts;

  const g = blankGrid();

  // 1. Curled plume tail on lower-left rump (x = 4..8, y = 22..28)
  stamp(g, 4, 22 + tailShift, [
    ' wm ',
    'wmmw',
    'mmws',
    'smss',
    'ssdd',
    ' ddd',
  ]);

  // 2. Plush rounded belly cloud with warm-cream center & cool-silver lower curl (x = 6..25, y = 19..29)
  stamp(g, 6, 19, [
    '  mmwwmmwwmm   ',
    ' mwwmmwwmmwwm  ',
    'mmwwmmwwmmwwmm ',
    'mwwmwwmmwwmmwwm',
    'mwwmmwwwwmmwwmm',
    'smwwmmwwmmwwmms',
    'smmwwmwwmwwmmms',
    'ssmmwwmmwwmmssd',
    ' dssmmmmmmssdd ',
    '  ddssssssddd  ',
    '   dddddddddd  ', // y=29 grounded -> outline y=30
  ]);

  // 3. Four sculpted upward fluffy paws with warm rose-pink toe beans & mauve pads!
  // Back paw pair (left)
  stamp(g, 7 - backPawShift, 16, ['rtw', 'mww', 'smm']);
  stamp(g, 10 - backPawShift, 17, ['trm', 'ssm', 'dds']);
  // Front paw pair (center-right)
  stamp(g, 13 + frontPawShift, 16, ['wtr', 'wwm', 'mms']);
  stamp(g, 16 + frontPawShift, 17, ['mrt', 'mss', 'sdd']);

  // 4. Upside-down happy Persian head resting on back/crown on right side (x = 12..27, y = 20..29)
  // Draw canonical Persian head into a scratch grid, flip vertically so chin/:3 smile face upward,
  // happy eyes invert to cozy upside-down bliss arcs, and tufted ears rest against the ledge at y = 29!
  const headSrc = blankGrid();
  drawPersianHead(headSrc, 12, 0, {
    eyeStyle: 'happy',
    extraBlush,
  });
  // Soft crown/neck cushion resting on the floor behind the flipped ears (y = 27..29)
  stamp(g, 15, 27, [
    'smmwwmmws',
    'ssmmwwmsd',
    ' ddssssd ',
  ]);
  // Stamp vertically flipped head (src y = 0..9 -> dest y = 29..20)
  for (let sy = 0; sy < 10; sy++) {
    const dy = 29 - sy;
    for (let sx = 12; sx <= 27; sx++) {
      const ch = headSrc[sy][sx];
      if (ch === '.') continue;
      // Relight top chin edge (sy === 9 -> dy === 20) so lamp light hits upward-facing chin naturally
      if (sy === 9 && ch === 's') {
        setPx(g, sx, dy, 'm');
      } else {
        setPx(g, sx, dy, ch);
      }
    }
  }

  return addCardinalOutline(g);
}

// ---------------- Special Clip Builders (Mass-Locked to stand_side) ----------------

function buildStretchFrame(phase) {
  if (phase === 0) {
    return buildStandSide({
      headDx: 1,
      headDy: 1,
      tailDy: -1,
      paws: {
        bf: { dx: -1, lift: 0 },
        bn: { dx: -1, lift: 0 },
        fn: { dx: 1, lift: 0 },
        ff: { dx: 1, lift: 0 },
      },
    });
  }
  if (phase === 3) {
    return buildStandSide({
      headDx: 0,
      headDy: 1,
      tailDy: 0,
      paws: {
        bf: { dx: 0, lift: 0 },
        bn: { dx: 0, lift: 0 },
        fn: { dx: 1, lift: 0 },
        ff: { dx: 0, lift: 0 },
      },
    });
  }

  // f1 (full bow) & f2 (bliss hold + cheerful ^ ^ eyes + cozy yawn + high arched plume tail)
  const bliss = phase === 2;
  const g = blankGrid();

  // High arched billowy plume tail on left (x = 5..11, y = 7..20)
  stamp(g, 5 + (bliss ? 1 : 0), 7, [
    '  wm  ',
    ' wmmw ',
    'wmmwwm',
    'mwwmmw',
    'mwwmms',
    'mmwmss',
    'smwmss',
    ' smssd',
    '  mssd',
    '   sdd',
    '    dd',
  ]);

  // Lush plump hindquarters sloping smoothly into full low chest bow (mass-locked to stand_side)
  stamp(g, 7, 12, [
    '   mwmwmm   ',
    '  mmwmwmmw  ',
    ' mwwmmwwmmw ',
    'mwwmmwwmmwm ',
    'mwwmwwmmwwmm ',
    'mwwmwwmmwwmmm  ',
    'smwmwwsmmwwmmw ',
    'smmwwssmmwwmmww ',
    'ssmwwssmmwwmmwwm ',
    'dsmwwsddmmwwmmwwm',
    'dsmmwsddsmmwwmmwm',
    'dsmmwsdsssmmwwmms',
    'dsmmwd  dssmwwmms',
    'dsmmwd   smmwwmmm',
    'dsmmwd    mwwwwwm',
    'dmwmdd    wwwwwwwm',
    'mwtmdd    mmmmmmwt', // y=29 grounded -> outline y=30
  ]);

  // Extended fluffy front paws stretched forward along y = 26..29
  stamp(g, 21, 26, [
    ' mwwww ',
    'mwwwwwm',
    'wwwwwwm',
    'mmmwtmd',
  ]);

  // Low nestled lush Persian head (centered nicely so centroidX stays in [14.5, 17.5])
  drawPersianHead(g, 13, 15, {
    eyeStyle: bliss ? 'happy' : 'half',
    mouth: bliss ? 'yawn' : 'none',
    extraBlush: bliss,
  });

  return addCardinalOutline(g);
}

function buildHeldFrame(sway) {
  // Full chubby fluffy marshmallow Persian lifted off ground (sway = -1 or +1).
  // Same lush Persian head + cascading chest ruff + dangling fluffy paws — NEVER skinny!
  const g = blankGrid();

  // Soft dangling plume tail peeking from lower-left
  stamp(g, 5 + (sway > 0 ? 1 : 0), 17, [
    ' wm ',
    'wmmw',
    'mwws',
    'smss',
    'ssdd',
    ' ddd',
  ]);

  // Plump cascading ruff & chubby belly oval (x = 8..23, y = 14..24)
  stamp(g, 8, 14, [
    '  ddssssssssdd  ',
    ' smmwmmwwmmwmms ',
    'smwmwwmwwmwwmwms',
    'mmwmmwwmmwwmmwmm',
    'smmwswwmmwwswmms',
    'smmwwmwwmwwmwmms',
    'smmwwmwwmwwmwmms',
    'ssmmwwmwwmwwmmss',
    'dsmmwwmmwwmmwmsd',
    'ddssmmwwwwmmssdd',
    '  dddssssssddd  ',
  ]);

  // Soft tucked front paws on upper chest + dangling plump hind paws swaying left/right (lifted off y=30)
  const px = sway < 0 ? 0 : 1;
  stamp(g, 9 + px, 18, ['wm', 'ms', 'sd']);
  stamp(g, 20 + px, 18, ['mw', 'sm', 'ds']);
  // Plump dangling hind paws (y = 25..27 -> outline y = 28)
  stamp(g, 10 + px, 25, ['mwwm', 'smms', ' rtr']);
  stamp(g, 17 + px, 25, ['mwwm', 'smms', 'rtr ']);

  // Lush Persian head centered on top (ox = 8 -> interior x = 8..23, center 15.5)
  drawPersianHead(g, 8, 5, {
    eyeStyle: 'wide',
    mouth: 'none',
    extraBlush: true,
  });

  return addCardinalOutline(g);
}

// ---------------- Compose All 19 Canonical Clips ----------------

export function buildAllPersianClips() {
  const clips = {
    // 1. IDLE_SIT (exported under "idle" in .pal.json for pal.mjs check)
    idle: [
      buildSitFront(),
      buildSitFront({ tailShift: -1 }),
      buildSitFront({ breathe: 1, tailShift: -1 }),
      buildSitFront({ tailShift: 1 }),
    ],

    // 2. BLINK (eye-patch only over sit_front)
    blink: [
      buildSitFront({ headOpts: { eyeStyle: 'half' } }),
      buildSitFront({ headOpts: { eyeStyle: 'closed' } }),
    ],

    // 3. EAR_TWITCH (crisp 1px outward flick of rounded right ear)
    ear_twitch: [
      buildSitFront(),
      buildSitFront({ headOpts: { earRightDx: 1, earRightDy: 0 } }),
      buildSitFront(),
    ],

    // 4. WALK (4-frame alternating non-crossing fluffy paws from stand_side)
    walk: [
      buildStandSide({
        paws: {
          bf: { dx: 0, lift: 0 },
          bn: { dx: 1, lift: 0 },
          fn: { dx: 1, lift: 0 },
          ff: { dx: 0, lift: 0 },
        },
      }),
      buildStandSide({
        tailDy: -1,
        paws: {
          bf: { dx: 0, lift: 0 },
          bn: { dx: 0, lift: 1 },
          fn: { dx: 1, lift: 1 },
          ff: { dx: 0, lift: 0 },
        },
      }),
      buildStandSide({
        paws: {
          bf: { dx: 1, lift: 0 },
          bn: { dx: 0, lift: 0 },
          fn: { dx: 0, lift: 0 },
          ff: { dx: 1, lift: 0 },
        },
      }),
      buildStandSide({
        paws: {
          bf: { dx: 0, lift: 1 },
          bn: { dx: 0, lift: 0 },
          fn: { dx: 0, lift: 0 },
          ff: { dx: 1, lift: 1 },
        },
      }),
    ],

    // 5. TROT (4-frame brisk upbeat stride from stand_side)
    trot: [
      buildStandSide({
        bodyDy: -1,
        tailDy: -1,
        headDx: 1,
        headOpts: { earLeftDx: -1, earRightDx: -1 },
        paws: {
          bf: { dx: 0, lift: 0 },
          bn: { dx: 1, lift: 1 },
          fn: { dx: 1, lift: 1 },
          ff: { dx: 0, lift: 0 },
        },
      }),
      buildStandSide({
        tailDy: -1,
        headDx: 1,
        paws: {
          bf: { dx: 1, lift: 0 },
          bn: { dx: 0, lift: 0 },
          fn: { dx: 0, lift: 0 },
          ff: { dx: 1, lift: 0 },
        },
      }),
      buildStandSide({
        bodyDy: -1,
        tailDy: -1,
        headDx: 1,
        headOpts: { earLeftDx: -1, earRightDx: -1 },
        paws: {
          bf: { dx: 1, lift: 1 },
          bn: { dx: 0, lift: 0 },
          fn: { dx: 0, lift: 0 },
          ff: { dx: 1, lift: 1 },
        },
      }),
      buildStandSide({
        paws: {
          bf: { dx: 0, lift: 0 },
          bn: { dx: 0, lift: 0 },
          fn: { dx: 0, lift: 0 },
          ff: { dx: 0, lift: 0 },
        },
      }),
    ],

    // 6. HOP (crouch, lift y-2, apex/descend y-2, joyful soft land)
    hop: [
      buildStandSide({
        squashTorso: true,
        headOpts: { earLeftDx: -1, earRightDx: -1, eyeStyle: 'wide' },
      }),
      shiftGrid(
        buildStandSide({
          tailDy: 1,
          headOpts: { eyeStyle: 'wide' },
          paws: {
            bf: { dx: 0, lift: 1 },
            bn: { dx: 0, lift: 1 },
            fn: { dx: 1, lift: 1 },
            ff: { dx: 1, lift: 1 },
          },
        }),
        0,
        -2,
      ),
      shiftGrid(
        buildStandSide({
          tailDy: -1,
          headDx: 1,
          paws: {
            bf: { dx: 0, lift: 1 },
            bn: { dx: 0, lift: 1 },
            fn: { dx: 1, lift: 0 },
            ff: { dx: 1, lift: 0 },
          },
        }),
        0,
        -2,
      ),
      buildStandSide({
        squashTorso: true,
        headOpts: { cheekPuff: true, eyeStyle: 'happy', extraBlush: true },
      }),
    ],

    // 7. EAT (head dipped toward bowl on right, rhythmic chew & tail wag)
    eat: [
      buildStandSide({
        headDx: 1,
        headDy: 3,
        headOpts: { eyeStyle: 'half' },
      }),
      buildStandSide({
        headDx: 1,
        headDy: 4,
        tailDy: -1,
        headOpts: { eyeStyle: 'closed', mouth: 'nibble' },
      }),
      buildStandSide({
        headDx: 1,
        headDy: 3,
        tailDy: -1,
        headOpts: { eyeStyle: 'happy', cheekPuff: true, extraBlush: true },
      }),
      buildStandSide({
        headDx: 1,
        headDy: 4,
        tailDy: 0,
        headOpts: { eyeStyle: 'closed', mouth: 'nibble', extraBlush: true },
      }),
    ],

    // 8. PET_PURR (cheerful ^ ^ eyes, rosy blush, gentle alternating paw knead)
    pet_purr: [
      buildSitFront({
        headOpts: { eyeStyle: 'happy', extraBlush: true },
      }),
      buildSitFront({
        breathe: 1,
        leftPawLift: 1,
        tailShift: -1,
        headOpts: { eyeStyle: 'happy', extraBlush: true },
      }),
      buildSitFront({
        tailShift: -1,
        headOpts: { eyeStyle: 'happy', extraBlush: true, cheekPuff: true },
      }),
      buildSitFront({
        breathe: 1,
        rightPawLift: 1,
        tailShift: 1,
        headOpts: { eyeStyle: 'happy', extraBlush: true },
      }),
    ],

    // 9. STRETCH (4-frame plush bow stretch, mass-locked)
    stretch: [
      buildStretchFrame(0),
      buildStretchFrame(1),
      buildStretchFrame(2),
      buildStretchFrame(3),
    ],

    // 10. CURL_SLEEP (4-frame gentle marshmallow breathing loaf)
    curl_sleep: [
      buildLoafCurl({ breathe: 0, tailTuck: 0 }),
      buildLoafCurl({ breathe: 1, tailTuck: 0 }),
      buildLoafCurl({ breathe: 1, tailTuck: 1 }),
      buildLoafCurl({ breathe: 0, tailTuck: 0 }),
    ],

    // 11. BELLY_UP (3-frame playful rolled-on-back wiggle with pink toe beans)
    belly_up: [
      buildBellyUp({ frontPawShift: 0, backPawShift: 0, tailShift: 0 }),
      buildBellyUp({ frontPawShift: 1, backPawShift: 0, tailShift: -1, extraBlush: true }),
      buildBellyUp({ frontPawShift: 0, backPawShift: 1, tailShift: 0, extraBlush: true }),
    ],

    // 12. HELD (2-frame chubby marshmallow pendulum sway)
    held: [
      buildHeldFrame(-1),
      buildHeldFrame(1),
    ],

    // 13. ATTENTIVE_CHAT (glancing right toward Chat Box, polite meow/talk, curious ear flick)
    attentive_chat: [
      buildSitFront({
        headOpts: { eyeStyle: 'glance_right' },
      }),
      buildSitFront({
        tailShift: -1,
        headOpts: { eyeStyle: 'glance_right', mouth: 'meow' },
      }),
      buildSitFront({
        tailShift: -1,
        headOpts: { eyeStyle: 'glance_right', earRightDx: 1 },
      }),
      buildSitFront({
        headOpts: { eyeStyle: 'half' },
      }),
    ],

    // 14. ALERT_LOOK (perked ears, wide sparkling sapphire eyes, curious glance)
    alert_look: [
      buildSitFront({
        headOpts: { eyeStyle: 'wide' },
      }),
      buildSitFront({
        chestLift: 1,
        tailShift: -1,
        headOpts: { eyeStyle: 'glance_right' },
      }),
      buildSitFront({
        headOpts: { eyeStyle: 'calm' },
      }),
    ],

    // 15. GROOM_PAW (sit_front, 4f @ 200ms: lifts right paw to lick & swipe cheek tuft)
    groom_paw: [
      buildSitFront({
        groomPawPhase: 0,
        headOpts: { eyeStyle: 'calm' },
      }),
      buildSitFront({
        groomPawPhase: 1,
        headDy: 1,
        headOpts: { eyeStyle: 'half', extraBlush: true },
      }),
      buildSitFront({
        groomPawPhase: 2,
        headOpts: { eyeStyle: 'closed', cheekPuff: true, extraBlush: true },
      }),
      buildSitFront({
        groomPawPhase: 3,
        tailShift: 1,
        headOpts: { eyeStyle: 'half' },
      }),
    ],

    // 16. LOAF_AWAKE (loaf_curl, 4f @ 420ms: plush tucked loaf with open sapphire eyes)
    loaf_awake: [
      buildLoafCurl({
        breathe: 0,
        tailTuck: 0,
        headOpts: { eyeStyle: 'calm' },
      }),
      buildLoafCurl({
        breathe: 1,
        tailTuck: 0,
        headOpts: { eyeStyle: 'half' },
      }),
      buildLoafCurl({
        breathe: 1,
        tailTuck: 0,
        headOpts: { eyeStyle: 'calm', earRightDx: 1 },
      }),
      buildLoafCurl({
        breathe: 0,
        tailTuck: 1,
        headOpts: { eyeStyle: 'calm' },
      }),
    ],

    // 17. HEAD_TILT (sit_front, 3f @ 240ms: asymmetric curious head tilt + sapphire glance)
    head_tilt: [
      buildSitFront({
        headDx: 1,
        headOpts: {
          eyeStyle: 'wide',
          earLeftDy: 1,
          earRightDy: -1,
          cheekPuff: true,
        },
      }),
      buildSitFront({
        headDx: 1,
        tailShift: -1,
        headOpts: {
          eyeStyle: 'glance_right',
          earLeftDy: 1,
          earRightDy: -1,
          cheekPuff: true,
        },
      }),
      buildSitFront({
        headDx: 1,
        headOpts: {
          eyeStyle: 'wide',
          earLeftDy: 0,
          earRightDy: -1,
          cheekPuff: true,
        },
      }),
    ],

    // 18. POUNCE_WIGGLE (stand_side, 4f @ 110ms: crouched haunch wiggle & tail swish)
    pounce_wiggle: [
      buildStandSide({
        squashTorso: true,
        tailDx: 0,
        tailDy: 0,
        headOpts: { earLeftDx: -1, earRightDx: -1, eyeStyle: 'wide' },
        paws: {
          bf: { dx: 0, lift: 0 },
          bn: { dx: 0, lift: 0 },
          fn: { dx: 0, lift: 0 },
          ff: { dx: 0, lift: 0 },
        },
      }),
      buildStandSide({
        squashTorso: true,
        tailDx: 1,
        tailDy: -1,
        headOpts: { earLeftDx: -1, earRightDx: -1, eyeStyle: 'wide' },
        paws: {
          bf: { dx: 1, lift: 1 },
          bn: { dx: 0, lift: 0 },
          fn: { dx: 0, lift: 0 },
          ff: { dx: 0, lift: 0 },
        },
      }),
      buildStandSide({
        squashTorso: true,
        tailDx: 0,
        tailDy: 1,
        headOpts: { earLeftDx: -1, earRightDx: -1, eyeStyle: 'wide' },
        paws: {
          bf: { dx: 0, lift: 0 },
          bn: { dx: 1, lift: 1 },
          fn: { dx: 0, lift: 0 },
          ff: { dx: 0, lift: 0 },
        },
      }),
      buildStandSide({
        squashTorso: true,
        tailDx: 1,
        tailDy: 0,
        headOpts: { earLeftDx: -1, earRightDx: -1, eyeStyle: 'wide' },
        paws: {
          bf: { dx: 1, lift: 0 },
          bn: { dx: 0, lift: 0 },
          fn: { dx: 1, lift: 0 },
          ff: { dx: 0, lift: 0 },
        },
      }),
    ],

    // 19. YAWN_SIT (sit_front, 4f @ 220ms, one-shot: seated cozy yawn into :3 smile)
    yawn_sit: [
      buildSitFront({
        headOpts: { eyeStyle: 'half' },
      }),
      buildSitFront({
        breathe: 1,
        headOpts: {
          eyeStyle: 'closed',
          mouth: 'yawn',
          earLeftDx: -1,
          earRightDx: 1,
          earLeftDy: 1,
          earRightDy: 1,
        },
      }),
      buildSitFront({
        breathe: 1,
        headDy: 1,
        headOpts: {
          eyeStyle: 'closed',
          mouth: 'nibble',
          earLeftDx: -1,
          earRightDx: 1,
        },
      }),
      buildSitFront({
        headOpts: {
          eyeStyle: 'happy',
          mouth: 'none',
          extraBlush: true,
        },
      }),
    ],
  };

  return Object.fromEntries(
    Object.entries(clips).map(([name, frames]) => [name, frames.map(toRows)]),
  );
}

export const CLIP_FPS = {
  idle: 3,
  blink: 9,
  ear_twitch: 9,
  walk: 7,
  trot: 11,
  hop: 10,
  eat: 6,
  pet_purr: 5,
  stretch: 5,
  curl_sleep: 2,
  belly_up: 4,
  held: 5,
  attentive_chat: 5,
  alert_look: 6,
  groom_paw: 5,
  loaf_awake: 2,
  head_tilt: 4,
  pounce_wiggle: 9,
  yawn_sit: 5,
};

function savePalJson(filePath, pal) {
  const rowsArr = (rows) =>
    '[\n      ' + rows.map((r) => JSON.stringify(r)).join(',\n      ') + '\n    ]';
  const order = ['name', 'w', 'h', 'scale', 'does', 'gait', 'eyes', 'lid', 'start', 'palette'];
  let out =
    '{\n' +
    order
      .filter((k) => pal[k] !== undefined)
      .map((k) => `  ${JSON.stringify(k)}: ${JSON.stringify(pal[k])}`)
      .join(',\n');
  out +=
    ',\n  "base": [\n    ' +
    pal.base.map((r) => JSON.stringify(r)).join(',\n    ') +
    '\n  ]';
  out +=
    ',\n  "frames": {\n' +
    Object.entries(pal.frames)
      .map(([c, fr]) => `    ${JSON.stringify(c)}: [${fr.map(rowsArr).join(', ')}]`)
      .join(',\n') +
    '\n  }';
  out += ',\n  "fps": ' + JSON.stringify(pal.fps);
  out += ',\n  "auto": []\n}\n';
  fs.writeFileSync(filePath, out, 'utf8');
}

const isMain =
  process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isMain) {
  const frames = buildAllPersianClips();
  const pal = {
    name: 'mochi-persian',
    w: W,
    h: H,
    scale: 2,
    does: 'crawl',
    gait: 'legs',
    eyes: ['p', 'b', 'c'],
    lid: 'w',
    start: 'idle',
    palette: PERSIAN_PALETTE,
    base: frames.idle[0],
    frames,
    fps: CLIP_FPS,
  };
  savePalJson(OUT_PATH, pal);
  const clipCount = Object.keys(frames).length;
  const totalFrames = Object.values(frames).reduce((acc, f) => acc + f.length, 0);
  console.log(
    `wrote ${path.relative(process.cwd(), OUT_PATH)} (${W}x${H}, ${clipCount} clips, ${totalFrames} frames)`,
  );
}
