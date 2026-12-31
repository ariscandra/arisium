'use client';

import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type CSSProperties,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import Image from 'next/image';
import { usePathname, useRouter } from 'next/navigation';
import { useLiveQuery } from 'dexie-react-hooks';
import {
  Anchor,
  ArrowUpRight,
  BellOff,
  Fish,
  Heart,
  MessageSquare,
  Moon,
  RefreshCw,
  RotateCcw,
  Sparkles,
  X,
} from 'lucide-react';
import {
  AppContextMenu,
  type ContextMenuEntry,
} from '@/components/ui/ContextMenu';
import { db } from '@/lib/db/dexie';
import { mutateLocal } from '@/lib/db/mutations';
import { STARTER_SEED_EPOCH } from '@/lib/db/seed';
import { formatShortcut, useIsMac } from '@/lib/hooks/use-hotkey';
import { useBackgroundImports } from '@/lib/import/background-import';
import {
  isNotesStudioRoute,
  isReaderRoute,
} from '@/lib/library/route-predicates';
import {
  MochiBowlEngine,
  type BowlPersistPatch,
} from '@/lib/mochi/bowl-engine';
import {
  BOWL_ART_HEIGHT,
  BOWL_ART_WIDTH,
  BOWL_GROUND_Y,
  BOWL_PALETTE,
  BOWL_STATES,
} from '@/lib/mochi/bowl-pal-data';
import {
  getMochiSnapshot,
  workspaceBus,
  type MochiBubbleTriggerId,
} from '@/lib/mochi/events';
import {
  drawBakedPalFrame,
  getBakedPalFrame,
  renderPalFrameToDataUrl,
} from '@/lib/mochi/pal-baker';
import {
  MochiPetEngine,
  getAdaptiveTickMs,
  type ProactiveNudge,
} from '@/lib/mochi/pet-engine';
import {
  BUBBLE_DEFAULT_DURATION_MS,
  DAILIES_COMPLETE_BUBBLE_TEXT,
  collectAndEvaluateEventBubble,
  collectAndEvaluateProactiveBubble,
  formatLocalDateKey,
  readBubbleLedger,
  recordBubbleDismissed,
  recordBubbleShown,
  writeBubbleLedger,
  type BubbleEventInput,
  type ProactiveBubbleAction,
  type ProactiveBubbleCandidate,
  type ProactiveBubbleKicker,
} from '@/lib/mochi/proactive-bubbles';
import { createProceduralMochiSfx, type MochiSfxHook } from '@/lib/mochi/sfx';
import {
  getAmbientAudioServerSnapshot,
  getAmbientAudioSnapshot,
  subscribeAmbientAudio,
  unlockAudioFromGesture,
} from '@/lib/audio/ambient-engine';
import {
  MOCHI_ATLAS,
  MOCHI_FX,
  MOCHI_FX_PAL,
  MOCHI_FX_PALETTE,
  PERSIAN_ART_SIZE,
  PERSIAN_GROUND_Y,
  PERSIAN_PALETTE,
  computePixelScale,
  getFlippedAnchorX,
  resolvePersianFrame,
  resolvePersianFxFrame,
  type MochiFxKey,
} from '@/lib/mochi/sprite-manifest';
import { createDefaultMochiState, type MochiState } from '@/lib/types';

const LEDGE_GROUND_Y_PX = 45; // Matches --mochi-ground-y (calc(var(--ledge-height) - 3px))
const DRAG_HYSTERESIS_PX = 10;
const STUDY_NUDGE_COOLDOWN_MS = 15 * 60 * 1000; // 15 minutes
const NUDGE_AUTO_FADE_MS = 18_000; // 18 seconds
const NOTE_TYPING_PAUSE_MS = 20_000; // 20 seconds
const BOWL_AUTO_REFILL_CHECK_MS = 30_000; // 30 seconds
const PROACTIVE_INITIAL_SETTLE_MS = 10_000; // 10 seconds
const PROACTIVE_INTERVAL_MS = 45_000; // 45 seconds

interface ViewportPixelMetrics {
  viewportWidth: number;
  dpr: number;
  k: number;
  cssScale: number;
  mochiCssPx: number;
  mochiBackingPx: number;
  fxCssPx: number;
  fxBackingPx: number;
  bowlCssW: number;
  bowlCssH: number;
  bowlBackingW: number;
  bowlBackingH: number;
}

interface ActivePixelBubble {
  id: string;
  triggerId: MochiBubbleTriggerId | null;
  kicker?: ProactiveBubbleKicker;
  text: string;
  action: ProactiveBubbleAction | null;
  durationMs: number;
}

function buildPixelMetrics(viewportWidth: number, dpr: number): ViewportPixelMetrics {
  const targetCssPx =
    viewportWidth < 640
      ? MOCHI_ATLAS.targetCompactCssPx
      : MOCHI_ATLAS.targetDesktopCssPx;
  const scaled = computePixelScale(targetCssPx, dpr, PERSIAN_ART_SIZE);
  const k = scaled.k;
  const safeDpr = scaled.dpr;
  const cssScale = k / safeDpr;
  const fxBackingPx = MOCHI_ATLAS.fxCellSize * k;
  const bowlBackingW = BOWL_ART_WIDTH * k;
  const bowlBackingH = BOWL_ART_HEIGHT * k;

  return {
    viewportWidth,
    dpr: safeDpr,
    k,
    cssScale,
    mochiCssPx: scaled.cssPx,
    mochiBackingPx: scaled.backingPx,
    fxCssPx: fxBackingPx / safeDpr,
    fxBackingPx,
    bowlCssW: bowlBackingW / safeDpr,
    bowlCssH: bowlBackingH / safeDpr,
    bowlBackingW,
    bowlBackingH,
  };
}

const SERVER_PIXEL_METRICS: ViewportPixelMetrics = buildPixelMetrics(1280, 1);
let cachedClientMetrics: ViewportPixelMetrics = SERVER_PIXEL_METRICS;

function getClientPixelMetrics(): ViewportPixelMetrics {
  if (typeof window === 'undefined') return SERVER_PIXEL_METRICS;
  const vw = window.innerWidth || 1280;
  const dpr = window.devicePixelRatio || 1;
  if (
    cachedClientMetrics.viewportWidth === vw &&
    cachedClientMetrics.dpr === dpr
  ) {
    return cachedClientMetrics;
  }
  cachedClientMetrics = buildPixelMetrics(vw, dpr);
  return cachedClientMetrics;
}

function getServerPixelMetrics(): ViewportPixelMetrics {
  return SERVER_PIXEL_METRICS;
}

function subscribeViewportPixelMetrics(cb: () => void): () => void {
  if (typeof window === 'undefined') return () => {};

  let removeDprListener: (() => void) | null = null;
  const attachDprListener = () => {
    removeDprListener?.();
    const currentDpr = window.devicePixelRatio || 1;
    const mql = window.matchMedia(`(resolution: ${currentDpr}dppx)`);
    const onDprChange = () => {
      cb();
      attachDprListener();
    };
    mql.addEventListener('change', onDprChange, { once: true });
    removeDprListener = () => mql.removeEventListener('change', onDprChange);
  };

  window.addEventListener('resize', cb, { passive: true });
  attachDprListener();

  return () => {
    window.removeEventListener('resize', cb);
    removeDprListener?.();
  };
}

const emptySubscribe = () => () => {};

function getDroppedTreatUrl(): string {
  return renderPalFrameToDataUrl(MOCHI_FX_PAL.fish.frames[0], MOCHI_FX_PALETTE, 2);
}

function getServerDroppedTreatUrl(): null {
  return null;
}

function getDefaultMochiState(now: number): MochiState {
  return {
    ...createDefaultMochiState(now),
    energy: 80,
    boredom: 30,
    affection: 50,
  };
}

export function MochiPetHost() {
  const pathname = usePathname();
  const router = useRouter();
  const isMac = useIsMac();

  const mochiState = useLiveQuery(() => db.mochiState.get('singleton'), []);
  const calendarMeta = useLiveQuery(() => db._syncMeta.get('calendarStatus'), []);
  const activeImports = useBackgroundImports();

  const metrics = useSyncExternalStore(
    subscribeViewportPixelMetrics,
    getClientPixelMetrics,
    getServerPixelMetrics,
  );
  const droppedTreatUrl = useSyncExternalStore(
    emptySubscribe,
    getDroppedTreatUrl,
    getServerDroppedTreatUrl,
  );
  const audioPrefs = useSyncExternalStore(
    subscribeAmbientAudio,
    getAmbientAudioSnapshot,
    getAmbientAudioServerSnapshot,
  );

  const stageRef = useRef<HTMLDivElement | null>(null);
  const shadowRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const fxCanvasRef = useRef<HTMLCanvasElement | null>(null);

  const bowlRef = useRef<HTMLDivElement | null>(null);
  const bowlShadowRef = useRef<HTMLDivElement | null>(null);
  const bowlCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const bubbleRef = useRef<HTMLDivElement | null>(null);

  const metricsRef = useRef<ViewportPixelMetrics>(metrics);
  const audioPrefsRef = useRef(audioPrefs);
  const sfxRef = useRef<MochiSfxHook | null>(null);
  const engineRef = useRef<MochiPetEngine | null>(null);
  const bowlEngineRef = useRef<MochiBowlEngine | null>(null);
  const hydratedFromDbRef = useRef(false);
  const prevPathnameRef = useRef<string>(pathname);
  const sessionStartedAtRef = useRef<number>(0);
  const mochiStateRef = useRef<MochiState | undefined>(mochiState);

  // Zero-rerender visual state refs for single-rAF canvas loop
  const gazeOffsetRef = useRef({ x: 0, y: 0, targetX: 0, targetY: 0 });
  const hiddenAtRef = useRef<number | null>(null);
  const lastCursorRef = useRef({ x: 0, y: 0, t: 0 });
  const lastKeydownAtRef = useRef<number>(0);
  const bowlPersistTimerRef = useRef<number | null>(null);
  const runProactiveCheckRef = useRef<(bowlJustRefilled?: boolean) => Promise<void>>(
    async () => {},
  );

  // Mochi pointer drag & stroke state
  const pointerDownRef = useRef<{
    pointerId: number;
    button: number;
    startX: number;
    startY: number;
    dragging: boolean;
  } | null>(null);
  const lastHoverStrokeRef = useRef<{ x: number; y: number } | null>(null);

  // Bowl pointer drag state
  const bowlPointerDownRef = useRef<{
    pointerId: number;
    button: number;
    dragging: boolean;
  } | null>(null);

  // Proactive nudge rate-limit state (100% local deterministic)
  const lastStudyNudgeAtRef = useRef<number>(0);
  const nudgedNoteIdsRef = useRef<Set<string>>(new Set());

  // Reactive UI state (never mutated during locomotion)
  const [isSleeping, setIsSleeping] = useState(false);
  const [chatOpen, setChatOpen] = useState(
    () => getMochiSnapshot().chatOpen,
  );
  const [activeBubble, setActiveBubble] = useState<ActivePixelBubble | null>(null);
  const [bubbleHovered, setBubbleHovered] = useState(false);
  const [bubbleFocused, setBubbleFocused] = useState(false);
  const [activeNudge, setActiveNudge] = useState<ProactiveNudge | null>(null);
  const [droppedTreatX, setDroppedTreatX] = useState<number | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [isBowlDragging, setIsBowlDragging] = useState(false);

  const bubbleRemainingRef = useRef<number>(BUBBLE_DEFAULT_DURATION_MS);
  const bubbleStartedAtRef = useRef<number | null>(null);
  const bubbleWidthRef = useRef<number>(240);
  const lastBubblePosKeyRef = useRef<string>('');

  useEffect(() => {
    metricsRef.current = metrics;
  }, [metrics]);

  useEffect(() => {
    audioPrefsRef.current = audioPrefs;
    engineRef.current?.updateConfig({ sfxEnabled: audioPrefs.mochiSfxEnabled });
  }, [audioPrefs]);

  useEffect(() => {
    mochiStateRef.current = mochiState;
  }, [mochiState]);

  useEffect(() => {
    if (sessionStartedAtRef.current === 0) {
      sessionStartedAtRef.current = Date.now();
    }
  }, []);

  const persistMochiPatch = useCallback((patch: Partial<MochiState>) => {
    void mutateLocal('mochiState', 'singleton', (prev, ts) => ({
      ...(prev ?? getDefaultMochiState(ts)),
      ...patch,
      updatedAt: ts,
    })).catch(() => {
      // Ignore if database has not finished seeding yet
    });
  }, []);

  const persistBowlPatch = useCallback(
    (patch: BowlPersistPatch) => {
      if (
        patch.bowlXRatio === undefined &&
        patch.bowlFoodLevel === undefined &&
        patch.bowlLastRefillAt === undefined
      ) {
        return;
      }
      persistMochiPatch(patch);
    },
    [persistMochiPatch],
  );

  const scheduleBowlXRatioPersist = useCallback(
    (xRatio: number) => {
      if (bowlPersistTimerRef.current !== null) {
        window.clearTimeout(bowlPersistTimerRef.current);
      }
      bowlPersistTimerRef.current = window.setTimeout(() => {
        bowlPersistTimerRef.current = null;
        persistBowlPatch({ bowlXRatio: xRatio });
      }, 250);
    },
    [persistBowlPatch],
  );

  const emitBowlState = useCallback(
    (
      bowl: MochiBowlEngine,
      reason:
        | 'init'
        | 'drag'
        | 'eat'
        | 'manual_refill'
        | 'auto_refill'
        | 'reset',
      nowMs = Date.now(),
    ) => {
      const snap = bowl.getSnapshot(nowMs);
      workspaceBus.emit('mochi:bowl-state', {
        x: Math.round(snap.x),
        xRatio: snap.xRatio,
        foodLevel: snap.foodLevel,
        state: snap.visualState,
        lastRefillAt: snap.lastRefillAt,
        reason,
      });
      engineRef.current?.setBowlState(
        {
          x: snap.x,
          width: snap.cssWidth,
          foodLevel: snap.foodLevel,
          lastFedAt: mochiStateRef.current?.lastFedAt ?? null,
        },
        nowMs,
      );
    },
    [],
  );

  const ensureBowlEngine = useCallback((): MochiBowlEngine => {
    if (bowlEngineRef.current === null) {
      const m = metricsRef.current;
      bowlEngineRef.current = new MochiBowlEngine({
        viewportWidth: m.viewportWidth,
        bowlCssWidth: m.bowlCssW,
        bowlCssHeight: m.bowlCssH,
      });
    }
    return bowlEngineRef.current;
  }, []);

  const ensureEngine = useCallback((): MochiPetEngine => {
    if (engineRef.current === null) {
      const m = metricsRef.current;
      if (sfxRef.current === null) {
        sfxRef.current = createProceduralMochiSfx();
      }
      engineRef.current = new MochiPetEngine({
        config: {
          viewportWidth: m.viewportWidth,
          scale: m.cssScale,
          spriteCssWidth: m.mochiCssPx,
          sfxEnabled: audioPrefsRef.current.mochiSfxEnabled,
        },
        sfx: sfxRef.current,
        onBowlEatMidpoint: (nowMs) => {
          const bowl = ensureBowlEngine();
          const res = bowl.consumeFood(25, nowMs);
          emitBowlState(bowl, 'eat', nowMs);
          persistBowlPatch({ bowlFoodLevel: res.foodLevel });
        },
        onBowlEatComplete: (result) => {
          const bowl = ensureBowlEngine();
          const nowMs = Date.now();
          engineRef.current?.setBowlState(
            {
              x: bowl.x,
              width: bowl.cssWidth,
              foodLevel: bowl.foodLevel,
              lastFedAt: result.lastFedAt,
            },
            nowMs,
          );
          persistMochiPatch({
            energy: Math.round(result.energy),
            boredom: Math.round(result.boredom),
            lastFedAt: result.lastFedAt,
            bowlFoodLevel: bowl.foodLevel,
          });
        },
      });
    }
    return engineRef.current;
  }, [emitBowlState, ensureBowlEngine, persistBowlPatch, persistMochiPatch]);

  const persistPassiveSnapshot = useCallback(() => {
    const engine = engineRef.current;
    if (!engine) return;
    const vw = Math.max(320, engine.config.viewportWidth);
    const posXRatio = Math.max(0.05, Math.min(0.92, engine.x / vw));
    const now = Date.now();
    void db.mochiState
      .update('singleton', {
        energy: Math.round(engine.needs.energy),
        boredom: Math.round(engine.needs.boredom),
        affection: Math.round(engine.needs.affection),
        posXRatio,
        lastTickAt: now,
      })
      .catch(() => {
        // Ignore if database has not been seeded yet
      });
  }, []);

  const showNudge = useCallback((nudge: ProactiveNudge | null) => {
    engineRef.current?.setProactiveNudge(nudge);
    setActiveNudge(nudge);
    workspaceBus.emit('mochi:nudge-state', {
      active: Boolean(nudge),
      kind: nudge?.kind,
      label: nudge?.tooltip,
    });
  }, []);

  const refillBowl = useCallback(
    (reason: 'manual_refill' | 'auto_refill', nowMs = Date.now()) => {
      const bowl = ensureBowlEngine();
      const patch = bowl.refill(reason, nowMs);
      emitBowlState(bowl, reason, nowMs);
      persistBowlPatch(patch);
      return patch;
    },
    [emitBowlState, ensureBowlEngine, persistBowlPatch],
  );

  const checkBowlAutoRefill = useCallback(
    (nowMs = Date.now()) => {
      const state = mochiStateRef.current;
      if (!state) return;
      const bowl = ensureBowlEngine();
      const result = bowl.checkAutoRefill(state.lastFedAt, state.updatedAt, nowMs);
      if (result.refilled) {
        emitBowlState(bowl, 'auto_refill', nowMs);
        if (result.patch) {
          persistBowlPatch(result.patch);
        }
        void runProactiveCheckRef.current(true);
      }
    },
    [emitBowlState, ensureBowlEngine, persistBowlPatch],
  );

  const presentBubbleCandidate = useCallback(
    (candidate: ProactiveBubbleCandidate, nowMs: number) => {
      const nextLedger = recordBubbleShown(
        readBubbleLedger(),
        candidate.triggerId,
        nowMs,
        {
          entityKey: candidate.entityKey,
          markWaterToday: candidate.markWaterToday,
        },
      );
      writeBubbleLedger(nextLedger);
      bubbleRemainingRef.current = candidate.durationMs || BUBBLE_DEFAULT_DURATION_MS;
      bubbleStartedAtRef.current = null;
      setBubbleHovered(false);
      setBubbleFocused(false);
      setActiveBubble({
        id: candidate.id,
        triggerId: candidate.triggerId,
        kicker: candidate.kicker,
        text: candidate.text,
        action: candidate.action,
        durationMs: candidate.durationMs || BUBBLE_DEFAULT_DURATION_MS,
      });
    },
    [],
  );

  const runEventBubbleCheck = useCallback(
    async (event: BubbleEventInput) => {
      const engine = ensureEngine();
      if (engine.chatOpen) return;

      const nowMs = Date.now();
      const candidate = await collectAndEvaluateEventBubble({
        event,
        chatOpen: engine.chatOpen,
        mochiAnim: engine.anim,
        lastKeydownAtMs: lastKeydownAtRef.current,
        nowMs,
      });
      if (!candidate || engine.chatOpen) return;
      presentBubbleCandidate(candidate, nowMs);
    },
    [ensureEngine, presentBubbleCandidate],
  );

  const runProactiveCheck = useCallback(
    async (bowlJustRefilled = false) => {
      const engine = ensureEngine();
      if (engine.chatOpen) return;

      const nowMs = Date.now();
      const candidate = await collectAndEvaluateProactiveBubble({
        sessionStartedAtMs: sessionStartedAtRef.current || nowMs,
        chatOpen: engine.chatOpen,
        mochiAnim: engine.anim,
        lastKeydownAtMs: lastKeydownAtRef.current,
        activeRoute: prevPathnameRef.current,
        bowlJustRefilled,
        calendarNeedsReconnect: engine.calendarNeedsReconnect,
        nowMs,
      });

      if (!candidate || engine.chatOpen) return;
      presentBubbleCandidate(candidate, nowMs);
    },
    [ensureEngine, presentBubbleCandidate],
  );

  useEffect(() => {
    runProactiveCheckRef.current = runProactiveCheck;
  }, [runProactiveCheck]);

  // Hydrate initial Mochi + Bowl state & sync live Settings updates from Dexie
  useEffect(() => {
    if (!mochiState) return;
    const engine = ensureEngine();
    const bowl = ensureBowlEngine();
    const m = metricsRef.current;

    engine.updateConfig({
      stayHere: mochiState.stayHere,
      activityLevel: mochiState.activityLevel,
      sfxEnabled: audioPrefsRef.current.mochiSfxEnabled,
      proactiveNudgesEnabled: mochiState.proactiveNudgesEnabled,
      showAmbientGreetings: mochiState.showAmbientGreetings,
    });
    bowl.autoRefillMins = mochiState.bowlAutoRefillMins;

    if (!mochiState.proactiveNudgesEnabled && engine.nudge) {
      engine.setProactiveNudge(null);
      workspaceBus.emit('mochi:nudge-state', { active: false });
    }

    if (!hydratedFromDbRef.current) {
      hydratedFromDbRef.current = true;
      const nowMs = Date.now();

      const bowlHydrate = bowl.hydrate(
        mochiState,
        m.viewportWidth,
        m.bowlCssW,
        m.bowlCssH,
        nowMs,
      );
      emitBowlState(
        bowl,
        bowlHydrate.autoRefilled ? 'auto_refill' : 'init',
        nowMs,
      );
      if (bowlHydrate.patch) {
        persistBowlPatch(bowlHydrate.patch);
      }

      const [minX, maxX] = engine.getRunwayBounds();
      const restoredX = Math.max(
        minX,
        Math.min(maxX, Math.round(mochiState.posXRatio * m.viewportWidth)),
      );
      engine.x = restoredX;
      engine.needs = {
        energy: mochiState.energy,
        boredom: mochiState.boredom,
        affection: mochiState.affection,
      };

      const snap = getMochiSnapshot();
      engine.setChatRect(snap.chatRect, nowMs);
      bowl.setChatRect(snap.chatRect);

      if (mochiState.lastTickAt > STARTER_SEED_EPOCH + 1000) {
        const elapsed = nowMs - mochiState.lastTickAt;
        engine.restoreNeeds(elapsed, nowMs);
      }
      engine.publishPositionIfNeeded(workspaceBus, true, nowMs);
    }
  }, [emitBowlState, ensureBowlEngine, ensureEngine, mochiState, persistBowlPatch]);

  // Keep engine + bowl updated whenever viewport width or DPR pixel scale changes
  useEffect(() => {
    const engine = ensureEngine();
    const bowl = ensureBowlEngine();
    engine.updateConfig({
      viewportWidth: metrics.viewportWidth,
      scale: metrics.cssScale,
      spriteCssWidth: metrics.mochiCssPx,
    });
    bowl.updateViewport(
      metrics.viewportWidth,
      metrics.bowlCssW,
      metrics.bowlCssH,
    );
    engine.setBowlState({
      x: bowl.x,
      width: bowl.cssWidth,
      foodLevel: bowl.foodLevel,
      lastFedAt: mochiStateRef.current?.lastFedAt ?? null,
    });
  }, [ensureBowlEngine, ensureEngine, metrics]);

  // Active-import curiosity: face up/right with HEAD_TILT while background imports run
  useEffect(() => {
    ensureEngine().setActiveImportPending(activeImports.length > 0);
  }, [activeImports.length, ensureEngine]);

  // Sync calendar reconnect status from _syncMeta
  useEffect(() => {
    const engine = ensureEngine();
    const needsReconnect = calendarMeta?.value === 'reconnect_needed';
    engine.calendarNeedsReconnect = needsReconnect;
    if (needsReconnect) {
      workspaceBus.emit('calendar:reconnect_needed', { needsReconnect: true });
    }
  }, [calendarMeta, ensureEngine]);

  // Keep latest pathname ref for proactive checks (WorkspaceShell is the single route:changed emitter)
  useEffect(() => {
    prevPathnameRef.current = pathname;
  }, [pathname]);

  // Subscribe to workspaceBus events, reduced motion, visibilitychange, and activity tracking
  useEffect(() => {
    const engine = ensureEngine();
    const bowl = ensureBowlEngine();
    const detachBus = engine.attachWorkspaceBus(workspaceBus);

    const unsubChatState = workspaceBus.on('mochi:chat-state', ({ open }) => {
      setChatOpen(open);
      if (open) {
        setActiveBubble(null);
        engine.clearBubble();
      }
    });

    const unsubChatRect = workspaceBus.on('mochi:chat-rect', (rect) => {
      bowl.setChatRect(rect);
      setChatOpen(rect.open);
      if (rect.open) {
        setActiveBubble(null);
        engine.clearBubble();
      }
    });

    const unsubFeed = workspaceBus.on('mochi:feed-treat', (payload) => {
      const nowMs = Date.now();
      if (
        (payload.source === 'bowl' || payload.source === 'button') &&
        bowl.foodLevel <= 0
      ) {
        refillBowl('manual_refill', nowMs);
        engine.walkToBowlAndEat(bowl.x, bowl.cssWidth, payload.source, nowMs);
      }
    });

    const unsubImport = workspaceBus.on(
      'doc:imported',
      ({ documentId, title, isMessyPlaintext }) => {
        const now = Date.now();
        if (
          isMessyPlaintext &&
          engine.config.proactiveNudgesEnabled &&
          now - lastStudyNudgeAtRef.current >= STUDY_NUDGE_COOLDOWN_MS
        ) {
          lastStudyNudgeAtRef.current = now;
          showNudge({
            kind: 'sparkle',
            tooltip: 'Want me to tidy this formatting?',
            createdAt: now,
            expiresAt: now + NUDGE_AUTO_FADE_MS,
            action: 'tidy',
          });
        }
        void runEventBubbleCheck({
          kind: 'doc_imported',
          documentId,
          title,
          isMessyPlaintext,
        });
      },
    );

    const unsubChaptersSynced = workspaceBus.on(
      'library:chapters-synced',
      ({ documentId, title, addedCount, firstNewChapterIndex }) => {
        void runEventBubbleCheck({
          kind: 'new_chapters',
          documentId,
          title,
          addedCount,
          firstNewChapterIndex,
        });
      },
    );

    const unsubTaskCompleted = workspaceBus.on(
      'task:completed',
      ({ taskId, title }) => {
        void runEventBubbleCheck({
          kind: 'task_completed',
          taskId,
          title,
        });
      },
    );

    const unsubDailiesComplete = workspaceBus.on('desk:dailies-complete', () => {
      const nowMs = Date.now();
      const canReact =
        engine.anim !== 'CURL_SLEEP' &&
        engine.anim !== 'HELD' &&
        engine.anim !== 'FALL' &&
        engine.anim !== 'POUNCE';

      if (canReact) {
        engine.triggerReaction('jump_joy', undefined, 2600, nowMs);
      }

      const canShowBubble =
        canReact &&
        !engine.chatOpen &&
        engine.config.proactiveNudgesEnabled &&
        (mochiStateRef.current?.mochiProactiveBubbles ?? true);

      if (canShowBubble) {
        bubbleRemainingRef.current = 4800;
        bubbleStartedAtRef.current = null;
        setBubbleHovered(false);
        setBubbleFocused(false);
        setActiveBubble({
          id: `dailies-complete-${nowMs}`,
          triggerId: null,
          kicker: 'DAILY GAME',
          text: DAILIES_COMPLETE_BUBBLE_TEXT,
          action: null,
          durationMs: 4800,
        });
      }
    });

    const motionQuery = window.matchMedia('(prefers-reduced-motion: reduce)');
    const applyReducedMotion = () => {
      engine.updateConfig({ reducedMotion: motionQuery.matches });
      bowl.setReducedMotion(motionQuery.matches);
    };
    applyReducedMotion();
    motionQuery.addEventListener('change', applyReducedMotion);

    const handleVisibility = () => {
      if (document.hidden) {
        hiddenAtRef.current = Date.now();
        persistPassiveSnapshot();
      } else {
        const nowMs = Date.now();
        checkBowlAutoRefill(nowMs);
        if (hiddenAtRef.current !== null) {
          const elapsed = nowMs - hiddenAtRef.current;
          hiddenAtRef.current = null;
          const result = engine.restoreNeeds(elapsed, nowMs);
          if (
            result.welcomeBack &&
            result.greeting &&
            engine.config.showAmbientGreetings &&
            !engine.chatOpen
          ) {
            bubbleRemainingRef.current = 5200;
            bubbleStartedAtRef.current = null;
            setActiveBubble({
              id: `welcome-${nowMs}`,
              triggerId: null,
              kicker: 'MOCHI',
              text: result.greeting,
              action: {
                label: 'Ask Mochi',
                actionType: 'open_chat',
              },
              durationMs: 5200,
            });
          }
        }
      }
    };
    document.addEventListener('visibilitychange', handleVisibility);

    const handleKeydown = () => {
      const now = Date.now();
      lastKeydownAtRef.current = now;
      engine.markTypingActivity(now);
    };
    const handleWindowPointerDown = () => {
      engine.markUserActivity(Date.now());
    };

    const finePointer = window.matchMedia('(pointer: fine)').matches;
    const handleWindowPointerMove = (event: PointerEvent) => {
      if (!finePointer) return;
      const now = performance.now();
      const prev = lastCursorRef.current;
      const dtMs = prev.t > 0 ? Math.max(1, now - prev.t) : 16;
      const speed =
        prev.t > 0
          ? (Math.hypot(event.clientX - prev.x, event.clientY - prev.y) / dtMs) *
            1000
          : 0;
      lastCursorRef.current = { x: event.clientX, y: event.clientY, t: now };

      const nearLedge = event.clientY >= window.innerHeight - 240;
      engine.onCursorMove(event.clientX, nearLedge, speed, dtMs);

      const spriteW = metricsRef.current.mochiCssPx;
      const catCenterX = engine.x + spriteW / 2;
      const dx = event.clientX - catCenterX;
      const dy = event.clientY - (window.innerHeight - LEDGE_GROUND_Y_PX - spriteW / 2);
      const dist = Math.hypot(dx, dy);
      if (dist < spriteW * 5.5 && !engine.config.reducedMotion) {
        gazeOffsetRef.current.targetX = Math.max(-1, Math.min(1, dx / 130));
        gazeOffsetRef.current.targetY = Math.max(-1, Math.min(1, dy / 140));
      } else {
        gazeOffsetRef.current.targetX = 0;
        gazeOffsetRef.current.targetY = 0;
      }
    };

    const handleWindowBlur = () => {
      const down = pointerDownRef.current;
      if (down?.dragging || engine.anim === 'HELD') {
        pointerDownRef.current = null;
        setIsDragging(false);
        engine.releaseHold();
        persistPassiveSnapshot();
      } else if (down) {
        pointerDownRef.current = null;
      }

      const bowlDown = bowlPointerDownRef.current;
      if (bowlDown?.dragging || bowl.dragging) {
        bowlPointerDownRef.current = null;
        setIsBowlDragging(false);
        const nowMs = Date.now();
        const result = bowl.pointerUp(nowMs);
        emitBowlState(bowl, 'drag', nowMs);
        if (result.droppedXRatio !== null) {
          scheduleBowlXRatioPersist(result.droppedXRatio);
        }
      } else if (bowlDown) {
        bowlPointerDownRef.current = null;
      }
    };

    window.addEventListener('keydown', handleKeydown, { passive: true });
    window.addEventListener('pointerdown', handleWindowPointerDown, {
      passive: true,
    });
    window.addEventListener('pointermove', handleWindowPointerMove, {
      passive: true,
    });
    window.addEventListener('blur', handleWindowBlur);
    window.addEventListener('beforeunload', persistPassiveSnapshot);

    const persistTimer = window.setInterval(persistPassiveSnapshot, 45_000);
    const bowlRefillTimer = window.setInterval(
      () => checkBowlAutoRefill(Date.now()),
      BOWL_AUTO_REFILL_CHECK_MS,
    );

    return () => {
      detachBus();
      unsubChatState();
      unsubChatRect();
      unsubFeed();
      unsubImport();
      unsubChaptersSynced();
      unsubTaskCompleted();
      unsubDailiesComplete();
      motionQuery.removeEventListener('change', applyReducedMotion);
      document.removeEventListener('visibilitychange', handleVisibility);
      window.removeEventListener('keydown', handleKeydown);
      window.removeEventListener('pointerdown', handleWindowPointerDown);
      window.removeEventListener('pointermove', handleWindowPointerMove);
      window.removeEventListener('blur', handleWindowBlur);
      window.removeEventListener('beforeunload', persistPassiveSnapshot);
      window.clearInterval(persistTimer);
      window.clearInterval(bowlRefillTimer);
      if (bowlPersistTimerRef.current !== null) {
        window.clearTimeout(bowlPersistTimerRef.current);
      }
    };
  }, [
    checkBowlAutoRefill,
    emitBowlState,
    ensureBowlEngine,
    ensureEngine,
    persistPassiveSnapshot,
    refillBowl,
    runEventBubbleCheck,
    scheduleBowlXRatioPersist,
    showNudge,
  ]);

  // Proactive speech bubble schedule: 10s desk settle, then every 60s
  useEffect(() => {
    const settleTimer = window.setTimeout(() => {
      void runProactiveCheck(false);
    }, PROACTIVE_INITIAL_SETTLE_MS);

    const intervalTimer = window.setInterval(() => {
      void runProactiveCheck(false);
    }, PROACTIVE_INTERVAL_MS);

    return () => {
      window.clearTimeout(settleTimer);
      window.clearInterval(intervalTimer);
    };
  }, [runProactiveCheck]);

  // Deterministic note brainstorm lightbulb cue (>=250 words, 20s pause, 15m cooldown)
  useEffect(() => {
    if (!pathname.startsWith('/notes/') || pathname === '/notes') return;

    const checkNoteNudge = async () => {
      const engine = ensureEngine();
      if (!engine.config.proactiveNudgesEnabled) return;
      const now = Date.now();
      const noteId = pathname.slice('/notes/'.length).split('/')[0];
      if (
        !noteId ||
        nudgedNoteIdsRef.current.has(noteId) ||
        now - lastStudyNudgeAtRef.current < STUDY_NUDGE_COOLDOWN_MS ||
        now - lastKeydownAtRef.current < NOTE_TYPING_PAUSE_MS
      ) {
        return;
      }
      const note = await db.notes.get(noteId);
      if (
        note &&
        note.deletedAt === null &&
        note.kind === 'learning' &&
        note.wordCount >= 250 &&
        now - note.updatedAt >= NOTE_TYPING_PAUSE_MS
      ) {
        nudgedNoteIdsRef.current.add(noteId);
        lastStudyNudgeAtRef.current = now;
        showNudge({
          kind: 'lightbulb',
          tooltip: 'Draft a brainstorm prompt for this note?',
          createdAt: now,
          expiresAt: now + NUDGE_AUTO_FADE_MS,
          action: 'brainstorm',
        });
      }
    };

    const timer = window.setInterval(() => {
      void checkNoteNudge();
    }, 6000);
    return () => window.clearInterval(timer);
  }, [ensureEngine, pathname, showNudge]);

  const bubblePaused = bubbleHovered || bubbleFocused;
  const activeBubbleId = activeBubble?.id ?? null;
  const activeBubbleDuration = activeBubble?.durationMs ?? BUBBLE_DEFAULT_DURATION_MS;

  // Measure and anchor speech bubble synchronously before first paint (zero frame-0 flash, zero RAF reflow)
  useLayoutEffect(() => {
    if (!activeBubbleId || chatOpen) {
      lastBubblePosKeyRef.current = '';
      return;
    }
    const el = bubbleRef.current;
    if (!el) return;
    const engine = ensureEngine();
    const m = metricsRef.current;
    const bw = el.offsetWidth || 240;
    bubbleWidthRef.current = bw;
    const snappedX = Math.round(engine.x * m.dpr) / m.dpr;
    const mochiCenterX = snappedX + m.mochiCssPx / 2;
    const clampedLeft = Math.max(
      16,
      Math.min(m.viewportWidth - bw - 16, mochiCenterX - bw / 2),
    );
    const snappedLeft = Math.round(clampedLeft * m.dpr) / m.dpr;
    const roundedTailX = Math.round(
      Math.max(14, Math.min(bw - 14, mochiCenterX - snappedLeft)),
    );
    el.style.transform = `translate3d(${snappedLeft}px, 0, 0)`;
    el.style.setProperty('--tail-x', `${roundedTailX}px`);
    lastBubblePosKeyRef.current = `${snappedLeft}:${roundedTailX}`;
    el.style.visibility = 'visible';
  }, [activeBubbleId, chatOpen, ensureEngine, metrics.mochiCssPx, metrics.viewportWidth]);

  // Auto-dismiss timer for stepped pixel speech bubble (pauses on hover/focus)

  useEffect(() => {
    if (!activeBubbleId || chatOpen) return;

    if (bubblePaused) {
      if (bubbleStartedAtRef.current !== null) {
        bubbleRemainingRef.current = Math.max(
          0,
          bubbleRemainingRef.current - (Date.now() - bubbleStartedAtRef.current),
        );
        bubbleStartedAtRef.current = null;
      }
      return;
    }

    bubbleStartedAtRef.current = Date.now();
    const timer = window.setTimeout(() => {
      engineRef.current?.clearBubble();
      setActiveBubble(null);
      bubbleStartedAtRef.current = null;
    }, Math.max(300, bubbleRemainingRef.current));

    return () => {
      window.clearTimeout(timer);
      if (bubbleStartedAtRef.current !== null) {
        bubbleRemainingRef.current = Math.max(
          0,
          bubbleRemainingRef.current - (Date.now() - bubbleStartedAtRef.current),
        );
        bubbleStartedAtRef.current = null;
      }
    };
  }, [activeBubbleDuration, activeBubbleId, bubblePaused, chatOpen]);

  // Single-rAF Direct DOM translate3d + DPR-Integer Canvas Baking + Dirty-Frame Guard
  useEffect(() => {
    const engine = ensureEngine();
    const bowl = ensureBowlEngine();
    let rafId = 0;
    let lastFrameTime = performance.now();
    let accumulator = 0;
    let lastSleep = engine.anim === 'CURL_SLEEP';
    let lastEngineBubbleText: string | null = null;
    let lastTreatX: number | null = null;
    let lastNudgePresent = false;
    let lastMochiDrawKey = '';
    let lastBowlDrawKey = '';
    let lastFxDrawKey = '';
    let lastTransformKey = '';
    let lastBowlTransformKey = '';
    let lastFxPosKey = '';

    const paintAll = (nowPerf: number, nowMs: number) => {
      const m = metricsRef.current;
      const dpr = m.dpr;
      const k = m.k;

      // 1. Direct DOM transform for Mochi stage & grounded shadow (zero React re-renders)
      const snappedX = Math.round(engine.x * dpr) / dpr;
      const snappedY = Math.round(-engine.liftY * dpr) / dpr;
      const transformKey = `${snappedX}:${snappedY}`;
      if (transformKey !== lastTransformKey) {
        lastTransformKey = transformKey;
        if (stageRef.current) {
          stageRef.current.style.transform = `translate3d(${snappedX}px, ${snappedY}px, 0)`;
        }
        if (shadowRef.current) {
          const shadowScale = Math.max(0.72, 1 - engine.liftY * 0.0045);
          const shadowOpacity =
            Math.max(0.15, 0.72 - engine.liftY * 0.015) / 0.72;
          shadowRef.current.style.transform = `translate3d(-50%, ${-snappedY}px, 0) scaleX(${shadowScale.toFixed(3)})`;
          shadowRef.current.style.opacity = shadowOpacity.toFixed(3);
        }
      }

      // 2. Keep stepped pixel bubble clamped inside viewport with sliding --tail-x (dirty-key guarded, zero layout reads)
      if (bubbleRef.current) {
        const bw = bubbleWidthRef.current;
        const vw = m.viewportWidth;
        const mochiCenterX = snappedX + m.mochiCssPx / 2;
        const rawLeft = mochiCenterX - bw / 2;
        const clampedLeft = Math.max(16, Math.min(vw - bw - 16, rawLeft));
        const snappedBubbleLeft = Math.round(clampedLeft * dpr) / dpr;
        const roundedTailX = Math.round(
          Math.max(14, Math.min(bw - 14, mochiCenterX - snappedBubbleLeft)),
        );
        const bubblePosKey = `${snappedBubbleLeft}:${roundedTailX}`;
        if (bubblePosKey !== lastBubblePosKeyRef.current) {
          lastBubblePosKeyRef.current = bubblePosKey;
          bubbleRef.current.style.transform = `translate3d(${snappedBubbleLeft}px, 0, 0)`;
          bubbleRef.current.style.setProperty('--tail-x', `${roundedTailX}px`);
        }
      }

      // 3. Direct DOM transform for free-standing Bowl & its 2px contact shadow
      const bowlSnap = bowl.getSnapshot(nowMs);
      const snappedBowlX = Math.round(bowlSnap.x * dpr) / dpr;
      const snappedBowlY = Math.round(-bowlSnap.liftY * dpr) / dpr;
      const bowlTransformKey = `${snappedBowlX}:${snappedBowlY}:${bowlSnap.dragging ? 1 : 0}`;
      if (bowlTransformKey !== lastBowlTransformKey) {
        lastBowlTransformKey = bowlTransformKey;
        if (bowlRef.current) {
          bowlRef.current.style.transform = `translate3d(${snappedBowlX}px, ${snappedBowlY}px, 0)`;
        }
        if (bowlShadowRef.current) {
          const bScale = Math.max(0.72, 1 - bowlSnap.liftY * 0.0045);
          const bOpacity =
            Math.max(0.15, 0.72 - bowlSnap.liftY * 0.015) / 0.72;
          bowlShadowRef.current.style.transform = `translate3d(-50%, ${-snappedBowlY}px, 0) scaleX(${bScale.toFixed(3)})`;
          bowlShadowRef.current.style.opacity = bOpacity.toFixed(3);
        }
      }

      // 4. Mochi 32x32 Canvas (dirty-frame redraw guard)
      const mochiCanvas = canvasRef.current;
      if (mochiCanvas) {
        if (
          mochiCanvas.width !== m.mochiBackingPx ||
          mochiCanvas.height !== m.mochiBackingPx
        ) {
          mochiCanvas.width = m.mochiBackingPx;
          mochiCanvas.height = m.mochiBackingPx;
          lastMochiDrawKey = '';
        }

        const gaze = gazeOffsetRef.current;
        gaze.x += (gaze.targetX - gaze.x) * 0.16;
        gaze.y += (gaze.targetY - gaze.y) * 0.16;
        const canGaze =
          !engine.config.reducedMotion &&
          (engine.anim === 'IDLE_SIT' ||
            engine.anim === 'CURIOUS_LOOK' ||
            engine.anim === 'ATTENTIVE_CHAT');
        const gxArt = canGaze ? Math.round(gaze.x) : 0;

        const visualClip = engine.getActiveVisualClip();
        const resolved = resolvePersianFrame(visualClip, engine.frameIndex);
        const mochiDrawKey = `${resolved.clipKey}:${resolved.clipFrameIndex}:${engine.dir}:${gxArt}:${k}`;

        if (mochiDrawKey !== lastMochiDrawKey) {
          lastMochiDrawKey = mochiDrawKey;
          const ctx = mochiCanvas.getContext('2d');
          if (ctx) {
            ctx.clearRect(0, 0, mochiCanvas.width, mochiCanvas.height);
            const baked = getBakedPalFrame(resolved.frame, PERSIAN_PALETTE, {
              mirrorX: engine.dir === -1,
            });
            drawBakedPalFrame(ctx, baked, gxArt * k, 0, k);
          }
        }
      }

      // 5. Sibling 16x16 Floating FX Canvas (crown-anchored, zero clipping)
      const fxCanvas = fxCanvasRef.current;
      if (fxCanvas) {
        if (
          fxCanvas.width !== m.fxBackingPx ||
          fxCanvas.height !== m.fxBackingPx
        ) {
          fxCanvas.width = m.fxBackingPx;
          fxCanvas.height = m.fxBackingPx;
          lastFxDrawKey = '';
        }

        const anchor = engine.getCurrentAnchor();
        const fxKey: MochiFxKey | null = engine.nudge
          ? (engine.nudge.kind as MochiFxKey)
          : engine.fx
            ? engine.fx.key
            : null;
        const showFx = Boolean(fxKey && (anchor.upright || fxKey === 'heart'));

        if (showFx && fxKey) {
          const fxDef = MOCHI_FX[fxKey];
          const fxFrameIdx =
            Math.floor(nowPerf / fxDef.frameMs) % Math.max(1, fxDef.frames);
          const fxResolved = resolvePersianFxFrame(fxKey, fxFrameIdx);
          const fxDrawKey = `${fxResolved.palKey}:${fxResolved.frameIndex}:${k}`;

          if (fxDrawKey !== lastFxDrawKey) {
            lastFxDrawKey = fxDrawKey;
            const fxCtx = fxCanvas.getContext('2d');
            if (fxCtx) {
              fxCtx.clearRect(0, 0, fxCanvas.width, fxCanvas.height);
              const bakedFx = getBakedPalFrame(
                fxResolved.frame,
                MOCHI_FX_PALETTE,
              );
              drawBakedPalFrame(fxCtx, bakedFx, 0, 0, k);
            }
          }

          const anchorX =
            engine.dir === -1 ? getFlippedAnchorX(anchor.x) : anchor.x;
          const bobArt = engine.config.reducedMotion
            ? 0
            : Math.round(Math.sin(nowPerf / 320) * 1.25);
          const fxLeftPx =
            Math.round((anchorX * m.cssScale - m.fxCssPx / 2) * dpr) / dpr;
          const fxTopPx =
            Math.round(
              ((anchor.y - MOCHI_ATLAS.fxCellSize + 2 + bobArt) * m.cssScale) *
                dpr,
            ) / dpr;
          const fxPosKey = `${fxLeftPx}:${fxTopPx}`;
          if (fxPosKey !== lastFxPosKey) {
            lastFxPosKey = fxPosKey;
            fxCanvas.style.transform = `translate3d(${fxLeftPx}px, ${fxTopPx}px, 0)`;
          }
        } else if (lastFxDrawKey !== 'none') {
          lastFxDrawKey = 'none';
          const fxCtx = fxCanvas.getContext('2d');
          fxCtx?.clearRect(0, 0, fxCanvas.width, fxCanvas.height);
        }
      }

      // 6. Bowl 16x12 Canvas (shared integer k, dirty-frame guard)
      const bowlCanvas = bowlCanvasRef.current;
      if (bowlCanvas) {
        if (
          bowlCanvas.width !== m.bowlBackingW ||
          bowlCanvas.height !== m.bowlBackingH
        ) {
          bowlCanvas.width = m.bowlBackingW;
          bowlCanvas.height = m.bowlBackingH;
          lastBowlDrawKey = '';
        }

        const bowlClip = BOWL_STATES[bowlSnap.visualState];
        const bowlFrameIdx =
          ((bowlSnap.frameIndex % bowlClip.frames.length) +
            bowlClip.frames.length) %
          bowlClip.frames.length;
        const bowlDrawKey = `${bowlSnap.visualState}:${bowlFrameIdx}:${k}`;
        if (bowlDrawKey !== lastBowlDrawKey) {
          lastBowlDrawKey = bowlDrawKey;
          const bCtx = bowlCanvas.getContext('2d');
          if (bCtx) {
            bCtx.clearRect(0, 0, bowlCanvas.width, bowlCanvas.height);
            const bakedBowl = getBakedPalFrame(
              bowlClip.frames[bowlFrameIdx] ?? bowlClip.frames[0],
              BOWL_PALETTE,
            );
            drawBakedPalFrame(bCtx, bakedBowl, 0, 0, k);
          }
        }
      }
    };

    const loop = (nowPerf: number) => {
      rafId = window.requestAnimationFrame(loop);
      const dt = Math.min(250, Math.max(0, nowPerf - lastFrameTime));
      lastFrameTime = nowPerf;

      const nowMs = Date.now();
      const tickCadence = getAdaptiveTickMs(engine.anim, document.hidden);
      accumulator += dt;

      if (!document.hidden) {
        // Step bowl physics every frame while dragging or falling for silky 60fps gravity
        const bowlTick = bowl.tick(dt, nowMs);
        if (bowlTick.xRatioToPersist !== null) {
          scheduleBowlXRatioPersist(bowlTick.xRatioToPersist);
          emitBowlState(bowl, 'drag', nowMs);
        } else if (bowlTick.stateChanged) {
          emitBowlState(bowl, 'init', nowMs);
        }
      }

      if (accumulator >= tickCadence) {
        const step = accumulator;
        accumulator = 0;

        if (!document.hidden) {
          engine.tick(step, nowMs);
          engine.publishPositionIfNeeded(workspaceBus, false, nowMs);

          const sleepingNow = engine.anim === 'CURL_SLEEP';
          if (sleepingNow !== lastSleep) {
            lastSleep = sleepingNow;
            setIsSleeping(sleepingNow);
          }

          const nextEngineBubble = engine.bubble?.text ?? null;
          if (nextEngineBubble !== lastEngineBubbleText) {
            lastEngineBubbleText = nextEngineBubble;
            if (nextEngineBubble && !engine.chatOpen) {
              const durationMs = Math.max(
                2400,
                (engine.bubble?.untilMs ?? nowMs + 4200) - nowMs,
              );
              bubbleRemainingRef.current = durationMs;
              bubbleStartedAtRef.current = null;
              setBubbleHovered(false);
              setBubbleFocused(false);
              setActiveBubble({
                id: `engine-${nowMs}`,
                triggerId: null,
                kicker: 'MOCHI',
                text: nextEngineBubble,
                action: null,
                durationMs,
              });
            } else if (!nextEngineBubble) {
              setActiveBubble((prev) =>
                prev && prev.triggerId === null ? null : prev,
              );
            }
          }

          const nextTreat = engine.droppedTreat
            ? Math.round(engine.droppedTreat.x)
            : null;
          if (nextTreat !== lastTreatX) {
            lastTreatX = nextTreat;
            setDroppedTreatX(nextTreat);
          }

          const nudgePresent = Boolean(engine.nudge);
          if (nudgePresent !== lastNudgePresent) {
            lastNudgePresent = nudgePresent;
            if (!nudgePresent) {
              showNudge(null);
            }
          }
        }
      }

      if (!document.hidden) {
        paintAll(nowPerf, nowMs);
      }
    };

    rafId = window.requestAnimationFrame(loop);
    return () => window.cancelAnimationFrame(rafId);
  }, [
    emitBowlState,
    ensureBowlEngine,
    ensureEngine,
    scheduleBowlXRatioPersist,
    showNudge,
  ]);

  // Pointer handlers on Mochi's tight hit-box
  const handlePointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (audioPrefsRef.current.mochiSfxEnabled) {
      unlockAudioFromGesture();
    }
    if (event.button === 1) {
      event.preventDefault();
      workspaceBus.emit('mochi:feed-treat', { source: 'middle-click' });
      return;
    }

    if (event.button !== 0) return;

    pointerDownRef.current = {
      pointerId: event.pointerId,
      button: event.button,
      startX: event.clientX,
      startY: event.clientY,
      dragging: false,
    };
  };

  const handlePointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const engine = engineRef.current;
    if (!engine) return;
    const down = pointerDownRef.current;
    const m = metricsRef.current;

    if (down && down.pointerId === event.pointerId) {
      const totalDist = Math.hypot(
        event.clientX - down.startX,
        event.clientY - down.startY,
      );
      if (!down.dragging && totalDist > DRAG_HYSTERESIS_PX) {
        down.dragging = true;
        setIsDragging(true);
        try {
          event.currentTarget.setPointerCapture(event.pointerId);
        } catch {
          // Ignore if capture is unsupported
        }
        const ledgeGroundClientY = window.innerHeight - LEDGE_GROUND_Y_PX;
        engine.startHold(
          event.clientX - m.mochiCssPx / 2,
          Math.max(0, ledgeGroundClientY - event.clientY - m.mochiCssPx * 0.35),
        );
      }

      if (down.dragging) {
        const ledgeGroundClientY = window.innerHeight - LEDGE_GROUND_Y_PX;
        engine.moveHold(
          event.clientX - m.mochiCssPx / 2,
          Math.max(0, ledgeGroundClientY - event.clientY - m.mochiCssPx * 0.35),
        );
      }
      return;
    }

    // Hover back-and-forth stroke petting (zero button held)
    const prev = lastHoverStrokeRef.current;
    if (prev) {
      const dx = event.clientX - prev.x;
      const dy = event.clientY - prev.y;
      engine.onStroke(dx, dy, m.cssScale);
    }
    lastHoverStrokeRef.current = { x: event.clientX, y: event.clientY };
  };

  const handlePointerUp = (event: ReactPointerEvent<HTMLDivElement>) => {
    const engine = engineRef.current;
    const down = pointerDownRef.current;
    if (!engine || !down || down.pointerId !== event.pointerId) return;
    pointerDownRef.current = null;

    if (down.dragging) {
      setIsDragging(false);
      try {
        event.currentTarget.releasePointerCapture(event.pointerId);
      } catch {
        // Ignore
      }
      engine.releaseHold();
      persistPassiveSnapshot();
      return;
    }

    // Single-click: 0ms instant disambiguation -> toggle Mochi chat drawer (C15)
    if (down.button === 0) {
      workspaceBus.emit('mochi:toggle-chat', { source: 'pet' });
    }
  };

  const handlePointerCancel = (event: ReactPointerEvent<HTMLDivElement>) => {
    const engine = engineRef.current;
    const down = pointerDownRef.current;
    if (down && down.dragging && engine) {
      setIsDragging(false);
      try {
        event.currentTarget.releasePointerCapture(event.pointerId);
      } catch {
        // Ignore
      }
      engine.releaseHold();
    }
    pointerDownRef.current = null;
  };

  const handlePointerLeave = () => {
    lastHoverStrokeRef.current = null;
  };

  const handleAuxClick = (event: ReactMouseEvent<HTMLDivElement>) => {
    if (event.button === 1) {
      event.preventDefault();
    }
  };

  // Pointer handlers on free-standing Draggable 16x12 Pixel Bowl (R8)
  const handleBowlPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    if (audioPrefsRef.current.mochiSfxEnabled) {
      unlockAudioFromGesture();
    }
    const bowl = ensureBowlEngine();
    bowlPointerDownRef.current = {
      pointerId: event.pointerId,
      button: event.button,
      dragging: false,
    };
    bowl.pointerDown(event.clientX, event.clientY);
  };

  const handleBowlPointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const down = bowlPointerDownRef.current;
    if (!down || down.pointerId !== event.pointerId) return;
    const bowl = ensureBowlEngine();
    const draggingNow = bowl.pointerMove(event.clientX, event.clientY);
    if (draggingNow && !down.dragging) {
      down.dragging = true;
      setIsBowlDragging(true);
      try {
        event.currentTarget.setPointerCapture(event.pointerId);
      } catch {
        // Ignore
      }
    }
  };

  const handleBowlPointerUp = (event: ReactPointerEvent<HTMLDivElement>) => {
    const down = bowlPointerDownRef.current;
    if (!down || down.pointerId !== event.pointerId) return;
    bowlPointerDownRef.current = null;

    const bowl = ensureBowlEngine();
    const engine = ensureEngine();
    const nowMs = Date.now();
    const result = bowl.pointerUp(nowMs);

    if (down.dragging || result.wasDrag) {
      setIsBowlDragging(false);
      try {
        event.currentTarget.releasePointerCapture(event.pointerId);
      } catch {
        // Ignore
      }
      emitBowlState(bowl, 'drag', nowMs);
      if (result.droppedXRatio !== null) {
        scheduleBowlXRatioPersist(result.droppedXRatio);
      }
      return;
    }

    // Single click on bowl
    if (bowl.foodLevel <= 0) {
      refillBowl('manual_refill', nowMs);
      if (engine.needs.energy <= 70) {
        engine.walkToBowlAndEat(bowl.x, bowl.cssWidth, 'bowl', nowMs);
      }
    } else {
      workspaceBus.emit('mochi:feed-treat', {
        source: 'bowl',
        x: Math.round(bowl.x),
      });
    }
  };

  const handleBowlPointerCancel = (event: ReactPointerEvent<HTMLDivElement>) => {
    const down = bowlPointerDownRef.current;
    if (!down || down.pointerId !== event.pointerId) return;
    bowlPointerDownRef.current = null;
    const bowl = ensureBowlEngine();
    if (down.dragging) {
      setIsBowlDragging(false);
      try {
        event.currentTarget.releasePointerCapture(event.pointerId);
      } catch {
        // Ignore
      }
      bowl.pointerUp(Date.now());
    }
  };

  // Dismiss & Action handlers for Stepped Pixel Speech Bubble (R6)
  const dismissActiveBubble = useCallback(() => {
    setActiveBubble((prev) => {
      if (prev?.triggerId) {
        writeBubbleLedger(
          recordBubbleDismissed(readBubbleLedger(), prev.triggerId, Date.now()),
        );
        workspaceBus.emit('mochi:bubble-action', {
          triggerId: prev.triggerId,
          actionType: 'dismiss',
        });
      }
      return null;
    });
    engineRef.current?.clearBubble();
  }, []);

  const handleBubbleAction = useCallback(() => {
    if (!activeBubble?.action) return;
    const action = activeBubble.action;
    const triggerId = activeBubble.triggerId;
    const nowMs = Date.now();

    if (triggerId) {
      writeBubbleLedger(
        recordBubbleDismissed(readBubbleLedger(), triggerId, nowMs),
      );
      workspaceBus.emit('mochi:bubble-action', {
        triggerId,
        actionType: action.actionType,
        href: action.href,
        url: action.url,
        pinId: action.pinId,
        prompt: action.prompt,
      });
    }

    engineRef.current?.clearBubble();
    setActiveBubble(null);

    if (action.actionType === 'navigate' && action.href) {
      router.push(action.href);
    } else if (action.actionType === 'open_url' && action.url) {
      window.open(action.url, '_blank', 'noopener,noreferrer');
      if (action.pinId) {
        const pinId = action.pinId;
        void mutateLocal('pins', pinId, (prev, ts) => {
          if (!prev) throw new Error('Pin missing');
          return {
            ...prev,
            playedDate: formatLocalDateKey(ts),
            lastVisitedAt: ts,
            updatedAt: ts,
          };
        }).catch(() => {});
      }
    } else if (action.actionType === 'refill_bowl') {
      const bowl = ensureBowlEngine();
      refillBowl('manual_refill', nowMs);
      ensureEngine().walkToBowlAndEat(bowl.x, bowl.cssWidth, 'bowl', nowMs);
    } else if (action.actionType === 'open_chat') {
      if (action.intent === 'brainstorm') {
        workspaceBus.emit('mochi:request-brainstorm', { route: pathname });
      } else if (action.intent === 'tidy') {
        workspaceBus.emit('mochi:request-tidy', { route: pathname });
      } else {
        workspaceBus.emit('mochi:toggle-chat', {
          open: true,
          prompt: action.prompt,
          source: 'bubble',
        });
      }
    }
  }, [activeBubble, ensureBowlEngine, ensureEngine, pathname, refillBowl, router]);

  const handleBubbleKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      dismissActiveBubble();
    }
  };

  const handleNudgeClick = () => {
    if (!activeNudge) return;
    const action = activeNudge.action;
    showNudge(null);
    if (action === 'brainstorm') {
      workspaceBus.emit('mochi:request-brainstorm', { route: pathname });
    } else if (action === 'tidy') {
      workspaceBus.emit('mochi:request-tidy', { route: pathname });
    } else if (action === 'treat') {
      workspaceBus.emit('mochi:feed-treat', { source: 'nudge' });
    } else if (action === 'calendar') {
      router.push('/settings#calendar');
    } else {
      router.push('/board');
    }
  };

  const handleBellyRub = useCallback(() => {
    engineRef.current?.triggerBellyRub();
  }, []);

  const handleToggleStay = useCallback(async () => {
    const nextStay = !(mochiState?.stayHere ?? false);
    engineRef.current?.updateConfig({ stayHere: nextStay });
    await mutateLocal('mochiState', 'singleton', (prev, now) => ({
      ...(prev ?? getDefaultMochiState(now)),
      stayHere: nextStay,
      updatedAt: now,
    }));
  }, [mochiState?.stayHere]);

  const handleToggleNap = useCallback(() => {
    if (isSleeping) {
      engineRef.current?.wakeUp();
      setIsSleeping(false);
    } else {
      engineRef.current?.nap();
      setIsSleeping(true);
    }
  }, [isSleeping]);

  const handleToggleQuietMode = useCallback(async () => {
    const nextProactive = !(mochiState?.proactiveNudgesEnabled ?? true);
    engineRef.current?.updateConfig({
      proactiveNudgesEnabled: nextProactive,
    });
    if (!nextProactive) {
      showNudge(null);
      setActiveBubble(null);
    }
    await mutateLocal('mochiState', 'singleton', (prev, now) => ({
      ...(prev ?? getDefaultMochiState(now)),
      proactiveNudgesEnabled: nextProactive,
      updatedAt: now,
    }));
  }, [mochiState?.proactiveNudgesEnabled, showNudge]);

  // Mochi Right-Click Context Menu
  const contextEntries = useMemo<ContextMenuEntry[]>(() => {
    const isNoteEditor = isNotesStudioRoute(pathname);
    const isReader = isReaderRoute(pathname);
    const stayHere = mochiState?.stayHere ?? false;
    const quietMode = !(mochiState?.proactiveNudgesEnabled ?? true);

    const contextualEntries: ContextMenuEntry[] =
      isNoteEditor || isReader
        ? [
            { kind: 'separator', id: 'mochi-sep-context' },
            {
              kind: 'item',
              id: 'mochi-tidy-active',
              label: 'Tidy active note',
              icon: Sparkles,
              onSelect: () => {
                workspaceBus.emit('mochi:request-tidy', { route: pathname });
              },
            },
            ...(isNoteEditor
              ? [
                  {
                    kind: 'item' as const,
                    id: 'mochi-brainstorm-note',
                    label: 'Brainstorm this note',
                    icon: ArrowUpRight,
                    onSelect: () => {
                      workspaceBus.emit('mochi:request-brainstorm', {
                        route: pathname,
                      });
                    },
                  },
                ]
              : []),
          ]
        : [];

    return [
      {
        kind: 'item',
        id: 'mochi-toggle-chat',
        label: chatOpen ? 'Close chat' : 'Ask Mochi',
        icon: MessageSquare,
        shortcut: formatShortcut('Mod+J', isMac),
        onSelect: () => {
          workspaceBus.emit('mochi:toggle-chat', { source: 'context-menu' });
        },
      },
      {
        kind: 'item',
        id: 'mochi-feed-treat',
        label: 'Feed treat',
        icon: Fish,
        onSelect: () => {
          const bowl = ensureBowlEngine();
          workspaceBus.emit('mochi:feed-treat', {
            source: 'button',
            x: Math.round(bowl.x),
          });
        },
      },
      {
        kind: 'item',
        id: 'mochi-belly-rub',
        label: 'Belly rub',
        icon: Heart,
        onSelect: handleBellyRub,
      },
      ...contextualEntries,
      { kind: 'separator', id: 'mochi-sep-prefs' },
      {
        kind: 'item',
        id: 'mochi-stay-toggle',
        label: stayHere ? 'Let roam' : 'Stay here',
        icon: Anchor,
        onSelect: handleToggleStay,
      },
      {
        kind: 'item',
        id: 'mochi-nap-toggle',
        label: isSleeping ? 'Wake up' : 'Take a nap',
        icon: Moon,
        onSelect: handleToggleNap,
      },
      {
        kind: 'item',
        id: 'mochi-quiet-mode',
        label: 'Quiet study mode',
        icon: BellOff,
        checked: quietMode,
        onSelect: handleToggleQuietMode,
      },
    ];
  }, [
    pathname,
    chatOpen,
    isMac,
    isSleeping,
    mochiState?.stayHere,
    mochiState?.proactiveNudgesEnabled,
    ensureBowlEngine,
    handleBellyRub,
    handleToggleStay,
    handleToggleNap,
    handleToggleQuietMode,
  ]);

  // Free-Standing Bowl Right-Click Context Menu (R8)
  const bowlContextEntries = useMemo<ContextMenuEntry[]>(() => {
    return [
      {
        kind: 'item',
        id: 'bowl-refill',
        label: 'Refill bowl',
        icon: RefreshCw,
        onSelect: () => {
          refillBowl('manual_refill');
        },
      },
      {
        kind: 'item',
        id: 'bowl-call-mochi',
        label: 'Call Mochi to eat',
        icon: Fish,
        onSelect: () => {
          const bowl = ensureBowlEngine();
          const nowMs = Date.now();
          if (bowl.foodLevel <= 0) {
            refillBowl('manual_refill', nowMs);
          }
          workspaceBus.emit('mochi:feed-treat', {
            source: 'bowl',
            x: Math.round(bowl.x),
          });
        },
      },
      { kind: 'separator', id: 'bowl-sep' },
      {
        kind: 'item',
        id: 'bowl-reset-pos',
        label: 'Reset bowl position',
        icon: RotateCcw,
        onSelect: () => {
          const bowl = ensureBowlEngine();
          const nowMs = Date.now();
          const patch = bowl.resetPosition(nowMs);
          emitBowlState(bowl, 'reset', nowMs);
          persistBowlPatch(patch);
        },
      },
    ];
  }, [emitBowlState, ensureBowlEngine, persistBowlPatch, refillBowl]);

  const mochiGroundOffsetPx =
    (PERSIAN_ART_SIZE - 1 - PERSIAN_GROUND_Y) * metrics.cssScale;
  const bowlGroundOffsetPx =
    (BOWL_ART_HEIGHT - 1 - BOWL_GROUND_Y) * metrics.cssScale;

  const bubbleAnchorStyle: CSSProperties = {
    left: 0,
    bottom: `calc(var(--mochi-ground-y) + ${metrics.mochiCssPx}px + 10px)`,
    visibility: 'hidden',
  };

  return (
    <div
      className="mochi-overlay-layer pointer-events-none fixed inset-0 z-[var(--z-mochi)] select-none"
      aria-live="off"
    >
      {/* Dropped fallback pixel fish cue if triggered away from bowl */}
      {droppedTreatX !== null && droppedTreatUrl ? (
        <div
          aria-hidden="true"
          className="pointer-events-none fixed"
          style={{
            left: `${droppedTreatX + Math.round(metrics.mochiCssPx * 0.25)}px`,
            bottom: 'var(--mochi-ground-y)',
            width: `${metrics.fxCssPx}px`,
            height: `${metrics.fxCssPx}px`,
          }}
        >
          <Image
            src={droppedTreatUrl}
            alt=""
            width={Math.round(metrics.fxCssPx)}
            height={Math.round(metrics.fxCssPx)}
            unoptimized
            className="pixel-art block h-full w-full"
          />
        </div>
      ) : null}

      {/* Free-Standing Draggable 16x12 Pixel Food Bowl (R8) */}
      <div
        ref={bowlRef}
        className="pointer-events-none fixed left-0 bottom-[var(--mochi-ground-y)] will-change-transform"
        style={{
          width: `${metrics.bowlCssW}px`,
          height: `${metrics.bowlCssH}px`,
        }}
      >
        <div
          ref={bowlShadowRef}
          aria-hidden="true"
          className="pointer-events-none absolute bottom-0 left-1/2"
          style={{
            width: `${Math.round(metrics.bowlCssW * 0.76)}px`,
            height: '2px',
            backgroundColor: 'rgba(0, 0, 0, 0.72)',
            boxShadow:
              '-1px 0 0 rgba(0, 0, 0, 0.32), 1px 0 0 rgba(0, 0, 0, 0.32)',
            transform: 'translate3d(-50%, 0, 0)',
          }}
        />
        <canvas
          ref={bowlCanvasRef}
          width={metrics.bowlBackingW}
          height={metrics.bowlBackingH}
          className="pixel-art pointer-events-none absolute left-0 block"
          style={{
            bottom: `${-bowlGroundOffsetPx}px`,
            width: `${metrics.bowlCssW}px`,
            height: `${metrics.bowlCssH}px`,
          }}
        />
        <AppContextMenu
          entries={bowlContextEntries}
          isCard
          showCoarseButton={false}
          className="pointer-events-auto absolute inset-0"
        >
          <div
            role="button"
            tabIndex={0}
            aria-label="Mochi food bowl"
            data-mochi-bowl="true"
            onPointerDown={handleBowlPointerDown}
            onPointerMove={handleBowlPointerMove}
            onPointerUp={handleBowlPointerUp}
            onPointerCancel={handleBowlPointerCancel}
            onKeyDown={(event) => {
              if (event.key === 'Enter' || event.key === ' ') {
                event.preventDefault();
                const bowl = ensureBowlEngine();
                const nowMs = Date.now();
                if (bowl.foodLevel <= 0) {
                  refillBowl('manual_refill', nowMs);
                }
                workspaceBus.emit('mochi:feed-treat', {
                  source: 'bowl',
                  x: Math.round(bowl.x),
                });
              }
            }}
            style={{
              cursor: isBowlDragging ? 'grabbing' : 'grab',
            }}
            className="h-full w-full focus-visible:outline-2 focus-visible:outline-[var(--border-focus)]"
          />
        </AppContextMenu>
      </div>

      {/* Stepped Pixel Proactive Speech Bubble (R6, R3-3) */}
      {activeBubble && !chatOpen ? (
        <div
          ref={bubbleRef}
          style={bubbleAnchorStyle}
          className="mochi-pixel-bubble-anchor pointer-events-auto will-change-transform"
        >
          <div
            key={activeBubble.id}
            role="status"
            aria-live="polite"
            tabIndex={0}
            onMouseEnter={() => setBubbleHovered(true)}
            onMouseLeave={() => setBubbleHovered(false)}
            onFocus={() => setBubbleFocused(true)}
            onBlur={() => setBubbleFocused(false)}
            onKeyDown={handleBubbleKeyDown}
            className="mochi-pixel-bubble focus-visible:outline-2 focus-visible:outline-[var(--border-focus)]"
          >
            <div className="flex items-start justify-between gap-2">
              {activeBubble.kicker ? (
                <span className="font-pixel text-[10px] leading-[1.2] tracking-[0.04em] text-[var(--accent-lamp)]">
                  {activeBubble.kicker}
                </span>
              ) : (
                <span aria-hidden="true" />
              )}
              <button
                type="button"
                onClick={dismissActiveBubble}
                aria-label="Dismiss message"
                className="inline-flex h-[18px] w-[18px] shrink-0 items-center justify-center rounded-[2px] text-[var(--ink-muted)] transition-colors duration-100 hover:bg-[var(--bg-elevated)] hover:text-[var(--ink-primary)] focus-visible:outline-2 focus-visible:outline-[var(--border-focus)]"
              >
                <X size={12} strokeWidth={2} aria-hidden="true" />
              </button>
            </div>

            <p className="mt-1 text-[12.5px] leading-[1.4] text-[var(--ink-primary)]">
              {activeBubble.text}
            </p>

            {activeBubble.action ? (
              <div className="mt-2 flex items-center gap-2">
                <button
                  type="button"
                  onClick={handleBubbleAction}
                  className="inline-flex h-6 items-center rounded-[3px] bg-[var(--accent-lamp)] px-2 text-[11.5px] font-semibold whitespace-nowrap text-[var(--ink-on-lamp)] transition-colors duration-100 hover:bg-[var(--accent-lamp-hover)] active:scale-[0.97]"
                >
                  {activeBubble.action.label}
                </button>
                <button
                  type="button"
                  onClick={dismissActiveBubble}
                  className="inline-flex h-6 items-center px-1 text-[11.5px] font-medium text-[var(--ink-muted)] transition-colors duration-100 hover:text-[var(--ink-primary)]"
                >
                  Later
                </button>
              </div>
            ) : null}
          </div>
        </div>
      ) : null}

      {/* Persian Mochi Compact Sprite Stage (single-rAF transform; pinned via outer mochi-overlay-layer) */}
      <div
        ref={stageRef}
        className="pointer-events-none fixed left-0 bottom-[var(--mochi-ground-y)] will-change-transform"
        style={{
          width: `${metrics.mochiCssPx}px`,
          height: `${metrics.mochiCssPx}px`,
        }}
      >
        {/* Integrated ground contact shadow */}
        <div
          ref={shadowRef}
          aria-hidden="true"
          className="pointer-events-none absolute bottom-0 left-1/2"
          style={{
            width: `${Math.round(metrics.mochiCssPx * 0.62)}px`,
            height: '2px',
            backgroundColor: 'rgba(0, 0, 0, 0.72)',
            boxShadow:
              '-1px 0 0 rgba(0, 0, 0, 0.32), 1px 0 0 rgba(0, 0, 0, 0.32)',
            transform: 'translate3d(-50%, 0, 0)',
          }}
        />

        {/* Sibling 16x16 floating FX canvas anchored cleanly above Mochi's crown */}
        <canvas
          ref={fxCanvasRef}
          width={metrics.fxBackingPx}
          height={metrics.fxBackingPx}
          aria-hidden="true"
          className="pixel-art pointer-events-none absolute top-0 left-0 block will-change-transform"
          style={{
            width: `${metrics.fxCssPx}px`,
            height: `${metrics.fxCssPx}px`,
          }}
        />

        {/* Clickable peripheral proactive cue hitbox over head headroom */}
        {activeNudge ? (
          <button
            type="button"
            onClick={handleNudgeClick}
            aria-label={activeNudge.tooltip}
            className="pointer-events-auto absolute -top-5 left-1/2 h-9 w-9 -translate-x-1/2 cursor-pointer rounded-full focus-visible:outline-2 focus-visible:outline-[var(--border-focus)]"
          />
        ) : null}

        {/* Crisp DPR-integer-scaled 32x32 Persian Mochi canvas */}
        <canvas
          ref={canvasRef}
          width={metrics.mochiBackingPx}
          height={metrics.mochiBackingPx}
          className="pixel-art pointer-events-none absolute left-0 block"
          style={{
            bottom: `${-mochiGroundOffsetPx}px`,
            width: `${metrics.mochiCssPx}px`,
            height: `${metrics.mochiCssPx}px`,
          }}
        />

        {/* Tight interactive body hit-box wrapped in @base-ui/react ContextMenu */}
        <AppContextMenu
          entries={contextEntries}
          isCard
          showCoarseButton={false}
          className="pointer-events-auto absolute bottom-0 left-1/2 -translate-x-1/2"
        >
          <div
            role="button"
            tabIndex={0}
            aria-label="Mochi desk companion"
            data-mochi-hitbox="true"
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerUp}
            onPointerCancel={handlePointerCancel}
            onPointerLeave={handlePointerLeave}
            onAuxClick={handleAuxClick}
            onKeyDown={(event) => {
              if (event.key === 'Enter' || event.key === ' ') {
                event.preventDefault();
                workspaceBus.emit('mochi:toggle-chat', { source: 'pet' });
              }
            }}
            style={{
              width: `${Math.round(metrics.mochiCssPx * 0.84)}px`,
              height: `${Math.round(metrics.mochiCssPx * 0.88)}px`,
              cursor: isDragging ? 'grabbing' : 'pointer',
            }}
            className="rounded-md focus-visible:outline-2 focus-visible:outline-[var(--border-focus)]"
          />
        </AppContextMenu>
      </div>
    </div>
  );
}
