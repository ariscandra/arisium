import type { MochiAnimState } from '@/lib/mochi/events';
import {
  MOCHI_FX_PAL,
  MOCHI_FX_PALETTE,
  MOCHI_HEAD_16,
  MOCHI_STATE_TO_CLIP,
  PERSIAN_ART_SIZE,
  PERSIAN_CLIPS,
  PERSIAN_FLIP_AXIS_X,
  PERSIAN_GROUND_Y,
  PERSIAN_PALETTE,
  type MochiFxPalKey,
  type PersianClipKey,
} from '@/lib/mochi/persian-pal-data';

export {
  MOCHI_FX_PAL,
  MOCHI_FX_PALETTE,
  MOCHI_HEAD_16,
  MOCHI_STATE_TO_CLIP,
  PERSIAN_ART_SIZE,
  PERSIAN_CLIPS,
  PERSIAN_FLIP_AXIS_X,
  PERSIAN_GROUND_Y,
  PERSIAN_PALETTE,
  type MochiFxPalKey,
  type PersianClipKey,
};

/**
 * Pass 12 Persian V2 logical geometry & scale constants.
 * Self-hosted ASCII pal data in `persian-pal-data.ts` replaces legacy PNG sheets.
 */
export const MOCHI_ATLAS = {
  artSize: PERSIAN_ART_SIZE,
  cellW: PERSIAN_ART_SIZE,
  cellH: PERSIAN_ART_SIZE,
  fxCellSize: 16,
  scale: 2, // Default integer scale (64x64 CSS px at 1x DPR)
  targetDesktopCssPx: 64,
  targetCompactCssPx: 56,
  groundBaselineY: PERSIAN_GROUND_Y,
  flipAxisX: PERSIAN_FLIP_AXIS_X,
} as const;

export interface FrameAnchor {
  /** Logical X (0..31) of crown center when facing RIGHT; mirrored around x = 16 as (32 - x) */
  x: number;
  /** Logical Y (0..31) just above crown/ears where 16x16 floating FX bottom-center anchors */
  y: number;
  /** False during BELLY_UP / ROLL transitions to suppress upright-only overlays */
  upright: boolean;
}

export interface AnimDef {
  clipKey: PersianClipKey;
  /** Ordered frame indices within `PERSIAN_CLIPS[clipKey].frames` */
  frameIndices: readonly number[];
  frames: number;
  frameMs: number;
  loop: boolean;
  tickMs: 33 | 100 | 250;
  anchors: readonly FrameAnchor[];
}

export interface FxSpriteDef {
  palKey: MochiFxPalKey;
  frames: number;
  frameMs: number;
}

export type MochiFxKey =
  | 'heart'
  | 'zzz'
  | 'sparkle'
  | 'crumb'
  | 'alert'
  | 'fish'
  | 'thinking'
  | 'lightbulb'
  | 'dropped_treat';

export const MOCHI_FX: Readonly<Record<MochiFxKey, FxSpriteDef>> = {
  heart: {
    palKey: 'heart',
    frames: MOCHI_FX_PAL.heart.frames.length,
    frameMs: MOCHI_FX_PAL.heart.frameDurationMs,
  },
  zzz: {
    palKey: 'zzz',
    frames: MOCHI_FX_PAL.zzz.frames.length,
    frameMs: MOCHI_FX_PAL.zzz.frameDurationMs,
  },
  sparkle: {
    palKey: 'sparkle',
    frames: MOCHI_FX_PAL.sparkle.frames.length,
    frameMs: MOCHI_FX_PAL.sparkle.frameDurationMs,
  },
  crumb: {
    palKey: 'crumb',
    frames: MOCHI_FX_PAL.crumb.frames.length,
    frameMs: MOCHI_FX_PAL.crumb.frameDurationMs,
  },
  alert: {
    palKey: 'alert',
    frames: MOCHI_FX_PAL.alert.frames.length,
    frameMs: MOCHI_FX_PAL.alert.frameDurationMs,
  },
  fish: {
    palKey: 'fish',
    frames: MOCHI_FX_PAL.fish.frames.length,
    frameMs: MOCHI_FX_PAL.fish.frameDurationMs,
  },
  thinking: {
    palKey: 'thinking',
    frames: MOCHI_FX_PAL.thinking.frames.length,
    frameMs: MOCHI_FX_PAL.thinking.frameDurationMs,
  },
  lightbulb: {
    palKey: 'lightbulb',
    frames: MOCHI_FX_PAL.lightbulb.frames.length,
    frameMs: MOCHI_FX_PAL.lightbulb.frameDurationMs,
  },
  dropped_treat: {
    palKey: 'crumb',
    frames: MOCHI_FX_PAL.crumb.frames.length,
    frameMs: MOCHI_FX_PAL.crumb.frameDurationMs,
  },
};

function makeAnimDef(
  clipKey: PersianClipKey,
  options?: {
    frameIndices?: readonly number[];
    loop?: boolean;
    uprightOverride?: boolean;
  },
): AnimDef {
  const clip = PERSIAN_CLIPS[clipKey];
  const indices =
    options?.frameIndices ?? clip.frames.map((_, idx) => idx);
  const anchors: FrameAnchor[] = indices.map((idx) => {
    const base = clip.frameCrownAnchors?.[idx] ?? clip.crownAnchor;
    return {
      x: base.x,
      y: base.y,
      upright: options?.uprightOverride ?? base.upright,
    };
  });
  return {
    clipKey,
    frameIndices: indices,
    frames: indices.length,
    frameMs: clip.frameDurationMs,
    loop: options?.loop ?? clip.loop,
    tickMs: clip.tickMs,
    anchors,
  };
}

export const MOCHI_ANIMS: Readonly<Record<MochiAnimState, AnimDef>> = {
  IDLE_SIT: makeAnimDef('IDLE_SIT'),
  PERCH: makeAnimDef('IDLE_SIT'),
  BLINK: makeAnimDef('BLINK', { loop: false }),
  WALK: makeAnimDef('WALK'),
  TROT: makeAnimDef('TROT'),
  CROUCH: makeAnimDef('HOP', { frameIndices: [0], loop: true }),
  POUNCE: makeAnimDef('HOP', { frameIndices: [0, 1, 2], loop: false }),
  JUMP_JOY: makeAnimDef('HOP', { frameIndices: [0, 1, 2, 3], loop: false }),
  LAND: makeAnimDef('HOP', { frameIndices: [2, 3], loop: false }),
  EAT_TREAT: makeAnimDef('EAT', { loop: true }),
  PURR: makeAnimDef('PET_PURR'),
  KNEAD: makeAnimDef('PET_PURR'),
  GROOM: makeAnimDef('PET_PURR'),
  WAKE_STRETCH: makeAnimDef('STRETCH', { loop: false }),
  YAWN: makeAnimDef('STRETCH', { frameIndices: [1, 2, 3], loop: false }),
  CURL_SLEEP: makeAnimDef('CURL_SLEEP'),
  LOAF: makeAnimDef('CURL_SLEEP', { frameIndices: [0, 1], loop: true }),
  LIE_DOWN: makeAnimDef('CURL_SLEEP', { frameIndices: [0], loop: false }),
  WAKE_UP: makeAnimDef('CURL_SLEEP', { frameIndices: [3], loop: false }),
  BELLY_UP: makeAnimDef('BELLY_UP', { uprightOverride: false }),
  ROLL_OVER: makeAnimDef('BELLY_UP', {
    frameIndices: [0],
    loop: false,
    uprightOverride: false,
  }),
  ROLL_BACK: makeAnimDef('BELLY_UP', {
    frameIndices: [2],
    loop: false,
    uprightOverride: false,
  }),
  HELD: makeAnimDef('HELD'),
  FALL: makeAnimDef('HELD'),
  ATTENTIVE_CHAT: makeAnimDef('ATTENTIVE_CHAT'),
  MEOW_CHAT: makeAnimDef('ATTENTIVE_CHAT', {
    frameIndices: [1, 2],
    loop: false,
  }),
  THINKING: makeAnimDef('ATTENTIVE_CHAT', {
    frameIndices: [0, 2],
    loop: true,
  }),
  CURIOUS_LOOK: makeAnimDef('ALERT_LOOK', { loop: true }),
  STARTLED_ALERT: makeAnimDef('ALERT_LOOK', { loop: false }),
};

export const kFrameAnchors: Readonly<
  Record<MochiAnimState, readonly FrameAnchor[]>
> = {
  IDLE_SIT: MOCHI_ANIMS.IDLE_SIT.anchors,
  BLINK: MOCHI_ANIMS.BLINK.anchors,
  WALK: MOCHI_ANIMS.WALK.anchors,
  TROT: MOCHI_ANIMS.TROT.anchors,
  LOAF: MOCHI_ANIMS.LOAF.anchors,
  CURL_SLEEP: MOCHI_ANIMS.CURL_SLEEP.anchors,
  LIE_DOWN: MOCHI_ANIMS.LIE_DOWN.anchors,
  WAKE_UP: MOCHI_ANIMS.WAKE_UP.anchors,
  WAKE_STRETCH: MOCHI_ANIMS.WAKE_STRETCH.anchors,
  YAWN: MOCHI_ANIMS.YAWN.anchors,
  PURR: MOCHI_ANIMS.PURR.anchors,
  KNEAD: MOCHI_ANIMS.KNEAD.anchors,
  GROOM: MOCHI_ANIMS.GROOM.anchors,
  ROLL_OVER: MOCHI_ANIMS.ROLL_OVER.anchors,
  BELLY_UP: MOCHI_ANIMS.BELLY_UP.anchors,
  ROLL_BACK: MOCHI_ANIMS.ROLL_BACK.anchors,
  HELD: MOCHI_ANIMS.HELD.anchors,
  FALL: MOCHI_ANIMS.FALL.anchors,
  MEOW_CHAT: MOCHI_ANIMS.MEOW_CHAT.anchors,
  ATTENTIVE_CHAT: MOCHI_ANIMS.ATTENTIVE_CHAT.anchors,
  THINKING: MOCHI_ANIMS.THINKING.anchors,
  CURIOUS_LOOK: MOCHI_ANIMS.CURIOUS_LOOK.anchors,
  STARTLED_ALERT: MOCHI_ANIMS.STARTLED_ALERT.anchors,
  EAT_TREAT: MOCHI_ANIMS.EAT_TREAT.anchors,
  LAND: MOCHI_ANIMS.LAND.anchors,
  JUMP_JOY: MOCHI_ANIMS.JUMP_JOY.anchors,
  CROUCH: MOCHI_ANIMS.CROUCH.anchors,
  POUNCE: MOCHI_ANIMS.POUNCE.anchors,
  PERCH: MOCHI_ANIMS.PERCH.anchors,
};

/**
 * Symmetric horizontal flip around exact center x = 16 (32 - ax).
 */
export function getFlippedAnchorX(anchorX: number): number {
  return PERSIAN_ART_SIZE - anchorX;
}

/**
 * Resolves the concrete ASCII frame grid for any MochiAnimState or EAR_TWITCH micro-clip.
 */
export function resolvePersianFrame(
  stateOrClip: MochiAnimState | 'EAR_TWITCH',
  frameIndex: number,
): { clipKey: PersianClipKey; clipFrameIndex: number; frame: readonly string[] } {
  if (stateOrClip === 'EAR_TWITCH') {
    const clip = PERSIAN_CLIPS.EAR_TWITCH;
    const idx = ((frameIndex % clip.frames.length) + clip.frames.length) % clip.frames.length;
    return { clipKey: 'EAR_TWITCH', clipFrameIndex: idx, frame: clip.frames[idx] };
  }
  const def = MOCHI_ANIMS[stateOrClip];
  const clip = PERSIAN_CLIPS[def.clipKey];
  const safeLocal =
    ((frameIndex % def.frameIndices.length) + def.frameIndices.length) %
    def.frameIndices.length;
  const clipFrameIndex = def.frameIndices[safeLocal] ?? 0;
  return {
    clipKey: def.clipKey,
    clipFrameIndex,
    frame: clip.frames[clipFrameIndex] ?? clip.frames[0],
  };
}

export function resolvePersianFxFrame(
  key: MochiFxKey,
  frameIndex: number,
): { palKey: MochiFxPalKey; frameIndex: number; frame: readonly string[] } {
  const def = MOCHI_FX[key];
  const pal = MOCHI_FX_PAL[def.palKey];
  const idx = ((frameIndex % pal.frames.length) + pal.frames.length) % pal.frames.length;
  return { palKey: def.palKey, frameIndex: idx, frame: pal.frames[idx] };
}

export interface PixelScaleMetrics {
  dpr: number;
  k: number;
  cssPx: number;
  backingPx: number;
}

/**
 * Computes exact physical-pixel integer scale `k` for zero fractional-DPI shimmer.
 */
export function computePixelScale(
  targetCssPx: number,
  dpr = 1,
  artSize = PERSIAN_ART_SIZE,
): PixelScaleMetrics {
  const safeDpr = Number.isFinite(dpr) && dpr > 0 ? dpr : 1;
  const k = Math.max(2, Math.round((targetCssPx * safeDpr) / artSize));
  const backingPx = artSize * k;
  const cssPx = backingPx / safeDpr;
  return { dpr: safeDpr, k, cssPx, backingPx };
}
