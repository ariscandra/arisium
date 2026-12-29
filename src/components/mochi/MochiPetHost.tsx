'use client';

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
} from 'react';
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
  Sparkles,
} from 'lucide-react';
import {
  AppContextMenu,
  type ContextMenuEntry,
} from '@/components/ui/ContextMenu';
import { db } from '@/lib/db/dexie';
import { mutateLocal } from '@/lib/db/mutations';
import { STARTER_SEED_EPOCH } from '@/lib/db/seed';
import { formatShortcut, useIsMac } from '@/lib/hooks/use-hotkey';
import { workspaceBus } from '@/lib/mochi/events';
import {
  MochiPetEngine,
  getAdaptiveTickMs,
  type ProactiveNudge,
} from '@/lib/mochi/pet-engine';
import {
  MOCHI_ANIMS,
  MOCHI_ATLAS,
  MOCHI_FX,
  type MochiFxKey,
} from '@/lib/mochi/sprite-manifest';
import { DEFAULT_READER_PREFS, type MochiState } from '@/lib/types';

const LEDGE_GROUND_BOTTOM_PX = 43; // 52px desk ledge; paws rest on top bevel
const DRAG_HYSTERESIS_PX = 10;
const STUDY_NUDGE_COOLDOWN_MS = 15 * 60 * 1000; // 15 minutes
const NUDGE_AUTO_FADE_MS = 18_000; // 18 seconds
const NOTE_TYPING_PAUSE_MS = 20_000; // 20 seconds

function getDefaultMochiState(now: number): MochiState {
  return {
    id: 'singleton',
    energy: 80,
    boredom: 30,
    affection: 50,
    lastTickAt: now,
    lastFedAt: null,
    posXRatio: 0.55,
    activityLevel: 'normal',
    stayHere: false,
    sfxEnabled: false,
    proactiveNudgesEnabled: true,
    showAmbientGreetings: true,
    readerPrefs: { ...DEFAULT_READER_PREFS },
    createdAt: now,
    updatedAt: now,
    deletedAt: null,
  };
}

function getScaleForViewport(width: number): number {
  return width < 1024 ? 1 : MOCHI_ATLAS.scale;
}

export function MochiPetHost() {
  const pathname = usePathname();
  const router = useRouter();
  const isMac = useIsMac();

  const mochiState = useLiveQuery(() => db.mochiState.get('singleton'), []);
  const calendarMeta = useLiveQuery(() => db._syncMeta.get('calendarStatus'), []);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const spriteImgRef = useRef<HTMLImageElement | null>(null);
  const fxImgRef = useRef<HTMLImageElement | null>(null);
  const engineRef = useRef<MochiPetEngine | null>(null);
  const hydratedFromDbRef = useRef(false);
  const prevPathnameRef = useRef<string>(pathname);

  const ensureEngine = useCallback((): MochiPetEngine => {
    if (engineRef.current === null) {
      const initialVw = typeof window === 'undefined' ? 1280 : window.innerWidth;
      engineRef.current = new MochiPetEngine({
        config: {
          viewportWidth: initialVw,
          scale: getScaleForViewport(initialVw),
        },
      });
    }
    return engineRef.current;
  }, []);

  // Zero-rerender visual state refs for crisp 30fps canvas loop
  const gazeOffsetRef = useRef({ x: 0, y: 0, targetX: 0, targetY: 0 });
  const hiddenAtRef = useRef<number | null>(null);
  const lastCursorRef = useRef({ x: 0, y: 0, t: 0 });
  const lastKeydownAtRef = useRef<number>(0);

  // Pointer drag & stroke state
  const pointerDownRef = useRef<{
    pointerId: number;
    button: number;
    startX: number;
    startY: number;
    lastX: number;
    lastY: number;
    dragging: boolean;
  } | null>(null);
  const lastHoverStrokeRef = useRef<{ x: number; y: number } | null>(null);

  // Proactive nudge rate-limit state (100% local deterministic)
  const lastStudyNudgeAtRef = useRef<number>(0);
  const nudgedNoteIdsRef = useRef<Set<string>>(new Set());
  const deskDueCheckDoneRef = useRef<boolean>(false);
  const mealtimeNudgedHourRef = useRef<number | null>(null);

  // Minimal reactive UI state for DOM positioning, context menu, and floating cues
  const [scale, setScale] = useState<number>(() =>
    typeof window === 'undefined' ? 2 : getScaleForViewport(window.innerWidth),
  );
  const [pos, setPos] = useState({ x: 480, liftY: 0 });
  const [isSleeping, setIsSleeping] = useState(false);
  const [chatOpen, setChatOpen] = useState(false);
  const [bubbleText, setBubbleText] = useState<string | null>(null);
  const [bubbleAction, setBubbleAction] = useState<'board' | 'chat' | null>(null);
  const [activeNudge, setActiveNudge] = useState<ProactiveNudge | null>(null);
  const [droppedTreatX, setDroppedTreatX] = useState<number | null>(null);
  const [isDragging, setIsDragging] = useState(false);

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

  // Preload both pixel sprite sheets once
  useEffect(() => {
    const spriteImg = new Image();
    spriteImg.decoding = 'async';
    spriteImg.src = MOCHI_ATLAS.src;
    spriteImgRef.current = spriteImg;

    const fxImg = new Image();
    fxImg.decoding = 'async';
    fxImg.src = MOCHI_ATLAS.fxSrc;
    fxImgRef.current = fxImg;
  }, []);

  // Hydrate initial state + react to live mochiState changes from Settings / Dexie
  useEffect(() => {
    if (!mochiState) return;
    const engine = ensureEngine();

    engine.updateConfig({
      stayHere: mochiState.stayHere,
      activityLevel: mochiState.activityLevel,
      sfxEnabled: mochiState.sfxEnabled,
      proactiveNudgesEnabled: mochiState.proactiveNudgesEnabled,
      showAmbientGreetings: mochiState.showAmbientGreetings,
    });

    if (!mochiState.proactiveNudgesEnabled && engine.nudge) {
      engine.setProactiveNudge(null);
      workspaceBus.emit('mochi:nudge-state', { active: false });
    }

    if (!hydratedFromDbRef.current) {
      hydratedFromDbRef.current = true;
      const vw = typeof window !== 'undefined' ? window.innerWidth : 1280;
      const [minX, maxX] = engine.getRunwayBounds();
      const restoredX = Math.max(
        minX,
        Math.min(maxX, Math.round(mochiState.posXRatio * vw)),
      );
      engine.x = restoredX;
      engine.needs = {
        energy: mochiState.energy,
        boredom: mochiState.boredom,
        affection: mochiState.affection,
      };

      // Only trigger elapsed-time RestoreNeeds if lastTickAt is a real session timestamp
      if (mochiState.lastTickAt > STARTER_SEED_EPOCH + 1000) {
        const elapsed = Date.now() - mochiState.lastTickAt;
        engine.restoreNeeds(elapsed);
      }
      engine.publishPositionIfNeeded(workspaceBus, true);
    }
  }, [ensureEngine, mochiState]);

  // Sync calendar reconnect status from _syncMeta
  useEffect(() => {
    const engine = ensureEngine();
    const needsReconnect = calendarMeta?.value === 'reconnect_needed';
    engine.calendarNeedsReconnect = needsReconnect;
    if (needsReconnect) {
      workspaceBus.emit('calendar:reconnect_needed', { needsReconnect: true });
    }
  }, [calendarMeta, ensureEngine]);

  // Emit route:changed when workspace pathname changes
  useEffect(() => {
    if (prevPathnameRef.current !== pathname) {
      const from = prevPathnameRef.current;
      prevPathnameRef.current = pathname;
      workspaceBus.emit('route:changed', { from, to: pathname });
    }
  }, [pathname]);

  // Subscribe to workspaceBus events + media queries + window resize + visibilitychange
  useEffect(() => {
    const engine = ensureEngine();
    const detachBus = engine.attachWorkspaceBus(workspaceBus);

    const unsubChatState = workspaceBus.on('mochi:chat-state', ({ open }) => {
      setChatOpen(open);
    });

    const unsubFeed = workspaceBus.on('mochi:feed-treat', () => {
      const now = Date.now();
      void mutateLocal('mochiState', 'singleton', (prev, ts) => ({
        ...(prev ?? getDefaultMochiState(ts)),
        lastFedAt: now,
        updatedAt: ts,
      })).catch(() => {});
    });

    const unsubImport = workspaceBus.on('doc:imported', ({ isMessyPlaintext }) => {
      const now = Date.now();
      if (
        isMessyPlaintext &&
        engine.config.proactiveNudgesEnabled &&
        now - lastStudyNudgeAtRef.current >= STUDY_NUDGE_COOLDOWN_MS
      ) {
        lastStudyNudgeAtRef.current = now;
        showNudge({
          kind: 'sparkle',
          tooltip: 'Tidy this formatting?',
          createdAt: now,
          expiresAt: now + NUDGE_AUTO_FADE_MS,
          action: 'tidy',
        });
      }
    });

    const motionQuery = window.matchMedia('(prefers-reduced-motion: reduce)');
    const applyReducedMotion = () => {
      engine.updateConfig({ reducedMotion: motionQuery.matches });
    };
    applyReducedMotion();
    motionQuery.addEventListener('change', applyReducedMotion);

    const handleResize = () => {
      const nextScale = getScaleForViewport(window.innerWidth);
      setScale(nextScale);
      engine.updateConfig({
        viewportWidth: window.innerWidth,
        scale: nextScale,
      });
      setPos({ x: Math.round(engine.x), liftY: Math.round(engine.liftY) });
    };
    handleResize();
    window.addEventListener('resize', handleResize);

    const handleVisibility = () => {
      if (document.hidden) {
        hiddenAtRef.current = Date.now();
        persistPassiveSnapshot();
      } else if (hiddenAtRef.current !== null) {
        const elapsed = Date.now() - hiddenAtRef.current;
        hiddenAtRef.current = null;
        const result = engine.restoreNeeds(elapsed);
        if (result.welcomeBack && result.greeting && engine.config.showAmbientGreetings) {
          setBubbleText(result.greeting);
          setBubbleAction('chat');
        }
      }
    };
    document.addEventListener('visibilitychange', handleVisibility);

    // Passive user activity tracking (keydown/pointerdown resets 5-min idle timer)
    const handleKeydown = () => {
      const now = Date.now();
      lastKeydownAtRef.current = now;
      engine.markUserActivity(now);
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

      // Smooth micro-gaze target toward cursor
      const spriteW = MOCHI_ATLAS.cellW * engine.config.scale;
      const catCenterX = engine.x + spriteW / 2;
      const dx = event.clientX - catCenterX;
      const dy = event.clientY - (window.innerHeight - 108);
      const dist = Math.hypot(dx, dy);
      if (dist < spriteW * 5.5 && !engine.config.reducedMotion) {
        gazeOffsetRef.current.targetX = Math.max(-1.5, Math.min(1.5, dx / 120));
        gazeOffsetRef.current.targetY = Math.max(-1.0, Math.min(1.0, dy / 140));
      } else {
        gazeOffsetRef.current.targetX = 0;
        gazeOffsetRef.current.targetY = 0;
      }
    };

    window.addEventListener('keydown', handleKeydown, { passive: true });
    window.addEventListener('pointerdown', handleWindowPointerDown, {
      passive: true,
    });
    window.addEventListener('pointermove', handleWindowPointerMove, {
      passive: true,
    });
    window.addEventListener('beforeunload', persistPassiveSnapshot);

    const persistTimer = window.setInterval(persistPassiveSnapshot, 45_000);

    return () => {
      detachBus();
      unsubChatState();
      unsubFeed();
      unsubImport();
      motionQuery.removeEventListener('change', applyReducedMotion);
      window.removeEventListener('resize', handleResize);
      document.removeEventListener('visibilitychange', handleVisibility);
      window.removeEventListener('keydown', handleKeydown);
      window.removeEventListener('pointerdown', handleWindowPointerDown);
      window.removeEventListener('pointermove', handleWindowPointerMove);
      window.removeEventListener('beforeunload', persistPassiveSnapshot);
      window.clearInterval(persistTimer);
    };
  }, [ensureEngine, persistPassiveSnapshot, showNudge]);

  // Deterministic proactive cues (0 LLM calls):
  // 1. First Desk arrival with tasks due today
  // 2. Learning note (>=250 words) after 20s typing pause -> lightbulb nudge
  // 3. Mealtime (08:00 / 19:00) fish icon if not fed recently
  useEffect(() => {
    const checkDeterministicCues = async () => {
      const engine = ensureEngine();
      const now = Date.now();
      if (!engine.config.proactiveNudgesEnabled) return;

      // Desk arrival tasks due today (once per session)
      if (pathname === '/' && !deskDueCheckDoneRef.current) {
        deskDueCheckDoneRef.current = true;
        const startOfToday = new Date();
        startOfToday.setHours(0, 0, 0, 0);
        const endOfToday = new Date();
        endOfToday.setHours(23, 59, 59, 999);
        const dueTasks = await db.tasks
          .filter(
            (t) =>
              t.deletedAt === null &&
              t.columnId !== 'done' &&
              t.dueAt !== null &&
              t.dueAt >= startOfToday.getTime() &&
              t.dueAt <= endOfToday.getTime(),
          )
          .count();
        if (dueTasks > 0 && engine.config.showAmbientGreetings) {
          const text =
            dueTasks === 1
              ? '1 task due today. Click to review.'
              : `${dueTasks} tasks due today. Click to review.`;
          engine.bubble = { text, untilMs: now + 4200 };
          setBubbleText(text);
          setBubbleAction('board');
        }
      }

      // Learning note brainstorm offer (>=250 words, >=20s pause, 15m cooldown, 1 per note/session)
      if (pathname.startsWith('/notes/') && pathname !== '/notes') {
        const noteId = pathname.slice('/notes/'.length).split('/')[0];
        if (
          noteId &&
          !nudgedNoteIdsRef.current.has(noteId) &&
          now - lastStudyNudgeAtRef.current >= STUDY_NUDGE_COOLDOWN_MS &&
          now - lastKeydownAtRef.current >= NOTE_TYPING_PAUSE_MS
        ) {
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
            return;
          }
        }
      }

      // Mealtime fish pet flavor (08:00 or 19:00 local window)
      const hour = new Date(now).getHours();
      if (
        (hour === 8 || hour === 19) &&
        mealtimeNudgedHourRef.current !== hour &&
        !engine.nudge
      ) {
        const lastFed = mochiState?.lastFedAt ?? 0;
        if (now - lastFed > 3 * 60 * 60 * 1000) {
          mealtimeNudgedHourRef.current = hour;
          showNudge({
            kind: 'fish',
            tooltip: 'Drop a treat for Mochi',
            createdAt: now,
            expiresAt: now + NUDGE_AUTO_FADE_MS,
            action: 'treat',
          });
        }
      }
    };

    const timer = window.setInterval(() => {
      void checkDeterministicCues();
    }, 5000);
    void checkDeterministicCues();

    return () => window.clearInterval(timer);
  }, [ensureEngine, pathname, mochiState?.lastFedAt, showNudge]);

  // Adaptive tick + crisp integer-scaled canvas renderer
  useEffect(() => {
    const engine = ensureEngine();
    let rafId = 0;
    let lastFrameTime = performance.now();
    let accumulator = 0;
    let lastDomX = Math.round(engine.x);
    let lastDomLift = Math.round(engine.liftY);
    let lastSleep = engine.anim === 'CURL_SLEEP';
    let lastBubble: string | null = null;
    let lastTreatX: number | null = null;
    let lastNudgePresent = false;

    const drawFrame = (nowPerf: number) => {
      const canvas = canvasRef.current;
      const spriteImg = spriteImgRef.current;
      if (!canvas || !spriteImg || !spriteImg.complete || spriteImg.naturalWidth === 0) {
        return;
      }

      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      const s = engine.config.scale;
      const cw = MOCHI_ATLAS.cellW * s;
      const ch = MOCHI_ATLAS.cellH * s;
      if (canvas.width !== cw || canvas.height !== ch) {
        canvas.width = cw;
        canvas.height = ch;
      }

      ctx.clearRect(0, 0, cw, ch);
      ctx.imageSmoothingEnabled = false;

      // Subtle 0.16 lerp gaze shift during calm upright poses (disabled under reducedMotion)
      const gaze = gazeOffsetRef.current;
      gaze.x += (gaze.targetX - gaze.x) * 0.16;
      gaze.y += (gaze.targetY - gaze.y) * 0.16;
      const canGaze =
        !engine.config.reducedMotion &&
        (engine.anim === 'IDLE_SIT' ||
          engine.anim === 'CURIOUS_LOOK' ||
          engine.anim === 'ATTENTIVE_CHAT');
      const gx = canGaze ? Math.round(gaze.x) : 0;

      const def = MOCHI_ANIMS[engine.anim];
      const logicalFrame = def.reverse
        ? def.frames - 1 - engine.frameIndex
        : engine.frameIndex;
      const srcCol = def.startCol + Math.max(0, Math.min(def.frames - 1, logicalFrame));
      const sx = srcCol * MOCHI_ATLAS.cellW;
      const sy = def.row * MOCHI_ATLAS.cellH;

      ctx.save();
      if (engine.dir === -1) {
        ctx.translate(cw, 0);
        ctx.scale(-1, 1);
      }
      ctx.drawImage(
        spriteImg,
        sx,
        sy,
        MOCHI_ATLAS.cellW,
        MOCHI_ATLAS.cellH,
        gx * (engine.dir === -1 ? -1 : 1),
        0,
        cw,
        ch,
      );
      ctx.restore();

      // Head-anchored floating FX sprite (from mochi-fx.png)
      const fxImg = fxImgRef.current;
      const anchor = engine.getCurrentAnchor();
      const fxKey: MochiFxKey | null = engine.nudge
        ? (engine.nudge.kind as MochiFxKey)
        : engine.fx
          ? engine.fx.key
          : null;

      if (
        fxKey &&
        fxImg &&
        fxImg.complete &&
        fxImg.naturalWidth > 0 &&
        (anchor.upright || fxKey === 'heart')
      ) {
        const fxDef = MOCHI_FX[fxKey];
        const fxFrame =
          Math.floor(nowPerf / fxDef.frameMs) % Math.max(1, fxDef.frames);
        const fxSx = (fxDef.startCol + fxFrame) * MOCHI_ATLAS.fxCellSize;
        const fxSy = fxDef.row * MOCHI_ATLAS.fxCellSize;

        const anchorX =
          engine.dir === -1 ? MOCHI_ATLAS.cellW - anchor.x : anchor.x;
        const bob =
          engine.config.reducedMotion
            ? 0
            : Math.round(Math.sin(nowPerf / 320) * 1.5);
        const drawSize = MOCHI_ATLAS.fxCellSize * s;
        const dx = Math.round(anchorX * s - drawSize / 2);
        const dy = Math.max(
          0,
          Math.round((anchor.y - MOCHI_ATLAS.fxCellSize + 2) * s + bob * s),
        );

        ctx.drawImage(
          fxImg,
          fxSx,
          fxSy,
          MOCHI_ATLAS.fxCellSize,
          MOCHI_ATLAS.fxCellSize,
          dx,
          dy,
          drawSize,
          drawSize,
        );
      }
    };

    const loop = (nowPerf: number) => {
      rafId = window.requestAnimationFrame(loop);
      const dt = Math.min(250, Math.max(0, nowPerf - lastFrameTime));
      lastFrameTime = nowPerf;

      const tickCadence = getAdaptiveTickMs(engine.anim, document.hidden);
      accumulator += dt;

      if (accumulator >= tickCadence) {
        const step = accumulator;
        accumulator = 0;

        if (!document.hidden) {
          engine.tick(step, Date.now());
          engine.publishPositionIfNeeded(workspaceBus);

          const nextX = Math.round(engine.x);
          const nextLift = Math.round(engine.liftY);
          if (nextX !== lastDomX || nextLift !== lastDomLift) {
            lastDomX = nextX;
            lastDomLift = nextLift;
            setPos({ x: nextX, liftY: nextLift });
          }

          const sleepingNow = engine.anim === 'CURL_SLEEP';
          if (sleepingNow !== lastSleep) {
            lastSleep = sleepingNow;
            setIsSleeping(sleepingNow);
          }

          const nextBubble = engine.bubble?.text ?? null;
          if (nextBubble !== lastBubble) {
            lastBubble = nextBubble;
            setBubbleText(nextBubble);
            if (!nextBubble) setBubbleAction(null);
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
        drawFrame(nowPerf);
      }
    };

    rafId = window.requestAnimationFrame(loop);
    return () => window.cancelAnimationFrame(rafId);
  }, [ensureEngine, showNudge]);

  // Pointer handlers on Mochi's tight hit-box
  const handlePointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    // Middle-click drops a pixel treat onto the walnut ledge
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
      lastX: event.clientX,
      lastY: event.clientY,
      dragging: false,
    };
  };

  const handlePointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const engine = engineRef.current;
    if (!engine) return;
    const down = pointerDownRef.current;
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
        const spriteW = MOCHI_ATLAS.cellW * engine.config.scale;
        const ledgeGroundClientY = window.innerHeight - LEDGE_GROUND_BOTTOM_PX;
        engine.startHold(
          event.clientX - spriteW / 2,
          Math.max(0, ledgeGroundClientY - event.clientY - 24),
        );
      }

      if (down.dragging) {
        const spriteW = MOCHI_ATLAS.cellW * engine.config.scale;
        const ledgeGroundClientY = window.innerHeight - LEDGE_GROUND_BOTTOM_PX;
        engine.moveHold(
          event.clientX - spriteW / 2,
          Math.max(0, ledgeGroundClientY - event.clientY - 24),
        );
        setPos({ x: Math.round(engine.x), liftY: Math.round(engine.liftY) });
      }

      down.lastX = event.clientX;
      down.lastY = event.clientY;
      return;
    }

    // Hover back-and-forth stroke petting (zero button held)
    const prev = lastHoverStrokeRef.current;
    if (prev) {
      const dx = event.clientX - prev.x;
      const dy = event.clientY - prev.y;
      engine.onStroke(dx, dy, engine.config.scale);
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

    // Single-click: 0ms instant disambiguation -> toggle Mochi chat drawer!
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

  const handleBubbleClick = () => {
    const action = bubbleAction;
    engineRef.current?.clearBubble();
    setBubbleText(null);
    setBubbleAction(null);
    if (action === 'board') {
      router.push('/board');
    } else {
      workspaceBus.emit('mochi:toggle-chat', { source: 'nudge' });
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
    const currentlyQuiet = !(mochiState?.proactiveNudgesEnabled ?? true);
    const nextProactive = currentlyQuiet;
    engineRef.current?.updateConfig({
      proactiveNudgesEnabled: nextProactive,
    });
    if (!nextProactive) showNudge(null);
    await mutateLocal('mochiState', 'singleton', (prev, now) => ({
      ...(prev ?? getDefaultMochiState(now)),
      proactiveNudgesEnabled: nextProactive,
      updatedAt: now,
    }));
  }, [mochiState?.proactiveNudgesEnabled, showNudge]);

  // §7.7 Mochi Right-Click Context Menu
  const contextEntries = useMemo<ContextMenuEntry[]>(() => {
    const isNoteEditor = pathname.startsWith('/notes/') && pathname !== '/notes';
    const isReader = pathname.startsWith('/library/') && pathname !== '/library';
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
        label: chatOpen ? 'Close chat' : 'Open chat',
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
          workspaceBus.emit('mochi:feed-treat', { source: 'context-menu' });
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
        label: isSleeping ? 'Wake up' : 'Nap',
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
    handleBellyRub,
    handleToggleStay,
    handleToggleNap,
    handleToggleQuietMode,
  ]);

  const spriteW = MOCHI_ATLAS.cellW * scale;
  const spriteH = MOCHI_ATLAS.cellH * scale;
  // Grounded contact shadow scales down during jump/fall arcs and hides when held high
  const shadowHidden = pos.liftY > 48;
  const shadowScale = Math.max(0.62, 1 - pos.liftY / 110);
  const canvasBottomPx =
    LEDGE_GROUND_BOTTOM_PX - (MOCHI_ATLAS.cellH - MOCHI_ATLAS.groundBaselineY) * scale;

  const calendarReconnectNeeded = calendarMeta?.value === 'reconnect_needed';
  const hitBoxTitle = calendarReconnectNeeded
    ? 'Mochi · Google Calendar needs reconnect'
    : 'Mochi · Click to chat, stroke to pet, right-click for menu';

  const treatSpriteW = MOCHI_ATLAS.fxCellSize * scale;
  const treatDef = MOCHI_FX.dropped_treat;

  return (
    <div
      className="mochi-host pointer-events-none fixed inset-0 z-[var(--z-mochi)] select-none"
      aria-live="off"
    >
      {/* Dropped pixel treat resting on the walnut bevel */}
      {droppedTreatX !== null ? (
        <div
          aria-hidden="true"
          className="pixel-art pointer-events-none fixed"
          style={{
            left: `${droppedTreatX + Math.round(spriteW * 0.35)}px`,
            bottom: `${LEDGE_GROUND_BOTTOM_PX - 2}px`,
            width: `${treatSpriteW}px`,
            height: `${treatSpriteW}px`,
            backgroundImage: `url(${MOCHI_ATLAS.fxSrc})`,
            backgroundSize: `${MOCHI_ATLAS.fxWidth * scale}px ${MOCHI_ATLAS.fxHeight * scale}px`,
            backgroundPosition: `-${treatDef.startCol * treatSpriteW}px -${treatDef.row * treatSpriteW}px`,
            backgroundRepeat: 'no-repeat',
          }}
        />
      ) : null}

      {/* Flat grounded contact shadow on smoked walnut bevel */}
      <div
        aria-hidden="true"
        className="pointer-events-none fixed rounded-full"
        style={{
          left: `${pos.x + Math.round(spriteW / 2)}px`,
          bottom: `${LEDGE_GROUND_BOTTOM_PX}px`,
          width: `${Math.round(42 * (scale / 2))}px`,
          height: `${Math.max(3, Math.round(4 * (scale / 2)))}px`,
          backgroundColor: 'rgba(8, 6, 5, 0.45)',
          opacity: shadowHidden ? 0 : 1,
          transform: `translateX(-50%) scale(${shadowScale})`,
          transition: 'opacity 140ms ease',
        }}
      />

      {/* Sprite stage anchored at Mochi's live (x, liftY) coordinate */}
      <div
        className="pointer-events-none fixed"
        style={{
          left: `${pos.x}px`,
          bottom: `${canvasBottomPx + pos.liftY}px`,
          width: `${spriteW}px`,
          height: `${spriteH}px`,
        }}
      >
        {/* Calm ambient speech bubble (welcome back / due today) */}
        {bubbleText ? (
          <button
            type="button"
            onClick={handleBubbleClick}
            className="pointer-events-auto absolute -top-8 left-1/2 -translate-x-1/2 whitespace-nowrap rounded-md border border-[var(--border-warm)] bg-[rgba(29,35,48,0.95)] px-2.5 py-1 text-[12px] font-normal text-[var(--ink-primary)] shadow-[0_8px_20px_rgba(4,7,13,0.45)] transition-colors duration-150 hover:border-[var(--accent-lamp)]"
          >
            {bubbleText}
          </button>
        ) : null}

        {/* Clickable peripheral proactive cue hitbox over head headroom */}
        {activeNudge ? (
          <button
            type="button"
            onClick={handleNudgeClick}
            title={activeNudge.tooltip}
            aria-label={activeNudge.tooltip}
            className="pointer-events-auto absolute top-0 left-1/2 h-9 w-9 -translate-x-1/2 cursor-pointer rounded-full focus-visible:outline-2 focus-visible:outline-[var(--border-focus)]"
          />
        ) : null}

        {/* Crisp integer-scaled pixel canvas */}
        <canvas
          ref={canvasRef}
          width={spriteW}
          height={spriteH}
          className="pixel-art pointer-events-none block"
          style={{
            width: `${spriteW}px`,
            height: `${spriteH}px`,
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
            title={hitBoxTitle}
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
              width: `${Math.round(36 * scale)}px`,
              height: `${Math.round(40 * scale)}px`,
              cursor: isDragging ? 'grabbing' : 'pointer',
            }}
            className="rounded-md focus-visible:outline-2 focus-visible:outline-[var(--border-focus)]"
          />
        </AppContextMenu>
      </div>
    </div>
  );
}
