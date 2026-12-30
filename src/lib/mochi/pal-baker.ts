// Pure client-side offscreen canvas baker for self-hosted Piixpal ASCII sprites.
// Zero external dependencies, zero network fetches, zero PNG atlas bleed.

export type PalPalette = Readonly<Record<string, string>>;
export type PalFrame = readonly string[];

export interface BakedPalFrame {
  readonly width: number;
  readonly height: number;
  readonly canvas: HTMLCanvasElement;
}

export interface BakeOptions {
  /** Mirror horizontally across the exact grid center (x -> width - 1 - x). */
  mirrorX?: boolean;
  /** Optional color overrides layered onto the base palette (e.g. eye tints). */
  paletteOverrides?: PalPalette;
}

type RgbaTuple = readonly [number, number, number, number];

const frameCache = new Map<string, BakedPalFrame>();
const clipCache = new Map<string, readonly BakedPalFrame[]>();
const dataUrlCache = new Map<string, string>();
const paletteIdMap = new WeakMap<object, number>();
const frameIdMap = new WeakMap<object, number>();
let nextWeakId = 1;

function getObjectId(obj: object, map: WeakMap<object, number>): number {
  let id = map.get(obj);
  if (id === undefined) {
    id = nextWeakId++;
    map.set(obj, id);
  }
  return id;
}

function parseHexColor(hex: string): RgbaTuple {
  const clean = hex.startsWith('#') ? hex.slice(1) : hex;
  if (clean.length === 3) {
    const r = parseInt(clean[0] + clean[0], 16);
    const g = parseInt(clean[1] + clean[1], 16);
    const b = parseInt(clean[2] + clean[2], 16);
    return [r, g, b, 255];
  }
  if (clean.length === 6) {
    const r = parseInt(clean.slice(0, 2), 16);
    const g = parseInt(clean.slice(2, 4), 16);
    const b = parseInt(clean.slice(4, 6), 16);
    return [r, g, b, 255];
  }
  if (clean.length === 8) {
    const r = parseInt(clean.slice(0, 2), 16);
    const g = parseInt(clean.slice(2, 4), 16);
    const b = parseInt(clean.slice(4, 6), 16);
    const a = parseInt(clean.slice(6, 8), 16);
    return [r, g, b, a];
  }
  return [0, 0, 0, 0];
}

function buildRgbaLookup(
  palette: PalPalette,
  overrides?: PalPalette,
): Map<string, RgbaTuple> {
  const lookup = new Map<string, RgbaTuple>();
  for (const [key, hex] of Object.entries(palette)) {
    lookup.set(key, parseHexColor(hex));
  }
  if (overrides) {
    for (const [key, hex] of Object.entries(overrides)) {
      lookup.set(key, parseHexColor(hex));
    }
  }
  return lookup;
}

function buildPaletteKey(palette: PalPalette, overrides?: PalPalette): string {
  const baseId = getObjectId(palette, paletteIdMap);
  if (!overrides) return `p${baseId}`;
  const overridePart = Object.entries(overrides)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([k, v]) => `${k}:${v}`)
    .join(',');
  return `p${baseId}:${overridePart}`;
}

/**
 * Bakes a single ASCII frame into a 1:1 offscreen HTMLCanvasElement using
 * `createImageData` + `putImageData`. Throws only if invoked without a DOM.
 */
export function bakePalFrame(
  frame: PalFrame,
  palette: PalPalette,
  options: BakeOptions = {},
): BakedPalFrame {
  const height = frame.length;
  const width = height > 0 ? frame[0].length : 0;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;

  const ctx = canvas.getContext('2d');
  if (!ctx || width === 0 || height === 0) {
    return { width, height, canvas };
  }

  const lookup = buildRgbaLookup(palette, options.paletteOverrides);
  const imageData = ctx.createImageData(width, height);
  const data = imageData.data;
  const mirrorX = options.mirrorX === true;

  for (let y = 0; y < height; y++) {
    const row = frame[y];
    const rowOffset = y * width;
    for (let x = 0; x < width; x++) {
      const ch = row[x];
      if (ch === '.' || ch === undefined) continue;
      const rgba = lookup.get(ch);
      if (!rgba) continue;
      const targetX = mirrorX ? width - 1 - x : x;
      const idx = (rowOffset + targetX) * 4;
      data[idx] = rgba[0];
      data[idx + 1] = rgba[1];
      data[idx + 2] = rgba[2];
      data[idx + 3] = rgba[3];
    }
  }

  ctx.putImageData(imageData, 0, 0);
  return { width, height, canvas };
}

/**
 * Lazily bakes and caches a single ASCII frame keyed by frame identity, palette,
 * mirror direction, and optional overrides.
 */
export function getBakedPalFrame(
  frame: PalFrame,
  palette: PalPalette,
  options: BakeOptions = {},
): BakedPalFrame {
  const fId = getObjectId(frame, frameIdMap);
  const pKey = buildPaletteKey(palette, options.paletteOverrides);
  const cacheKey = `${fId}|${pKey}|${options.mirrorX ? 'L' : 'R'}`;
  const cached = frameCache.get(cacheKey);
  if (cached) return cached;

  const baked = bakePalFrame(frame, palette, options);
  frameCache.set(cacheKey, baked);
  return baked;
}

/**
 * Lazily bakes and caches all frames of an animation clip.
 */
export function bakePalClip(
  frames: readonly PalFrame[],
  palette: PalPalette,
  options: BakeOptions = {},
): readonly BakedPalFrame[] {
  const clipId = getObjectId(frames, frameIdMap);
  const pKey = buildPaletteKey(palette, options.paletteOverrides);
  const cacheKey = `clip|${clipId}|${pKey}|${options.mirrorX ? 'L' : 'R'}`;
  const cached = clipCache.get(cacheKey);
  if (cached) return cached;

  const bakedFrames = frames.map((frame) =>
    getBakedPalFrame(frame, palette, options),
  );
  clipCache.set(cacheKey, bakedFrames);
  return bakedFrames;
}

/**
 * Draws a baked offscreen frame onto a destination 2D context at an exact
 * integer scale with imageSmoothingEnabled disabled (pixel-sharp).
 */
export function drawBakedPalFrame(
  ctx: CanvasRenderingContext2D,
  baked: BakedPalFrame,
  dx: number,
  dy: number,
  scale = 1,
): void {
  const intScale = Math.max(1, Math.round(scale));
  ctx.imageSmoothingEnabled = false;
  ctx.drawImage(
    baked.canvas,
    0,
    0,
    baked.width,
    baked.height,
    Math.round(dx),
    Math.round(dy),
    baked.width * intScale,
    baked.height * intScale,
  );
}

/**
 * Renders an ASCII pixel frame into a crisp nearest-neighbor PNG data URL
 * (cached per frame, palette, integer scale, and mirror flag) for lightweight
 * React badges in DeskLedge, MochiChatDrawer, and /login.
 */
export function renderPalFrameToDataUrl(
  frame: PalFrame,
  palette: PalPalette,
  scale = 1,
  options: BakeOptions = {},
): string {
  const intScale = Math.max(1, Math.round(scale));
  const fId = getObjectId(frame, frameIdMap);
  const pKey = buildPaletteKey(palette, options.paletteOverrides);
  const cacheKey = `url|${fId}|${pKey}|${intScale}|${options.mirrorX ? 'L' : 'R'}`;
  const cached = dataUrlCache.get(cacheKey);
  if (cached) return cached;

  const baked = getBakedPalFrame(frame, palette, options);
  if (intScale === 1) {
    const url = baked.canvas.toDataURL('image/png');
    dataUrlCache.set(cacheKey, url);
    return url;
  }

  const scaled = document.createElement('canvas');
  scaled.width = baked.width * intScale;
  scaled.height = baked.height * intScale;
  const ctx = scaled.getContext('2d');
  if (ctx) {
    drawBakedPalFrame(ctx, baked, 0, 0, intScale);
  }
  const url = scaled.toDataURL('image/png');
  dataUrlCache.set(cacheKey, url);
  return url;
}

/**
 * Clears all lazy baker caches (primarily useful for deterministic unit tests).
 */
export function clearPalBakerCache(): void {
  frameCache.clear();
  clipCache.clear();
  dataUrlCache.clear();
}
