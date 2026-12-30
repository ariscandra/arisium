import {
  BOWL_ART_HEIGHT,
  BOWL_ART_WIDTH,
  BOWL_STATES,
  type BowlStateKey,
} from '@/lib/mochi/bowl-pal-data';
import type { MochiChatRect } from '@/lib/mochi/events';
import type { MochiState } from '@/lib/types';

export type BowlVisualState = BowlStateKey;

export const BOWL_DEFAULT_X_RATIO = 0.78;
export const BOWL_DRAG_HYSTERESIS_PX = 6;
export const BOWL_GRAVITY_PX_S2 = 1500;
export const BOWL_REFILL_SPARKLE_MS = 1000;
export const BOWL_DEFAULT_AUTO_REFILL_MINS = 45;
export const BOWL_PERSIST_DEBOUNCE_MS = 250;

const DESKTOP_CHAT_CLAMP_MIN_VW = 768;

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

export interface BowlPersistPatch {
  bowlXRatio?: number;
  bowlFoodLevel?: number;
  bowlLastRefillAt?: number | null;
}

export interface BowlSnapshot {
  x: number;
  xRatio: number;
  liftY: number;
  foodLevel: number;
  visualState: BowlVisualState;
  frameIndex: number;
  dragging: boolean;
  lastRefillAt: number | null;
  autoRefillMins: number;
  cssWidth: number;
  cssHeight: number;
}

export interface BowlEngineOptions {
  viewportWidth?: number;
  bowlCssWidth?: number;
  bowlCssHeight?: number;
  xRatio?: number;
  foodLevel?: number;
  lastRefillAt?: number | null;
  autoRefillMins?: number;
  reducedMotion?: boolean;
  now?: () => number;
}

export interface BowlAutoRefillCheckInput {
  bowlFoodLevel: number;
  bowlAutoRefillMins: number;
  lastFedAt: number | null;
  updatedAt: number;
  nowMs: number;
}

export interface BowlAutoRefillCheckResult {
  shouldRefill: boolean;
  elapsedMs: number;
  thresholdMs: number;
}

export function getBowlVisualState(
  foodLevel: number,
  sparkleActive: boolean,
): BowlVisualState {
  if (sparkleActive && foodLevel > 0) return 'refill_sparkle';
  if (foodLevel <= 0) return 'empty';
  if (foodLevel <= 50) return 'half';
  return 'full';
}

export function checkWallClockAutoRefill(
  input: BowlAutoRefillCheckInput,
): BowlAutoRefillCheckResult {
  const mins = clamp(
    input.bowlAutoRefillMins || BOWL_DEFAULT_AUTO_REFILL_MINS,
    5,
    240,
  );
  const thresholdMs = mins * 60_000;
  const anchor = input.lastFedAt ?? input.updatedAt;
  const elapsedMs = Math.max(0, input.nowMs - anchor);
  return {
    shouldRefill: input.bowlFoodLevel <= 0 && elapsedMs >= thresholdMs,
    elapsedMs,
    thresholdMs,
  };
}

export class MochiBowlEngine {
  public x = 0;
  public xRatio: number;
  public liftY = 0;
  public foodLevel: number;
  public lastRefillAt: number | null;
  public autoRefillMins: number;
  public dragging = false;
  public cssWidth: number;
  public cssHeight: number;

  private viewportWidth: number;
  private reducedMotion: boolean;
  private sparkleUntilMs = 0;
  private sparkleElapsedMs = 0;
  private frameIndex = 0;
  private lastVisualState: BowlVisualState;
  private nowFn: () => number;

  private chatRect: MochiChatRect | null = null;
  private pointerActive = false;
  private pointerStartX = 0;
  private pointerStartY = 0;
  private dragOriginX = 0;
  private dragOriginLiftY = 0;

  private vy = 0;
  private falling = false;
  private pendingPersistXRatio: number | null = null;
  private pendingPersistAtMs: number | null = null;

  constructor(options: BowlEngineOptions = {}) {
    this.nowFn = options.now ?? Date.now;
    this.viewportWidth = options.viewportWidth ?? 1280;
    this.cssWidth = options.bowlCssWidth ?? BOWL_ART_WIDTH * 2;
    this.cssHeight = options.bowlCssHeight ?? BOWL_ART_HEIGHT * 2;
    this.xRatio = clamp(options.xRatio ?? BOWL_DEFAULT_X_RATIO, 0.05, 0.95);
    this.foodLevel = clamp(options.foodLevel ?? 100, 0, 100);
    this.lastRefillAt = options.lastRefillAt ?? null;
    this.autoRefillMins = clamp(
      options.autoRefillMins ?? BOWL_DEFAULT_AUTO_REFILL_MINS,
      5,
      240,
    );
    this.reducedMotion = options.reducedMotion ?? false;
    this.x = this.clampXForChat(Math.round(this.viewportWidth * this.xRatio));
    this.lastVisualState = getBowlVisualState(this.foodLevel, false);
  }

  public getBounds(): [number, number] {
    const minX = 24;
    const maxX = Math.max(minX, Math.round(this.viewportWidth - this.cssWidth - 24));
    return [minX, maxX];
  }

  public getCenterX(): number {
    return this.x + this.cssWidth / 2;
  }

  private clampXForChat(rawX: number): number {
    const [minX, maxX] = this.getBounds();
    const bounded = clamp(Math.round(rawX), minX, maxX);
    if (
      this.chatRect &&
      this.chatRect.open &&
      this.chatRect.viewportWidth >= DESKTOP_CHAT_CLAMP_MIN_VW
    ) {
      const chatMaxX = Math.max(
        minX,
        Math.min(maxX, Math.round(this.chatRect.left - this.cssWidth - 12)),
      );
      if (bounded > chatMaxX) {
        return chatMaxX;
      }
    }
    return bounded;
  }

  public hydrate(
    state: Pick<
      MochiState,
      | 'bowlXRatio'
      | 'bowlFoodLevel'
      | 'bowlLastRefillAt'
      | 'bowlAutoRefillMins'
      | 'lastFedAt'
      | 'updatedAt'
    >,
    viewportWidth: number,
    bowlCssWidth: number,
    bowlCssHeight = Math.round((bowlCssWidth * BOWL_ART_HEIGHT) / BOWL_ART_WIDTH),
    nowMs = this.nowFn(),
  ): { autoRefilled: boolean; patch: BowlPersistPatch | null } {
    this.viewportWidth = viewportWidth;
    this.cssWidth = bowlCssWidth;
    this.cssHeight = bowlCssHeight;
    this.xRatio = clamp(state.bowlXRatio ?? BOWL_DEFAULT_X_RATIO, 0.05, 0.95);
    this.foodLevel = clamp(state.bowlFoodLevel ?? 100, 0, 100);
    this.lastRefillAt = state.bowlLastRefillAt ?? null;
    this.autoRefillMins = clamp(
      state.bowlAutoRefillMins || BOWL_DEFAULT_AUTO_REFILL_MINS,
      5,
      240,
    );
    this.x = this.clampXForChat(Math.round(viewportWidth * this.xRatio));
    this.lastVisualState = getBowlVisualState(this.foodLevel, false);

    const refillCheck = this.checkAutoRefill(
      state.lastFedAt,
      state.updatedAt,
      nowMs,
    );
    return { autoRefilled: refillCheck.refilled, patch: refillCheck.patch };
  }

  public updateViewport(
    viewportWidth: number,
    bowlCssWidth: number,
    bowlCssHeight: number,
  ): void {
    this.viewportWidth = viewportWidth;
    this.cssWidth = bowlCssWidth;
    this.cssHeight = bowlCssHeight;
    if (!this.dragging) {
      this.x = this.clampXForChat(Math.round(viewportWidth * this.xRatio));
    }
  }

  public setChatRect(rect: MochiChatRect): void {
    this.chatRect = { ...rect };
    if (Number.isFinite(rect.viewportWidth) && rect.viewportWidth > 0) {
      this.viewportWidth = rect.viewportWidth;
    }
    if (!this.dragging) {
      this.x = this.clampXForChat(Math.round(this.viewportWidth * this.xRatio));
    }
  }

  public setReducedMotion(reduced: boolean): void {
    this.reducedMotion = reduced;
    if (reduced) {
      this.sparkleUntilMs = 0;
      this.sparkleElapsedMs = 0;
      this.frameIndex = 0;
      if (this.falling) {
        this.liftY = 0;
        this.vy = 0;
        this.falling = false;
      }
      this.lastVisualState = getBowlVisualState(this.foodLevel, false);
    }
  }

  public pointerDown(pointerX: number, pointerY: number): void {
    this.pointerActive = true;
    this.dragging = false;
    this.falling = false;
    this.vy = 0;
    this.pointerStartX = pointerX;
    this.pointerStartY = pointerY;
    this.dragOriginX = this.x;
    this.dragOriginLiftY = this.liftY;
  }

  public pointerMove(pointerX: number, pointerY: number): boolean {
    if (!this.pointerActive) return false;

    const dx = pointerX - this.pointerStartX;
    const dy = pointerY - this.pointerStartY;

    if (!this.dragging) {
      if (Math.hypot(dx, dy) <= BOWL_DRAG_HYSTERESIS_PX) {
        return false;
      }
      this.dragging = true;
    }

    const [minX, maxX] = this.getBounds();
    this.x = clamp(Math.round(this.dragOriginX + dx), minX, maxX);
    this.liftY = Math.max(0, Math.round(this.dragOriginLiftY - dy));
    return true;
  }

  public pointerUp(
    nowMs = this.nowFn(),
  ): { wasDrag: boolean; droppedXRatio: number | null } {
    const wasDrag = this.dragging;
    this.pointerActive = false;
    this.dragging = false;

    if (!wasDrag) {
      return { wasDrag: false, droppedXRatio: null };
    }

    this.x = this.clampXForChat(this.x);
    this.xRatio = clamp(this.x / Math.max(320, this.viewportWidth), 0.05, 0.95);
    this.pendingPersistXRatio = this.xRatio;

    if (this.reducedMotion || this.liftY <= 0) {
      this.liftY = 0;
      this.vy = 0;
      this.falling = false;
      this.pendingPersistAtMs = nowMs + BOWL_PERSIST_DEBOUNCE_MS;
    } else {
      this.vy = 0;
      this.falling = true;
      this.pendingPersistAtMs = null;
    }

    return { wasDrag: true, droppedXRatio: this.xRatio };
  }

  public consumeFood(
    amount = 25,
    nowMs = this.nowFn(),
  ): { foodLevel: number; state: BowlVisualState } {
    this.foodLevel = clamp(this.foodLevel - amount, 0, 100);
    if (this.foodLevel <= 0) {
      this.sparkleUntilMs = 0;
      this.sparkleElapsedMs = 0;
      this.frameIndex = 0;
    }
    const sparkleActive =
      !this.reducedMotion && nowMs < this.sparkleUntilMs && this.foodLevel > 0;
    const state = getBowlVisualState(this.foodLevel, sparkleActive);
    this.lastVisualState = state;
    return { foodLevel: this.foodLevel, state };
  }

  public refill(
    reason: 'manual_refill' | 'auto_refill',
    nowMs = this.nowFn(),
  ): BowlPersistPatch {
    void reason;
    this.foodLevel = 100;
    this.lastRefillAt = nowMs;
    this.sparkleElapsedMs = 0;
    this.frameIndex = 0;
    this.sparkleUntilMs = this.reducedMotion ? 0 : nowMs + BOWL_REFILL_SPARKLE_MS;
    this.lastVisualState = getBowlVisualState(
      this.foodLevel,
      !this.reducedMotion,
    );
    return { bowlFoodLevel: 100, bowlLastRefillAt: nowMs };
  }

  public resetPosition(nowMs = this.nowFn()): BowlPersistPatch {
    void nowMs;
    this.xRatio = BOWL_DEFAULT_X_RATIO;
    this.x = this.clampXForChat(Math.round(this.viewportWidth * this.xRatio));
    this.liftY = 0;
    this.vy = 0;
    this.falling = false;
    this.dragging = false;
    this.pointerActive = false;
    this.pendingPersistXRatio = null;
    this.pendingPersistAtMs = null;
    return { bowlXRatio: this.xRatio };
  }

  public checkAutoRefill(
    lastFedAt: number | null,
    updatedAt: number,
    nowMs = this.nowFn(),
  ): { refilled: boolean; patch: BowlPersistPatch | null } {
    const check = checkWallClockAutoRefill({
      bowlFoodLevel: this.foodLevel,
      bowlAutoRefillMins: this.autoRefillMins,
      lastFedAt,
      updatedAt,
      nowMs,
    });
    if (!check.shouldRefill) return { refilled: false, patch: null };
    return { refilled: true, patch: this.refill('auto_refill', nowMs) };
  }

  public tick(
    dtMs: number,
    nowMs = this.nowFn(),
  ): { settled: boolean; xRatioToPersist: number | null; stateChanged: boolean } {
    const clampedDt = dtMs > 0 ? Math.min(dtMs, 500) : 0;
    let settled = false;
    let xRatioToPersist: number | null = null;

    if (this.falling && clampedDt > 0) {
      const dtSec = clampedDt / 1000;
      this.vy += BOWL_GRAVITY_PX_S2 * dtSec;
      this.liftY = Math.max(0, this.liftY - this.vy * dtSec);
      if (this.liftY <= 0) {
        this.liftY = 0;
        this.vy = 0;
        this.falling = false;
        settled = true;
        if (this.pendingPersistXRatio !== null) {
          this.pendingPersistAtMs = nowMs + BOWL_PERSIST_DEBOUNCE_MS;
        }
      }
    }

    if (this.pendingPersistAtMs !== null && nowMs >= this.pendingPersistAtMs) {
      xRatioToPersist = this.pendingPersistXRatio;
      this.pendingPersistXRatio = null;
      this.pendingPersistAtMs = null;
    }

    const sparkleActive =
      !this.reducedMotion && nowMs < this.sparkleUntilMs && this.foodLevel > 0;
    const nextState = getBowlVisualState(this.foodLevel, sparkleActive);
    let stateChanged = nextState !== this.lastVisualState;

    if (sparkleActive) {
      const sparkleDef = BOWL_STATES.refill_sparkle;
      this.sparkleElapsedMs += clampedDt;
      const nextFrame =
        Math.floor(this.sparkleElapsedMs / sparkleDef.frameDurationMs) %
        sparkleDef.frames.length;
      if (nextFrame !== this.frameIndex) {
        this.frameIndex = nextFrame;
        stateChanged = true;
      }
    } else {
      if (this.frameIndex !== 0) {
        this.frameIndex = 0;
        stateChanged = true;
      }
      this.sparkleElapsedMs = 0;
    }

    this.lastVisualState = nextState;
    return { settled, xRatioToPersist, stateChanged };
  }

  public getSnapshot(nowMs = this.nowFn()): BowlSnapshot {
    const sparkleActive =
      !this.reducedMotion && nowMs < this.sparkleUntilMs && this.foodLevel > 0;
    return {
      x: this.x,
      xRatio: this.xRatio,
      liftY: this.liftY,
      foodLevel: this.foodLevel,
      visualState: getBowlVisualState(this.foodLevel, sparkleActive),
      frameIndex: sparkleActive ? this.frameIndex : 0,
      dragging: this.dragging,
      lastRefillAt: this.lastRefillAt,
      autoRefillMins: this.autoRefillMins,
      cssWidth: this.cssWidth,
      cssHeight: this.cssHeight,
    };
  }
}
