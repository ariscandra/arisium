import {
  PET_REACTION_TO_ANIM,
  workspaceBus,
  type MochiAnimState,
  type MochiChatRect,
  type MochiNudgeKind,
  type PetReactionAnimation,
} from '@/lib/mochi/events';
import {
  BUBBLE_MICRO_COOLDOWN_MS,
  BUBBLE_MICRO_DURATION_MS,
  MOCHI_MICRO_BUBBLES,
  type MochiMicroBubbleKind,
} from '@/lib/mochi/proactive-bubbles';
import {
  MOCHI_ANIMS,
  MOCHI_ATLAS,
  PERSIAN_CLIPS,
  getFlippedAnchorX,
  type FrameAnchor,
  type MochiFxKey,
} from '@/lib/mochi/sprite-manifest';
import { noopMochiSfx, type MochiSfxHook } from '@/lib/mochi/sfx';
import type { MochiActivityLevel } from '@/lib/types';

export { getFlippedAnchorX };

export interface MochiNeeds {
  energy: number;
  boredom: number;
  affection: number;
}

export interface DroppedTreat {
  x: number;
  createdAt: number;
}

export interface ActiveFx {
  key: MochiFxKey;
  untilMs: number; // Infinity for state-bound FX (zzz, thinking, etc.)
  persistent: boolean;
}

export interface SpeechBubble {
  text: string;
  untilMs: number;
}

export interface ProactiveNudge {
  kind: MochiNudgeKind;
  tooltip: string;
  createdAt: number;
  expiresAt: number;
  action: 'brainstorm' | 'tidy' | 'treat' | 'calendar' | 'tasks';
}

export interface MochiPetConfig {
  viewportWidth: number;
  scale: number;
  spriteCssWidth?: number;
  stayHere: boolean;
  activityLevel: MochiActivityLevel;
  reducedMotion: boolean;
  sfxEnabled: boolean;
  proactiveNudgesEnabled: boolean;
  showAmbientGreetings: boolean;
}

export interface RestoreNeedsResult {
  welcomeBack: boolean;
  greeting: string | null;
}

export interface MochiEngineSnapshot {
  x: number;
  liftY: number;
  dir: 1 | -1;
  anim: MochiAnimState;
  frameIndex: number;
  anchor: FrameAnchor;
  flippedAnchorX: number;
  needs: MochiNeeds;
  activity: string;
  petProgress: number;
  chatOpen: boolean;
  streaming: boolean;
  droppedTreat: DroppedTreat | null;
  fx: ActiveFx | null;
  bubble: SpeechBubble | null;
  nudge: ProactiveNudge | null;
  calendarNeedsReconnect: boolean;
  config: MochiPetConfig;
  tickMs: 33 | 100 | 250;
}

export const INITIAL_NEEDS: Readonly<MochiNeeds> = {
  energy: 80,
  boredom: 30,
  affection: 50,
};

export const IDLE_SLEEP_MS = 300_000; // 5 minutes
export const WELCOME_BACK_MS = 30 * 60 * 1000; // 30 minutes
export const STROKE_THRESHOLD_PX = 110;
export const STROKE_TELEPORT_MAX_PX = 80;
export const GRAVITY_BASE_PX_S2 = 1500;
export const CURIOUS_DWELL_MS = 1400;
export const CURIOUS_COOLDOWN_MS = 25_000;
export const HEAD_TILT_DWELL_MS = 450;
export const HEAD_TILT_COOLDOWN_MS = 12_000;
export const TYPING_CALM_WINDOW_MS = 15_000;
export const POUNCE_COOLDOWN_MS = 15_000;
export const ALERT_COOLDOWN_MS = 10_000;
export const WALK_SPEED_PX_S = 45;
export const TROT_SPEED_PX_S = 96;
export const YIELD_TROT_SPEED_PX_S = 120;
export const BOWL_EAT_DURATION_MS = 3500;
export const BOWL_EAT_MIDPOINT_MS = 1750;
export const AUTO_HUNGER_ENERGY_THRESHOLD = 55;
export const AUTO_HUNGER_INTERVAL_MS = 90 * 60 * 1000;
export const DESKTOP_CHAT_YIELD_MIN_VW = 768;
export const WELCOME_BACK_GREETING =
  'Welcome back, Aris. Kept your desk warm for you, nya~';

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

export function isLateNightHour(hour: number): boolean {
  const normalized = ((Math.floor(hour) % 24) + 24) % 24;
  return normalized >= 23 || normalized < 7;
}

/**
 * Gate 1 #6 / DESIGN.md §5.5:
 * arisium keeps 1.0x active energy drain even during late-night study hours (23:00-07:00),
 * never 2.0x.
 */
export function getEnergyDrainMultiplier(hour: number): number {
  void hour;
  return 1.0;
}

export function getAdaptiveTickMs(
  anim: MochiAnimState,
  hidden = false,
): 33 | 100 | 250 {
  if (hidden || anim === 'CURL_SLEEP') return 250;
  return MOCHI_ANIMS[anim].tickMs;
}

export function describeActivity(anim: MochiAnimState): string {
  switch (anim) {
    case 'IDLE_SIT':
    case 'BLINK':
      return 'sitting';
    case 'WALK':
      return 'walking';
    case 'TROT':
      return 'trotting';
    case 'LOAF':
      return 'loafing';
    case 'CURL_SLEEP':
    case 'LIE_DOWN':
      return 'napping';
    case 'WAKE_UP':
    case 'WAKE_STRETCH':
    case 'YAWN':
      return 'waking up';
    case 'PURR':
      return 'purring';
    case 'KNEAD':
      return 'kneading';
    case 'GROOM':
      return 'grooming';
    case 'ROLL_OVER':
    case 'BELLY_UP':
    case 'ROLL_BACK':
      return 'belly rub';
    case 'HELD':
    case 'FALL':
      return 'held';
    case 'MEOW_CHAT':
    case 'ATTENTIVE_CHAT':
      return 'chatting';
    case 'THINKING':
      return 'thinking';
    case 'CURIOUS_LOOK':
      return 'curious';
    case 'STARTLED_ALERT':
      return 'alert';
    case 'EAT_TREAT':
      return 'eating treat';
    case 'LAND':
    case 'JUMP_JOY':
      return 'happy';
    case 'CROUCH':
    case 'POUNCE':
      return 'pouncing';
    case 'PERCH':
      return 'perched';
  }
}

export interface MochiPetEngineOptions {
  initialX?: number;
  initialNeeds?: Partial<MochiNeeds>;
  config?: Partial<MochiPetConfig>;
  sfx?: MochiSfxHook;
  rng?: () => number;
  now?: () => number;
  lastFedAt?: number | null;
  onBowlEatMidpoint?: (nowMs: number) => void;
  onBowlEatComplete?: (result: {
    energy: number;
    boredom: number;
    lastFedAt: number;
  }) => void;
}

export class MochiPetEngine {
  public x: number;
  public liftY = 0;
  public dir: 1 | -1 = 1;
  public anim: MochiAnimState = 'IDLE_SIT';
  public frameIndex = 0;
  public needs: MochiNeeds;
  public petProgress = 0;
  public chatOpen = false;
  public chatRect: MochiChatRect;
  public streaming = false;
  public droppedTreat: DroppedTreat | null = null;
  public fx: ActiveFx | null = null;
  public bubble: SpeechBubble | null = null;
  public nudge: ProactiveNudge | null = null;
  public calendarNeedsReconnect = false;
  public config: MochiPetConfig;

  public bowlX: number;
  public bowlWidth = 32;
  public bowlFoodLevel = 100;
  public lastFedAt: number | null;

  private sfx: MochiSfxHook;
  private rng: () => number;
  private nowFn: () => number;
  private onBowlEatMidpoint?: (nowMs: number) => void;
  private onBowlEatComplete?: (result: {
    energy: number;
    boredom: number;
    lastFedAt: number;
  }) => void;

  private frameElapsedMs = 0;
  private stateElapsedMs = 0;
  private stateDurationMs = 4500;
  private nextBlinkMs = 4200;
  private nextEarTwitchMs = 6800;
  private earTwitchRemainingMs = 0;
  private sessionStartMs: number;
  private lastUserActivityMs: number;
  private lastKeydownAtMs = 0;
  private lastTickMs: number;
  private lastMicroBubbleAtMs = 0;

  // Motion targets & timers
  private walkTargetX: number | null = null;
  private followTrotRemainingMs = 0;
  private vy = 0;
  private gentleDrop = false;
  private fallTargetX: number | null = null;
  private activeStrokeAtMs = 0;
  private manualNap = false;
  private yieldingToChat = false;
  private walkingToBowl = false;
  private eatingFromBowl = false;
  private bowlEatMidpointFired = false;
  private postMealPurr = false;
  private preNapYawnPlayed = false;
  private pendingSleepAfterYawn = false;
  private activeImportPending = false;
  private importLookCooldownUntilMs = 0;

  // Pounce parabola state
  private pounceStartX = 0;
  private pounceTargetX = 0;
  private pounceDurationMs = 460;
  private pounceElapsedMs = 0;
  private pounceCooldownUntilMs = 0;

  // Curious cursor state
  private curiousDwellMs = 0;
  private curiousCooldownUntilMs = 0;
  private headTiltDwellMs = 0;
  private headTiltCooldownUntilMs = 0;
  private alertCooldownUntilMs = 10_000;
  private lastCursorX: number | null = null;

  // Bus emit throttle
  private lastPublishedAtMs = 0;
  private lastPublishedAnim: MochiAnimState = 'IDLE_SIT';

  constructor(options: MochiPetEngineOptions = {}) {
    this.sfx = options.sfx ?? noopMochiSfx;
    this.rng = options.rng ?? Math.random;
    this.nowFn = options.now ?? Date.now;
    this.onBowlEatMidpoint = options.onBowlEatMidpoint;
    this.onBowlEatComplete = options.onBowlEatComplete;

    const now = this.nowFn();
    this.sessionStartMs = now;
    this.lastUserActivityMs = now;
    this.lastTickMs = now;
    this.alertCooldownUntilMs = 0;
    this.lastFedAt = options.lastFedAt ?? null;

    this.config = {
      viewportWidth: options.config?.viewportWidth ?? 1280,
      scale: options.config?.scale ?? MOCHI_ATLAS.scale,
      spriteCssWidth: options.config?.spriteCssWidth,
      stayHere: options.config?.stayHere ?? false,
      activityLevel: options.config?.activityLevel ?? 'normal',
      reducedMotion: options.config?.reducedMotion ?? false,
      sfxEnabled: options.config?.sfxEnabled ?? false,
      proactiveNudgesEnabled: options.config?.proactiveNudgesEnabled ?? true,
      showAmbientGreetings: options.config?.showAmbientGreetings ?? true,
    };

    this.chatRect = {
      open: false,
      left: 0,
      top: 0,
      width: 0,
      height: 0,
      viewportWidth: this.config.viewportWidth,
    };
    this.bowlX = Math.round(this.config.viewportWidth * 0.78);

    this.needs = {
      energy: clamp(options.initialNeeds?.energy ?? INITIAL_NEEDS.energy, 0, 100),
      boredom: clamp(options.initialNeeds?.boredom ?? INITIAL_NEEDS.boredom, 0, 100),
      affection: clamp(
        options.initialNeeds?.affection ?? INITIAL_NEEDS.affection,
        0,
        100,
      ),
    };

    const [minX, maxX] = this.getRunwayBounds();
    const defaultX = Math.round(this.config.viewportWidth * 0.55);
    this.x = clamp(options.initialX ?? defaultX, minX, maxX);
    this.nextBlinkMs = 3000 + this.rng() * 3000;
    this.nextEarTwitchMs = 5500 + this.rng() * 6500;
  }

  private getSpriteCssWidth(): number {
    if (
      typeof this.config.spriteCssWidth === 'number' &&
      Number.isFinite(this.config.spriteCssWidth) &&
      this.config.spriteCssWidth > 0
    ) {
      return this.config.spriteCssWidth;
    }
    return MOCHI_ATLAS.cellW * this.config.scale;
  }

  public getActiveVisualClip(): MochiAnimState | 'EAR_TWITCH' {
    if (this.anim === 'IDLE_SIT' && this.earTwitchRemainingMs > 0) {
      return 'EAR_TWITCH';
    }
    return this.anim;
  }

  public isEarTwitching(): boolean {
    return this.earTwitchRemainingMs > 0;
  }

  public setActiveImportPending(active: boolean, nowMs = this.nowFn()): void {
    this.activeImportPending = active;
    if (!active) {
      this.importLookCooldownUntilMs = 0;
    } else if (nowMs >= this.importLookCooldownUntilMs) {
      this.importLookCooldownUntilMs = nowMs;
    }
  }

  public markTypingActivity(nowMs = this.nowFn()): void {
    this.lastKeydownAtMs = nowMs;
    this.markUserActivity(nowMs);
  }

  private maybeShowMicroBubble(
    kind: MochiMicroBubbleKind,
    nowMs = this.nowFn(),
  ): boolean {
    if (
      this.chatOpen ||
      !this.config.showAmbientGreetings ||
      !this.config.proactiveNudgesEnabled
    ) {
      return false;
    }
    if (
      this.lastMicroBubbleAtMs > 0 &&
      nowMs - this.lastMicroBubbleAtMs < BUBBLE_MICRO_COOLDOWN_MS
    ) {
      return false;
    }
    if (this.rng() >= 0.42) {
      return false;
    }
    this.lastMicroBubbleAtMs = nowMs;
    this.bubble = {
      text: MOCHI_MICRO_BUBBLES[kind],
      untilMs: nowMs + BUBBLE_MICRO_DURATION_MS,
    };
    return true;
  }

  public getRunwayBounds(): [number, number] {
    const spriteW = this.getSpriteCssWidth();
    const minX = 24;
    const maxX = Math.max(minX, Math.round(this.config.viewportWidth - spriteW - 24));
    return [minX, maxX];
  }

  /**
   * Active patrol bounds shrink cleanly to the left of an open desktop Chat Box
   * (>= 768px) while keeping the full bottom runway on narrow viewports.
   */
  public getActivePatrolBounds(): [number, number] {
    const [minX, runwayMax] = this.getRunwayBounds();
    if (
      this.chatRect.open &&
      this.chatRect.viewportWidth >= DESKTOP_CHAT_YIELD_MIN_VW
    ) {
      const spriteW = this.getSpriteCssWidth();
      const maxX = Math.max(
        minX,
        Math.min(runwayMax, Math.round(this.chatRect.left - spriteW - 16)),
      );
      return [minX, maxX];
    }
    return [minX, runwayMax];
  }

  /**
   * Preferred resting zone avoids overlapping the left nav links (>380px)
   * and right ledge utilities (<vw - 280px) whenever active patrol bounds allow.
   */
  public getPreferredRestBounds(): [number, number] {
    const [minX, maxX] = this.getActivePatrolBounds();
    const prefMin = 380;
    const prefMax = Math.min(maxX, this.config.viewportWidth - 280);
    if (prefMax - prefMin >= 160) {
      return [clamp(prefMin, minX, maxX), clamp(prefMax, minX, maxX)];
    }
    return [minX, maxX];
  }

  public updateConfig(patch: Partial<MochiPetConfig>): void {
    this.config = { ...this.config, ...patch };
    const [minX, maxX] = this.yieldingToChat
      ? this.getRunwayBounds()
      : this.getActivePatrolBounds();
    this.x = clamp(this.x, minX, maxX);

    if (this.config.reducedMotion) {
      this.walkTargetX = null;
      this.walkingToBowl = false;
      this.yieldingToChat = false;
      this.earTwitchRemainingMs = 0;
      this.liftY = 0;
      const [activeMin, activeMax] = this.getActivePatrolBounds();
      this.x = clamp(this.x, activeMin, activeMax);
      if (
        this.anim === 'WALK' ||
        this.anim === 'TROT' ||
        this.anim === 'CROUCH' ||
        this.anim === 'POUNCE'
      ) {
        this.setAnim(
          this.chatOpen
            ? this.streaming
              ? 'THINKING'
              : 'ATTENTIVE_CHAT'
            : 'IDLE_SIT',
        );
      }
    }
  }

  public markUserActivity(nowMs = this.nowFn()): void {
    this.lastUserActivityMs = nowMs;
    if (this.anim !== 'CURL_SLEEP' && this.anim !== 'LIE_DOWN') {
      this.preNapYawnPlayed = false;
      this.pendingSleepAfterYawn = false;
    }
  }

  public setAnim(next: MochiAnimState, durationMs?: number): void {
    this.anim = next;
    this.frameIndex = 0;
    this.frameElapsedMs = 0;
    this.stateElapsedMs = 0;
    this.earTwitchRemainingMs = 0;

    if (next !== 'HELD' && next !== 'FALL' && next !== 'POUNCE') {
      this.liftY = 0;
      this.vy = 0;
      this.fallTargetX = null;
    }

    if (next !== 'EAT_TREAT') {
      this.eatingFromBowl = false;
      this.bowlEatMidpointFired = false;
    }

    if (durationMs !== undefined) {
      this.stateDurationMs = durationMs;
    } else {
      const def = MOCHI_ANIMS[next];
      this.stateDurationMs = def.loop
        ? this.pickLoopDuration(next)
        : def.frames * def.frameMs;
    }

    // State-bound visual FX
    if (next === 'CURL_SLEEP') {
      this.fx = { key: 'zzz', untilMs: Number.POSITIVE_INFINITY, persistent: true };
    } else if (next === 'THINKING') {
      this.fx = { key: 'thinking', untilMs: Number.POSITIVE_INFINITY, persistent: true };
    } else if (next === 'PURR' || next === 'KNEAD' || next === 'BELLY_UP') {
      this.fx = { key: 'heart', untilMs: this.nowFn() + 3000, persistent: false };
    } else if (this.fx?.persistent) {
      this.fx = null;
    }
  }

  private playSfx(event: Parameters<MochiSfxHook['play']>[0]): void {
    if (this.config.sfxEnabled) {
      this.sfx.play(event);
    }
  }

  private pickLoopDuration(anim: MochiAnimState): number {
    const mult =
      this.config.activityLevel === 'lazy'
        ? 1.4
        : this.config.activityLevel === 'hyper'
          ? 0.65
          : 1.0;

    switch (anim) {
      case 'IDLE_SIT':
        return Math.round((4500 + this.rng() * 5000) * mult);
      case 'LOAF':
        return Math.round((7000 + this.rng() * 8000) * mult);
      case 'GROOM':
        return Math.round(3000 + this.rng() * 4000);
      case 'PURR':
        return Math.round(2400 + this.rng() * 1800);
      case 'KNEAD':
        return Math.round(2500 + this.rng() * 2500);
      case 'BELLY_UP':
        return Math.round(2500 + this.rng() * 2000);
      case 'CROUCH':
        return Math.round(600 + this.rng() * 500);
      case 'CURIOUS_LOOK':
        return 1400;
      default:
        return 4000;
    }
  }

  /**
   * Reconciles elapsed absence time when reopening workspace or returning from hidden tab.
   */
  public restoreNeeds(
    elapsedMs: number,
    nowMs = this.nowFn(),
  ): RestoreNeedsResult {
    if (elapsedMs <= 0) {
      return { welcomeBack: false, greeting: null };
    }

    this.lastTickMs = nowMs;

    if (elapsedMs >= WELCOME_BACK_MS) {
      const minutesAway = elapsedMs / 60_000;
      this.needs.energy = clamp(
        Math.max(90, this.needs.energy + (elapsedMs / 1000) * 0.3),
        0,
        100,
      );
      this.needs.affection = clamp(
        this.needs.affection + Math.min(30, minutesAway * 0.5),
        0,
        100,
      );
      this.needs.boredom = clamp(this.needs.boredom - 15, 0, 100);
      this.manualNap = false;
      this.preNapYawnPlayed = false;
      this.pendingSleepAfterYawn = false;
      this.lastUserActivityMs = nowMs;

      if (!this.config.reducedMotion) {
        this.setAnim('WAKE_STRETCH');
      } else {
        this.setAnim('IDLE_SIT');
      }

      if (this.config.showAmbientGreetings) {
        this.bubble = {
          text: WELCOME_BACK_GREETING,
          untilMs: nowMs + 4200,
        };
      }

      return {
        welcomeBack: true,
        greeting: WELCOME_BACK_GREETING,
      };
    }

    // Shorter absence: reconcile sleeping recovery or gentle calm drift
    const dtSec = elapsedMs / 1000;
    if (this.anim === 'CURL_SLEEP') {
      this.needs.energy = clamp(this.needs.energy + 0.3 * dtSec, 0, 100);
    } else {
      this.needs.affection = clamp(this.needs.affection + 0.05 * dtSec, 0, 100);
    }

    return { welcomeBack: false, greeting: null };
  }

  /**
   * Hover + back-and-forth stroke petting.
   * Ignores teleports >80px, accumulates petProgress toward 110 logical px,
   * enters PURR + heart FX, and melts 50/50 into ROLL_OVER -> BELLY_UP or KNEAD.
   */
  public onStroke(
    dx: number,
    dy: number,
    scale = this.config.scale,
    nowMs = this.nowFn(),
  ): boolean {
    const dist = Math.hypot(dx, dy);
    if (dist <= 0.5 || dist > STROKE_TELEPORT_MAX_PX) {
      return false;
    }
    if (
      this.anim === 'HELD' ||
      this.anim === 'FALL' ||
      this.anim === 'EAT_TREAT' ||
      this.anim === 'POUNCE'
    ) {
      return false;
    }

    this.markUserActivity(nowMs);
    this.manualNap = false;
    this.activeStrokeAtMs = nowMs;
    this.walkTargetX = null;
    this.walkingToBowl = false;
    this.yieldingToChat = false;

    const logicalDelta = dist / Math.max(1, scale);
    this.petProgress += logicalDelta;

    if (
      this.anim !== 'PURR' &&
      this.anim !== 'BELLY_UP' &&
      this.anim !== 'ROLL_OVER' &&
      this.anim !== 'KNEAD'
    ) {
      this.setAnim('PURR');
      this.playSfx('purr');
    } else {
      this.fx = { key: 'heart', untilMs: nowMs + 2600, persistent: false };
      this.stateElapsedMs = Math.min(this.stateElapsedMs, this.stateDurationMs * 0.4);
    }

    if (this.petProgress >= STROKE_THRESHOLD_PX) {
      this.petProgress = 0;
      this.needs.affection = Math.max(0, this.needs.affection - 25);
      this.fx = { key: 'heart', untilMs: nowMs + 3400, persistent: false };

      if (this.anim !== 'BELLY_UP' && this.anim !== 'ROLL_OVER') {
        if (this.rng() < 0.5) {
          this.setAnim('ROLL_OVER');
        } else {
          this.setAnim('KNEAD');
        }
        this.playSfx('trill');
      }
      this.maybeShowMicroBubble('pet', nowMs);
      return true;
    }

    return true;
  }

  private isAirborne(): boolean {
    return (
      this.anim === 'HELD' || this.anim === 'FALL' || this.anim === 'POUNCE'
    );
  }

  public triggerBellyRub(nowMs = this.nowFn()): void {
    if (this.isAirborne()) return;
    this.markUserActivity(nowMs);
    this.manualNap = false;
    this.walkTargetX = null;
    this.petProgress = 0;
    this.needs.affection = Math.max(0, this.needs.affection - 25);
    this.setAnim('ROLL_OVER');
    this.fx = { key: 'heart', untilMs: nowMs + 3600, persistent: false };
    this.playSfx('purr');
  }

  public dropTreat(targetX?: number, nowMs = this.nowFn()): void {
    if (this.isAirborne()) return;
    this.markUserActivity(nowMs);
    this.manualNap = false;
    this.walkingToBowl = false;
    this.eatingFromBowl = false;
    this.yieldingToChat = false;
    const [minX, maxX] = this.getActivePatrolBounds();
    const defaultDrop =
      this.x + this.dir * 84 <= maxX && this.x + this.dir * 84 >= minX
        ? this.x + this.dir * 84
        : clamp(this.x - this.dir * 84, minX, maxX);
    const tx = clamp(targetX ?? defaultDrop, minX, maxX);

    this.droppedTreat = { x: tx, createdAt: nowMs };
    this.playSfx('treat');

    if (this.config.reducedMotion || this.config.stayHere || Math.abs(tx - this.x) <= 18) {
      this.dir = tx >= this.x ? 1 : -1;
      this.setAnim('EAT_TREAT', 1440);
      return;
    }

    this.dir = tx >= this.x ? 1 : -1;
    this.walkTargetX = tx;
    this.setAnim('TROT', 12_000);
  }

  public setBowlState(
    info: {
      x: number;
      width: number;
      foodLevel: number;
      lastFedAt?: number | null;
    },
    nowMs = this.nowFn(),
  ): void {
    void nowMs;
    this.bowlX = info.x;
    this.bowlWidth = Math.max(16, info.width);
    this.bowlFoodLevel = clamp(info.foodLevel, 0, 100);
    if (info.lastFedAt !== undefined) {
      this.lastFedAt = info.lastFedAt;
    }
  }

  public walkToBowlAndEat(
    bowlX: number,
    bowlWidth: number,
    source: 'bowl' | 'button' | 'auto' = 'bowl',
    nowMs = this.nowFn(),
  ): void {
    if (this.isAirborne()) return;

    if (source !== 'auto') {
      this.markUserActivity(nowMs);
    }
    this.manualNap = false;
    this.droppedTreat = null;
    this.yieldingToChat = false;
    this.bowlX = bowlX;
    this.bowlWidth = Math.max(16, bowlWidth);

    const spriteW = this.getSpriteCssWidth();
    const mochiCenterX = this.x + spriteW / 2;
    const bowlCenterX = bowlX + this.bowlWidth / 2;
    const [minX, maxX] = this.getActivePatrolBounds();
    const rawApproachX =
      mochiCenterX <= bowlCenterX
        ? bowlX - spriteW + 10
        : bowlX + this.bowlWidth - 10;
    const approachX = clamp(Math.round(rawApproachX), minX, maxX);

    if (source !== 'auto') {
      this.playSfx('treat');
    }

    if (
      this.config.stayHere ||
      this.config.reducedMotion ||
      Math.abs(approachX - this.x) <= 14
    ) {
      this.walkTargetX = null;
      this.walkingToBowl = false;
      this.startBowlEating(nowMs);
      return;
    }

    this.walkingToBowl = true;
    this.walkTargetX = approachX;
    this.dir = approachX >= this.x ? 1 : -1;
    this.setAnim(source === 'auto' ? 'WALK' : 'TROT', 14_000);
  }

  private startBowlEating(nowMs: number): void {
    void nowMs;
    const spriteW = this.getSpriteCssWidth();
    const mochiCenterX = this.x + spriteW / 2;
    const bowlCenterX = this.bowlX + this.bowlWidth / 2;
    this.dir = bowlCenterX >= mochiCenterX ? 1 : -1;
    this.eatingFromBowl = true;
    this.bowlEatMidpointFired = false;
    this.setAnim('EAT_TREAT', BOWL_EAT_DURATION_MS);
  }

  public nap(nowMs = this.nowFn()): void {
    if (this.isAirborne()) return;
    this.markUserActivity(nowMs);
    this.manualNap = true;
    this.walkTargetX = null;
    this.walkingToBowl = false;
    this.yieldingToChat = false;
    this.droppedTreat = null;
    if (this.anim !== 'CURL_SLEEP' && this.anim !== 'LIE_DOWN') {
      this.setAnim('LIE_DOWN');
    }
  }

  public wakeUp(nowMs = this.nowFn()): void {
    this.markUserActivity(nowMs);
    this.manualNap = false;
    this.preNapYawnPlayed = false;
    this.pendingSleepAfterYawn = false;
    if (this.anim === 'CURL_SLEEP' || this.anim === 'LIE_DOWN') {
      this.setAnim(this.config.reducedMotion ? 'IDLE_SIT' : 'WAKE_UP');
      this.maybeShowMicroBubble('wake', nowMs);
    }
  }

  public startHold(x: number, liftY: number, nowMs = this.nowFn()): void {
    this.markUserActivity(nowMs);
    this.manualNap = false;
    this.walkTargetX = null;
    this.walkingToBowl = false;
    this.yieldingToChat = false;
    this.droppedTreat = null;
    this.fallTargetX = null;
    const [minX, maxX] = this.getRunwayBounds();
    this.x = clamp(x, minX, maxX);
    this.liftY = Math.max(0, liftY);
    this.vy = 0;
    this.setAnim('HELD', 60_000);
  }

  public moveHold(x: number, liftY: number): void {
    if (this.anim !== 'HELD') return;
    const [minX, maxX] = this.getRunwayBounds();
    const clampedX = clamp(x, minX, maxX);
    if (Math.abs(clampedX - this.x) > 1) {
      this.dir = clampedX >= this.x ? 1 : -1;
    }
    this.x = clampedX;
    this.liftY = Math.max(0, liftY);
  }

  public releaseHold(nowMs = this.nowFn()): void {
    if (this.anim !== 'HELD') return;
    this.markUserActivity(nowMs);
    this.gentleDrop = this.liftY < 60;

    // Guard against dropping Mochi behind an open desktop Chat Box
    let clampedReleaseX: number | null = null;
    if (
      this.chatRect.open &&
      this.chatRect.viewportWidth >= DESKTOP_CHAT_YIELD_MIN_VW
    ) {
      const [, activeMax] = this.getActivePatrolBounds();
      if (this.x > activeMax) {
        clampedReleaseX = activeMax;
      }
    }

    if (this.liftY <= 4) {
      this.liftY = 0;
      this.vy = 0;
      if (clampedReleaseX !== null) {
        this.x = clampedReleaseX;
        this.dir = 1;
      }
      this.fallTargetX = null;
      this.setAnim('LAND');
      return;
    }

    this.fallTargetX = clampedReleaseX;
    this.vy = 0;
    this.setAnim('FALL', 10_000);
  }

  public triggerReaction(
    animation: PetReactionAnimation,
    bubbleText?: string,
    durationMs = 2200,
    nowMs = this.nowFn(),
  ): void {
    if (this.isAirborne()) return;
    const mapped = PET_REACTION_TO_ANIM[animation];
    if (mapped === 'STARTLED_ALERT' && nowMs < this.alertCooldownUntilMs) {
      return;
    }
    if (mapped === 'STARTLED_ALERT') {
      this.alertCooldownUntilMs = nowMs + ALERT_COOLDOWN_MS;
    }

    this.setAnim(mapped, durationMs);

    if (animation === 'purr' || animation === 'knead') {
      this.fx = { key: 'heart', untilMs: nowMs + durationMs, persistent: false };
      this.playSfx('purr');
    } else if (animation === 'jump_joy') {
      this.fx = { key: 'sparkle', untilMs: nowMs + durationMs, persistent: false };
      this.playSfx('hop');
    } else if (animation === 'alert') {
      this.fx = { key: 'alert', untilMs: nowMs + durationMs, persistent: false };
      this.playSfx('alert');
    } else if (animation === 'meow') {
      this.playSfx('meow');
    }

    if (bubbleText && bubbleText.trim().length > 0) {
      this.bubble = {
        text: bubbleText.trim().slice(0, 64),
        untilMs: nowMs + Math.max(1800, durationMs),
      };
    }
  }

  public setChatRect(rect: MochiChatRect, nowMs = this.nowFn()): void {
    this.chatRect = { ...rect };
    this.chatOpen = rect.open;
    if (Number.isFinite(rect.viewportWidth) && rect.viewportWidth > 0) {
      this.config.viewportWidth = rect.viewportWidth;
    }
    this.markUserActivity(nowMs);

    if (rect.open) {
      this.manualNap = false;
      this.walkingToBowl = false;
      this.droppedTreat = null;

      if (this.isAirborne()) {
        return;
      }

      const spriteW = this.getSpriteCssWidth();
      if (rect.viewportWidth >= DESKTOP_CHAT_YIELD_MIN_VW) {
        const [minX, runwayMax] = this.getRunwayBounds();
        const maxX = Math.max(
          minX,
          Math.min(runwayMax, Math.round(rect.left - spriteW - 16)),
        );

        if (this.x > maxX) {
          if (this.config.reducedMotion) {
            this.x = maxX;
            this.dir = 1;
            this.walkTargetX = null;
            this.yieldingToChat = false;
            this.setAnim(this.streaming ? 'THINKING' : 'ATTENTIVE_CHAT');
          } else {
            const yieldTarget = Math.max(
              minX,
              Math.min(maxX, Math.round(rect.left - spriteW - 20)),
            );
            this.walkTargetX = yieldTarget;
            this.dir = -1;
            this.yieldingToChat = true;
            this.setAnim('TROT', 10_000);
          }
          return;
        }

        this.walkTargetX = null;
        this.yieldingToChat = false;
        this.dir = 1;
        if (this.streaming) {
          this.setAnim('THINKING');
        } else if (
          this.anim !== 'ATTENTIVE_CHAT' &&
          this.anim !== 'MEOW_CHAT'
        ) {
          this.setAnim('MEOW_CHAT');
          this.playSfx('meow');
        }
        return;
      }

      // Narrow viewport (< 768px): preserve full runway under elevated chat drawer
      this.walkTargetX = null;
      this.yieldingToChat = false;
      if (this.streaming) {
        this.setAnim('THINKING');
      } else if (
        this.anim !== 'ATTENTIVE_CHAT' &&
        this.anim !== 'MEOW_CHAT'
      ) {
        this.setAnim('MEOW_CHAT');
        this.playSfx('meow');
      }
      return;
    }

    const wasYielding = this.yieldingToChat;
    this.yieldingToChat = false;
    if (wasYielding) {
      this.walkTargetX = null;
    }
    if (
      wasYielding ||
      this.anim === 'ATTENTIVE_CHAT' ||
      this.anim === 'MEOW_CHAT' ||
      (this.anim === 'THINKING' && !this.streaming)
    ) {
      this.setAnim('IDLE_SIT');
    }
  }

  public setChatState(open: boolean, nowMs = this.nowFn()): void {
    this.chatOpen = open;
    this.chatRect = { ...this.chatRect, open };
    this.markUserActivity(nowMs);
    if (open) {
      this.manualNap = false;
      if (this.isAirborne()) {
        return;
      }
      this.walkTargetX = null;
      this.walkingToBowl = false;
      if (this.streaming) {
        this.setAnim('THINKING');
      } else {
        this.setAnim('MEOW_CHAT');
        this.playSfx('meow');
      }
    } else {
      const wasYielding = this.yieldingToChat;
      this.yieldingToChat = false;
      if (wasYielding) {
        this.walkTargetX = null;
      }
      if (
        wasYielding ||
        this.anim === 'ATTENTIVE_CHAT' ||
        this.anim === 'MEOW_CHAT' ||
        (this.anim === 'THINKING' && !this.streaming)
      ) {
        this.setAnim('IDLE_SIT');
      }
    }
  }

  public setStreaming(active: boolean, nowMs = this.nowFn()): void {
    this.streaming = active;
    this.markUserActivity(nowMs);
    if (this.isAirborne()) {
      return;
    }
    if (active) {
      this.manualNap = false;
      this.walkTargetX = null;
      this.setAnim('THINKING', 60_000);
    } else if (this.anim === 'THINKING') {
      this.setAnim(this.chatOpen ? 'ATTENTIVE_CHAT' : 'IDLE_SIT');
    }
  }

  public onRouteChanged(nowMs = this.nowFn()): void {
    this.markUserActivity(nowMs);
    if (
      this.config.stayHere ||
      this.config.reducedMotion ||
      this.chatOpen ||
      this.anim === 'CURL_SLEEP' ||
      this.isAirborne()
    ) {
      return;
    }
    const [minX, maxX] = this.getPreferredRestBounds();
    const shift = this.dir * 38;
    const target = clamp(this.x + shift, minX, maxX);
    this.dir = target >= this.x ? 1 : -1;
    this.walkTargetX = target;
    this.followTrotRemainingMs = 400;
    this.setAnim('TROT', 400);
  }

  /**
   * Handles fine-pointer cursor proximity & fast sweep pounce triggers.
   */
  public onCursorMove(
    cursorX: number,
    cursorNearLedge: boolean,
    speedPxPerSec: number,
    dtMs: number,
    nowMs = this.nowFn(),
  ): void {
    this.lastCursorX = cursorX;
    if (
      this.config.stayHere ||
      this.config.reducedMotion ||
      this.chatOpen ||
      this.anim === 'CURL_SLEEP' ||
      this.anim === 'LIE_DOWN' ||
      this.anim === 'HELD' ||
      this.anim === 'FALL' ||
      this.anim === 'EAT_TREAT' ||
      this.anim === 'BELLY_UP' ||
      this.anim === 'ROLL_OVER' ||
      this.anim === 'ROLL_BACK' ||
      this.anim === 'CROUCH' ||
      this.anim === 'POUNCE' ||
      this.droppedTreat !== null
    ) {
      this.curiousDwellMs = 0;
      return;
    }

    const spriteW = this.getSpriteCssWidth();
    const catCenterX = this.x + spriteW / 2;
    const dx = cursorX - catCenterX;
    const distWidths = Math.abs(dx) / spriteW;

    if (!cursorNearLedge || distWidths < 1.4 || distWidths > 5.5) {
      this.curiousDwellMs = 0;
      this.headTiltDwellMs = 0;
      return;
    }

    // Fast cursor sweep -> CROUCH -> POUNCE (15s cooldown)
    if (
      speedPxPerSec > 400 * this.config.scale &&
      nowMs >= this.pounceCooldownUntilMs
    ) {
      this.pounceCooldownUntilMs = nowMs + POUNCE_COOLDOWN_MS;
      this.curiousDwellMs = 0;
      this.headTiltDwellMs = 0;
      this.dir = dx >= 0 ? 1 : -1;
      const [minX, maxX] = this.getActivePatrolBounds();
      const maxLeap = 5 * spriteW;
      const desired = catCenterX + Math.sign(dx) * Math.min(Math.abs(dx), maxLeap) - spriteW / 2;
      this.pounceTargetX = clamp(desired, minX, maxX);
      this.setAnim('CROUCH');
      return;
    }

    // Brief cursor linger within 1.4-4.0 sprite widths (450ms) -> HEAD_TILT (12s cooldown)
    if (distWidths <= 4.0) {
      if (nowMs >= this.headTiltCooldownUntilMs) {
        this.headTiltDwellMs += Math.max(0, dtMs);
        if (this.headTiltDwellMs >= HEAD_TILT_DWELL_MS) {
          this.headTiltDwellMs = 0;
          this.headTiltCooldownUntilMs = nowMs + HEAD_TILT_COOLDOWN_MS;
          this.dir = dx >= 0 ? 1 : -1;
          if (this.anim === 'IDLE_SIT' || this.anim === 'LOAF') {
            this.setAnim('CURIOUS_LOOK', 1600);
          }
        }
      }
    } else {
      this.headTiltDwellMs = 0;
    }

    // Resting/gentle cursor nearby for 1.4s -> curious approach (25s cooldown)
    if (nowMs >= this.curiousCooldownUntilMs) {
      this.curiousDwellMs += Math.max(0, dtMs);
      if (this.curiousDwellMs >= CURIOUS_DWELL_MS) {
        this.curiousDwellMs = 0;
        this.headTiltDwellMs = 0;
        this.curiousCooldownUntilMs = nowMs + CURIOUS_COOLDOWN_MS;
        this.dir = dx >= 0 ? 1 : -1;
        const [minX, maxX] = this.getActivePatrolBounds();
        const stopDist = spriteW * 0.8;
        const target = clamp(
          cursorX - Math.sign(dx) * stopDist - spriteW / 2,
          minX,
          maxX,
        );
        this.walkTargetX = target;
        this.setAnim('TROT', 5000);
      }
    }
  }

  public setProactiveNudge(nudge: ProactiveNudge | null): void {
    this.nudge = nudge;
  }

  public clearBubble(): void {
    this.bubble = null;
  }

  /**
   * Advances simulation by dtMs. Pure deterministic step (inject nowMs & localHour for unit tests).
   */
  public tick(
    dtMs: number,
    nowMs = this.nowFn(),
    localHour = new Date(nowMs).getHours(),
  ): void {
    if (dtMs <= 0) return;
    const clampedDt = Math.min(dtMs, 500);
    const dtSec = clampedDt / 1000;
    this.lastTickMs = nowMs;

    // Expire transient FX, speech bubbles, and proactive nudges
    if (this.fx && !this.fx.persistent && nowMs >= this.fx.untilMs) {
      this.fx = null;
    }
    if (this.bubble && nowMs >= this.bubble.untilMs) {
      this.bubble = null;
    }
    if (this.nudge && nowMs >= this.nudge.expiresAt) {
      this.nudge = null;
    }

    // 1. Update three needs (strictly 1.0x drain late at night!)
    this.updateNeeds(dtSec, localHour);

    // 2. Advance sprite frame timer (with stroke petting speedup & EAR_TWITCH micro-clip)
    if (
      (this.anim === 'IDLE_SIT' || this.anim === 'LOAF') &&
      this.earTwitchRemainingMs > 0
    ) {
      const earClip = PERSIAN_CLIPS.EAR_TWITCH;
      this.earTwitchRemainingMs = Math.max(
        0,
        this.earTwitchRemainingMs - clampedDt,
      );
      if (this.anim === 'LOAF') {
        // Hold LOAF_AWAKE's right-ear-flick frame (index 2) without leaving loaf silhouette
        this.frameIndex = 2;
      } else {
        this.frameElapsedMs += clampedDt;
        while (this.frameElapsedMs >= earClip.frameDurationMs) {
          this.frameElapsedMs -= earClip.frameDurationMs;
          if (this.frameIndex + 1 < earClip.frames.length) {
            this.frameIndex++;
          }
        }
      }
      if (this.earTwitchRemainingMs <= 0) {
        this.frameIndex = 0;
        this.frameElapsedMs = 0;
        this.nextEarTwitchMs = 5500 + this.rng() * 6500;
      }
    } else {
      if (
        (this.anim === 'IDLE_SIT' || this.anim === 'LOAF') &&
        !this.config.reducedMotion
      ) {
        this.nextEarTwitchMs -= clampedDt;
      }
      const def = MOCHI_ANIMS[this.anim];
      const strokeActive = nowMs - this.activeStrokeAtMs < 350;
      let speedMult = 1.0;
      if (strokeActive && this.anim === 'PURR') speedMult = 1.45;
      if (strokeActive && this.anim === 'BELLY_UP') speedMult = 1.65;

      this.frameElapsedMs += clampedDt * speedMult;
      const stepMs = def.frameMs;
      while (this.frameElapsedMs >= stepMs) {
        this.frameElapsedMs -= stepMs;
        if (this.frameIndex + 1 < def.frames) {
          this.frameIndex++;
        } else if (def.loop) {
          this.frameIndex = 0;
        } else {
          this.onOneShotComplete(nowMs);
          break;
        }
      }
    }

    this.stateElapsedMs += clampedDt;

    // 2b. Timed EAT_TREAT completion (bowl 3500ms loop or dropped treat 1440ms loop)
    if (this.anim === 'EAT_TREAT') {
      if (this.eatingFromBowl) {
        if (
          !this.bowlEatMidpointFired &&
          this.stateElapsedMs >= BOWL_EAT_MIDPOINT_MS
        ) {
          this.bowlEatMidpointFired = true;
          this.bowlFoodLevel = Math.max(0, this.bowlFoodLevel - 25);
          this.onBowlEatMidpoint?.(nowMs);
        }
        if (this.stateElapsedMs >= this.stateDurationMs) {
          this.eatingFromBowl = false;
          this.bowlEatMidpointFired = false;
          this.needs.energy = clamp(this.needs.energy + 35, 0, 100);
          this.needs.boredom = clamp(this.needs.boredom - 15, 0, 100);
          this.lastFedAt = nowMs;
          this.onBowlEatComplete?.({
            energy: this.needs.energy,
            boredom: this.needs.boredom,
            lastFedAt: nowMs,
          });
          this.postMealPurr = true;
          this.setAnim('PURR', 2200);
          this.fx = {
            key: 'heart',
            untilMs: nowMs + 2600,
            persistent: false,
          };
          this.playSfx('purr');
          this.maybeShowMicroBubble('bowl_finish', nowMs);
        }
      } else if (this.stateElapsedMs >= this.stateDurationMs) {
        this.droppedTreat = null;
        this.needs.affection = Math.max(0, this.needs.affection - 40);
        this.fx = { key: 'heart', untilMs: nowMs + 2600, persistent: false };
        this.setAnim('JUMP_JOY');
        this.playSfx('hop');
      }
    }

    // 3. Advance physics & horizontal locomotion
    this.updatePhysics(dtSec, clampedDt, nowMs);

    // 4. Autonomy & idle sleep decisions
    this.updateAutonomy(nowMs, localHour);
  }

  private updateNeeds(dtSec: number, localHour: number): void {
    const drainMult = getEnergyDrainMultiplier(localHour); // Always 1.0

    switch (this.anim) {
      case 'WALK':
        this.needs.energy -= 0.15 * drainMult * dtSec;
        this.needs.boredom -= 1.5 * dtSec;
        this.needs.affection += 0.05 * dtSec;
        break;
      case 'TROT':
        this.needs.energy -= 0.35 * drainMult * dtSec;
        this.needs.boredom -= 2.5 * dtSec;
        this.needs.affection += 0.05 * dtSec;
        break;
      case 'POUNCE':
      case 'JUMP_JOY':
        this.needs.energy -= 0.30 * drainMult * dtSec;
        this.needs.boredom -= 2.0 * dtSec;
        this.needs.affection += 0.05 * dtSec;
        break;
      case 'CURL_SLEEP':
        this.needs.energy += 0.30 * dtSec;
        this.needs.affection += 0.02 * dtSec;
        break;
      case 'LOAF':
        this.needs.boredom += 0.5 * dtSec;
        this.needs.affection += 0.05 * dtSec;
        break;
      case 'PURR':
      case 'KNEAD':
      case 'BELLY_UP':
        this.needs.affection -= 5.0 * dtSec;
        break;
      case 'IDLE_SIT':
      case 'BLINK':
      case 'ATTENTIVE_CHAT':
      case 'CURIOUS_LOOK':
        this.needs.boredom += 0.8 * dtSec;
        this.needs.affection += 0.05 * dtSec;
        break;
      default:
        this.needs.affection += 0.05 * dtSec;
        break;
    }

    this.needs.energy = clamp(this.needs.energy, 0, 100);
    this.needs.boredom = clamp(this.needs.boredom, 0, 100);
    this.needs.affection = clamp(this.needs.affection, 0, 100);
  }

  private updatePhysics(dtSec: number, dtMs: number, nowMs: number): void {
    const [runwayMin, runwayMax] = this.getRunwayBounds();
    const [patrolMin, patrolMax] = this.getActivePatrolBounds();

    // Safety release if HELD ever exceeds its 60s timeout (e.g. lost pointerup/blur)
    if (this.anim === 'HELD') {
      if (this.stateElapsedMs >= this.stateDurationMs) {
        this.releaseHold(nowMs);
      }
      return;
    }

    // Gravity fall after scruff pickup release
    if (this.anim === 'FALL') {
      this.vy += GRAVITY_BASE_PX_S2 * this.config.scale * dtSec;
      this.liftY -= this.vy * dtSec;
      if (this.fallTargetX !== null) {
        const blend = clamp(dtSec * 8, 0, 1);
        this.x = this.x + (this.fallTargetX - this.x) * blend;
      }
      if (this.liftY <= 0) {
        this.liftY = 0;
        this.vy = 0;
        if (this.fallTargetX !== null) {
          this.x = this.fallTargetX;
          this.dir = 1;
          this.fallTargetX = null;
        }
        this.setAnim('LAND');
      }
      return;
    }

    // Parabolic pounce arc: lift = 4 * 10 * scale * t * (1 - t)
    if (this.anim === 'POUNCE') {
      this.pounceElapsedMs += dtMs;
      const t = clamp(this.pounceElapsedMs / this.pounceDurationMs, 0, 1);
      this.x = clamp(
        this.pounceStartX + (this.pounceTargetX - this.pounceStartX) * t,
        patrolMin,
        patrolMax,
      );
      this.liftY = 4 * 10 * this.config.scale * t * (1 - t);
      if (t >= 1) {
        this.liftY = 0;
        this.setAnim('LAND');
      }
      return;
    }

    // Horizontal walking / trotting
    if (
      (this.anim === 'WALK' || this.anim === 'TROT') &&
      !this.config.reducedMotion
    ) {
      if (this.followTrotRemainingMs > 0) {
        this.followTrotRemainingMs = Math.max(0, this.followTrotRemainingMs - dtMs);
      }

      const speed = this.yieldingToChat
        ? YIELD_TROT_SPEED_PX_S
        : this.anim === 'TROT'
          ? TROT_SPEED_PX_S
          : WALK_SPEED_PX_S;
      const activityMult = this.yieldingToChat
        ? 1.0
        : this.config.activityLevel === 'hyper'
          ? 1.18
          : this.config.activityLevel === 'lazy'
            ? 0.85
            : 1.0;

      const [minX, maxX] = this.yieldingToChat
        ? [runwayMin, runwayMax]
        : [patrolMin, patrolMax];

      if (this.walkTargetX !== null) {
        const dx = this.walkTargetX - this.x;
        const step = speed * activityMult * dtSec;
        if (Math.abs(dx) <= Math.max(step, 4)) {
          this.x = clamp(this.walkTargetX, minX, maxX);
          this.walkTargetX = null;

          if (this.yieldingToChat) {
            this.yieldingToChat = false;
            this.dir = 1;
            this.setAnim(this.streaming ? 'THINKING' : 'ATTENTIVE_CHAT');
            return;
          }

          if (this.walkingToBowl) {
            this.walkingToBowl = false;
            this.startBowlEating(nowMs);
            return;
          }

          if (this.droppedTreat && Math.abs(this.droppedTreat.x - this.x) <= 20) {
            this.setAnim('EAT_TREAT', 1440);
            return;
          }
          if (this.followTrotRemainingMs <= 0) {
            this.setAnim('CURIOUS_LOOK', 1200);
          }
          return;
        }
        this.dir = dx >= 0 ? 1 : -1;
        this.x = clamp(this.x + this.dir * step, minX, maxX);
      } else {
        const nextX = this.x + this.dir * speed * activityMult * dtSec;
        if (nextX <= minX) {
          this.x = minX;
          this.dir = 1;
        } else if (nextX >= maxX) {
          this.x = maxX;
          this.dir = -1;
        } else {
          this.x = nextX;
        }
      }
    }
  }

  private onOneShotComplete(nowMs: number): void {
    switch (this.anim) {
      case 'BLINK':
        this.setAnim('IDLE_SIT');
        this.nextBlinkMs = 3000 + this.rng() * 3000;
        break;
      case 'LIE_DOWN':
        this.setAnim('CURL_SLEEP');
        break;
      case 'WAKE_UP':
        this.setAnim(this.config.reducedMotion ? 'IDLE_SIT' : 'WAKE_STRETCH');
        break;
      case 'WAKE_STRETCH':
        if (this.rng() < 0.5) {
          this.setAnim('YAWN');
        } else {
          this.setAnim('IDLE_SIT');
        }
        break;
      case 'YAWN':
        if (this.pendingSleepAfterYawn) {
          this.pendingSleepAfterYawn = false;
          this.setAnim('LIE_DOWN');
        } else {
          this.setAnim('IDLE_SIT');
        }
        break;
      case 'ROLL_OVER':
        this.setAnim('BELLY_UP');
        break;
      case 'ROLL_BACK':
        this.setAnim('IDLE_SIT');
        break;
      case 'MEOW_CHAT':
        this.setAnim(
          this.streaming
            ? 'THINKING'
            : this.chatOpen
              ? 'ATTENTIVE_CHAT'
              : 'IDLE_SIT',
        );
        break;
      case 'EAT_TREAT':
        this.droppedTreat = null;
        this.needs.affection = Math.max(0, this.needs.affection - 40);
        this.fx = { key: 'heart', untilMs: nowMs + 2600, persistent: false };
        this.setAnim('JUMP_JOY');
        this.playSfx('hop');
        break;
      case 'LAND':
        if (this.chatOpen) {
          this.gentleDrop = false;
          this.dir = 1;
          this.setAnim(this.streaming ? 'THINKING' : 'ATTENTIVE_CHAT');
        } else if (this.gentleDrop) {
          this.gentleDrop = false;
          this.setAnim('PURR');
          this.playSfx('purr');
        } else {
          this.setAnim('IDLE_SIT');
        }
        break;
      case 'JUMP_JOY':
      case 'STARTLED_ALERT':
        this.setAnim(
          this.streaming
            ? 'THINKING'
            : this.chatOpen
              ? 'ATTENTIVE_CHAT'
              : 'IDLE_SIT',
        );
        break;
      case 'POUNCE':
        this.liftY = 0;
        this.setAnim('LAND');
        break;
      default:
        this.setAnim('IDLE_SIT');
        break;
    }
  }

  private updateAutonomy(nowMs: number, localHour: number): void {
    // Never interrupt held, falling, streaming, eating, chat-yielding, or one-shot transitions
    const def = MOCHI_ANIMS[this.anim];
    if (
      !def.loop ||
      this.anim === 'HELD' ||
      this.anim === 'FALL' ||
      this.anim === 'THINKING' ||
      this.anim === 'EAT_TREAT' ||
      this.droppedTreat !== null ||
      this.yieldingToChat ||
      this.walkingToBowl ||
      this.eatingFromBowl
    ) {
      return;
    }

    // CROUCH transitions cleanly into POUNCE
    if (this.anim === 'CROUCH') {
      if (this.stateElapsedMs >= this.stateDurationMs) {
        this.pounceStartX = this.x;
        this.pounceElapsedMs = 0;
        this.setAnim('POUNCE', this.pounceDurationMs);
        this.playSfx('hop');
      }
      return;
    }

    // Chat drawer open holds ATTENTIVE_CHAT calmly
    if (this.chatOpen) {
      if (this.anim !== 'ATTENTIVE_CHAT') {
        this.setAnim('ATTENTIVE_CHAT');
      }
      return;
    }

    // Pre-nap yawn: energy < 22 or approaching 5m idle (IDLE_SLEEP_MS - 10s) -> YAWN -> LIE_DOWN -> CURL_SLEEP
    const idleMs = nowMs - this.lastUserActivityMs;
    if (
      this.anim !== 'CURL_SLEEP' &&
      !this.preNapYawnPlayed &&
      !this.config.reducedMotion &&
      (this.needs.energy < 22 || idleMs >= IDLE_SLEEP_MS - 10_000)
    ) {
      this.walkTargetX = null;
      this.preNapYawnPlayed = true;
      this.pendingSleepAfterYawn = true;
      this.setAnim('YAWN');
      return;
    }

    // Natural idle sleep: energy < 15 OR user idle >= 5 minutes (300_000 ms)
    if (
      this.anim !== 'CURL_SLEEP' &&
      (this.needs.energy < 15 || idleMs >= IDLE_SLEEP_MS)
    ) {
      this.walkTargetX = null;
      this.setAnim('LIE_DOWN');
      return;
    }

    // Wake naturally once rested if not manually napping & user is active
    if (this.anim === 'CURL_SLEEP') {
      if (!this.manualNap && this.needs.energy >= 95 && idleMs < IDLE_SLEEP_MS) {
        this.preNapYawnPlayed = false;
        this.pendingSleepAfterYawn = false;
        this.setAnim('WAKE_UP');
        this.maybeShowMicroBubble('wake', nowMs);
      }
      return;
    }

    // Active-import curiosity: periodically look up/right with HEAD_TILT while a background import runs
    if (
      this.activeImportPending &&
      (this.anim === 'IDLE_SIT' || this.anim === 'LOAF') &&
      nowMs >= this.importLookCooldownUntilMs
    ) {
      this.importLookCooldownUntilMs = nowMs + 6_500;
      this.dir = 1;
      this.setAnim('CURIOUS_LOOK', 1_800);
      return;
    }

    // Autonomous walk-to-bowl hunger check while awake & idle
    if (
      (this.anim === 'IDLE_SIT' || this.anim === 'LOAF') &&
      !this.config.stayHere &&
      this.bowlFoodLevel > 0
    ) {
      const hungryByEnergy = this.needs.energy <= AUTO_HUNGER_ENERGY_THRESHOLD;
      const hungryByClock =
        this.lastFedAt !== null
          ? nowMs - this.lastFedAt >= AUTO_HUNGER_INTERVAL_MS
          : nowMs - this.sessionStartMs >= AUTO_HUNGER_INTERVAL_MS;
      if (hungryByEnergy || hungryByClock) {
        this.walkToBowlAndEat(this.bowlX, this.bowlWidth, 'auto', nowMs);
        return;
      }
    }

    // Occasional ambient EAR_TWITCH micro-clip during IDLE_SIT and LOAF every 5.5-12s
    if (
      (this.anim === 'IDLE_SIT' || this.anim === 'LOAF') &&
      !this.config.reducedMotion &&
      this.earTwitchRemainingMs <= 0 &&
      this.nextEarTwitchMs <= 0
    ) {
      const earClip = PERSIAN_CLIPS.EAR_TWITCH;
      this.earTwitchRemainingMs = earClip.frames.length * earClip.frameDurationMs;
      this.nextEarTwitchMs = 5500 + this.rng() * 6500;
      this.frameIndex = this.anim === 'LOAF' ? 2 : 0;
      this.frameElapsedMs = 0;
      return;
    }

    // Slow blink during IDLE_SIT every 3-6s
    if (
      this.anim === 'IDLE_SIT' &&
      this.earTwitchRemainingMs <= 0 &&
      this.stateElapsedMs >= this.nextBlinkMs
    ) {
      this.setAnim('BLINK');
      return;
    }

    // Loop timer expiry -> choose next organic state
    if (this.stateElapsedMs < this.stateDurationMs) {
      return;
    }

    if (this.anim === 'BELLY_UP') {
      this.setAnim('ROLL_BACK');
      return;
    }

    if (this.anim === 'PURR') {
      if (this.postMealPurr) {
        this.postMealPurr = false;
        if (this.rng() < 0.5) {
          this.setAnim('GROOM', Math.round(3000 + this.rng() * 1000));
          return;
        }
      }
      if (this.rng() < 0.3) {
        this.setAnim('KNEAD');
      } else {
        this.setAnim('IDLE_SIT');
      }
      return;
    }

    if (this.anim === 'KNEAD' || this.anim === 'GROOM' || this.anim === 'CURIOUS_LOOK') {
      this.setAnim('IDLE_SIT');
      return;
    }

    if (this.anim === 'WALK' || this.anim === 'TROT') {
      this.walkTargetX = null;
      this.setAnim(isLateNightHour(localHour) ? 'LOAF' : 'IDLE_SIT');
      return;
    }

    // Post-loaf stretch: leaving a LOAF longer than 10s has 35% chance to play WAKE_STRETCH
    if (
      this.anim === 'LOAF' &&
      this.stateElapsedMs > 10_000 &&
      !this.config.reducedMotion &&
      this.rng() < 0.35
    ) {
      this.setAnim('WAKE_STRETCH');
      return;
    }

    // From IDLE_SIT or LOAF, pick next cozy or roaming state
    this.chooseNextAutonomousState(localHour, nowMs);
  }

  private chooseNextAutonomousState(localHour: number, nowMs: number): void {
    const lateNight = isLateNightHour(localHour);
    const canRoam = !this.config.stayHere && !this.config.reducedMotion;
    const isTypingCalm =
      this.lastKeydownAtMs > 0 && nowMs - this.lastKeydownAtMs < TYPING_CALM_WINDOW_MS;
    const roll = this.rng();

    // Typing-calm posture bias: stay cozy (LOAF / IDLE_SIT / GROOM) while Aris is actively typing
    if (isTypingCalm) {
      if (roll < 0.48) {
        this.setAnim('LOAF');
      } else if (roll < 0.80) {
        this.setAnim('IDLE_SIT');
      } else {
        this.setAnim('GROOM');
      }
      return;
    }

    // Hyper-mode playful pounce: CROUCH (POUNCE_WIGGLE ~700ms) -> POUNCE inside rest bounds
    if (
      canRoam &&
      this.config.activityLevel === 'hyper' &&
      this.needs.boredom > 60 &&
      this.needs.energy > 45 &&
      nowMs >= this.pounceCooldownUntilMs
    ) {
      this.pounceCooldownUntilMs = nowMs + POUNCE_COOLDOWN_MS;
      const [restMin, restMax] = this.getPreferredRestBounds();
      const target = Math.round(restMin + this.rng() * (restMax - restMin));
      this.dir = target >= this.x ? 1 : -1;
      this.pounceTargetX = target;
      this.setAnim('CROUCH', 700);
      return;
    }

    // High boredom encourages a stroll if allowed
    if (canRoam && this.needs.boredom > 72 && this.needs.energy > 30) {
      this.startAutonomousWalk(this.needs.boredom > 88 && !lateNight);
      return;
    }

    if (lateNight) {
      // Late-night cozy weights (23:00-07:00):
      // LOAF 38%, IDLE_SIT 22%, GROOM 14%, YAWN 10%, WAKE_STRETCH 6%, slow WALK 10%
      if (roll < 0.38) {
        this.setAnim('LOAF');
      } else if (roll < 0.60) {
        this.setAnim('IDLE_SIT');
      } else if (roll < 0.74) {
        this.setAnim('GROOM');
      } else if (roll < 0.84) {
        this.setAnim('YAWN');
      } else if (roll < 0.90) {
        this.setAnim(this.config.reducedMotion ? 'LOAF' : 'WAKE_STRETCH');
      } else if (canRoam) {
        this.startAutonomousWalk(false);
      } else {
        this.setAnim('LOAF');
      }
      return;
    }

    // Daytime / evening expanded weights:
    // WALK 24%, TROT 6%, IDLE_SIT 20%, LOAF 16%, GROOM 14%, CURIOUS_LOOK 8%,
    // WAKE_STRETCH 6%, YAWN 3%, KNEAD 3% (when affection < 35)
    if (roll < 0.24) {
      if (canRoam) {
        this.startAutonomousWalk(false);
      } else {
        this.setAnim('IDLE_SIT');
      }
    } else if (roll < 0.30) {
      if (canRoam) {
        this.startAutonomousWalk(true);
      } else {
        this.setAnim('IDLE_SIT');
      }
    } else if (roll < 0.50) {
      this.setAnim('IDLE_SIT');
    } else if (roll < 0.66) {
      this.setAnim('LOAF');
    } else if (roll < 0.80) {
      this.setAnim('GROOM');
    } else if (roll < 0.88) {
      this.setAnim('CURIOUS_LOOK');
    } else if (roll < 0.94) {
      this.setAnim(this.config.reducedMotion ? 'IDLE_SIT' : 'WAKE_STRETCH');
    } else if (roll < 0.97) {
      this.setAnim('YAWN');
    } else if (this.needs.affection < 35) {
      this.setAnim('KNEAD');
    } else {
      this.setAnim('IDLE_SIT');
    }
  }

  private startAutonomousWalk(trot: boolean): void {
    const [restMin, restMax] = this.getPreferredRestBounds();
    const target = Math.round(restMin + this.rng() * (restMax - restMin));
    this.dir = target >= this.x ? 1 : -1;
    this.walkTargetX = target;
    this.setAnim(trot ? 'TROT' : 'WALK', 4500 + this.rng() * 4500);
  }

  public getCurrentAnchor(): FrameAnchor {
    const def = MOCHI_ANIMS[this.anim];
    const idx = clamp(this.frameIndex, 0, def.anchors.length - 1);
    return def.anchors[idx];
  }

  public getSnapshot(hidden = false): MochiEngineSnapshot {
    const anchor = this.getCurrentAnchor();
    const flippedAnchorX =
      this.dir === -1 ? getFlippedAnchorX(anchor.x) : anchor.x;

    return {
      x: this.x,
      liftY: this.liftY,
      dir: this.dir,
      anim: this.anim,
      frameIndex: this.frameIndex,
      anchor,
      flippedAnchorX,
      needs: { ...this.needs },
      activity: describeActivity(this.anim),
      petProgress: this.petProgress,
      chatOpen: this.chatOpen,
      streaming: this.streaming,
      droppedTreat: this.droppedTreat ? { ...this.droppedTreat } : null,
      fx: this.fx ? { ...this.fx } : null,
      bubble: this.bubble ? { ...this.bubble } : null,
      nudge: this.nudge ? { ...this.nudge } : null,
      calendarNeedsReconnect: this.calendarNeedsReconnect,
      config: { ...this.config },
      tickMs: getAdaptiveTickMs(this.anim, hidden),
    };
  }

  public publishPositionIfNeeded(
    bus = workspaceBus,
    force = false,
    nowMs = this.nowFn(),
  ): void {
    if (
      !force &&
      this.anim === this.lastPublishedAnim &&
      nowMs - this.lastPublishedAtMs < 250
    ) {
      return;
    }
    this.lastPublishedAtMs = nowMs;
    this.lastPublishedAnim = this.anim;
    bus.emit('mochi:position', {
      x: Math.round(this.x),
      dir: this.dir,
      anim: this.anim,
      energy: Math.round(this.needs.energy),
      boredom: Math.round(this.needs.boredom),
      affection: Math.round(this.needs.affection),
      activity: describeActivity(this.anim),
    });
  }

  /**
   * Wires all WorkspaceEventBus subscriptions cleanly. Returns an unsubscribe cleanup fn.
   */
  public attachWorkspaceBus(bus = workspaceBus): () => void {
    const unsubs = [
      bus.on('task:completed', () => {
        this.triggerReaction('jump_joy', undefined, 1600);
      }),
      bus.on('doc:imported', () => {
        const center = this.config.viewportWidth / 2;
        this.dir = center >= this.x ? 1 : -1;
        this.triggerReaction('jump_joy', undefined, 1600);
      }),
      bus.on('library:chapters-synced', () => {
        const center = this.config.viewportWidth / 2;
        this.dir = center >= this.x ? 1 : -1;
        this.triggerReaction('jump_joy', undefined, 1600);
      }),
      bus.on('note:tidied', () => {
        this.triggerReaction('purr', undefined, 2400);
      }),
      bus.on('route:changed', () => {
        this.onRouteChanged();
      }),
      bus.on('ai:streaming', ({ active }) => {
        this.setStreaming(active);
      }),
      bus.on('calendar:reconnect_needed', ({ needsReconnect }) => {
        this.calendarNeedsReconnect = needsReconnect;
      }),
      bus.on('mochi:reaction', ({ animation, bubbleText, durationMs }) => {
        this.triggerReaction(animation, bubbleText, durationMs);
      }),
      bus.on('mochi:chat-state', ({ open }) => {
        this.setChatState(open);
      }),
      bus.on('mochi:chat-rect', (rect) => {
        this.setChatRect(rect);
      }),
      bus.on('mochi:bowl-state', (payload) => {
        this.setBowlState({
          x: payload.x,
          width: this.bowlWidth,
          foodLevel: payload.foodLevel,
        });
      }),
      bus.on('mochi:feed-treat', (payload) => {
        if (
          (payload.source === 'bowl' || payload.source === 'button') &&
          this.bowlFoodLevel > 0
        ) {
          this.walkToBowlAndEat(
            payload.x ?? this.bowlX,
            this.bowlWidth,
            payload.source,
          );
        } else {
          this.dropTreat(payload.x);
        }
      }),
    ];

    this.publishPositionIfNeeded(bus, true);

    return () => {
      for (const unsub of unsubs) unsub();
    };
  }
}
