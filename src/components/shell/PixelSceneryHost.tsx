'use client';

import Image from 'next/image';
import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
} from 'react';
import { usePathname } from 'next/navigation';

const STAGE_W = 320;
const STAGE_H = 180;
const ATLAS_W = 128;
const ATLAS_H = 96;
const FRAME_INTERVAL_MS = 1000 / 12;
const HORIZON_CHECK_INTERVAL_MS = 10 * 60 * 1000;
const SCENE_PRELOAD_SRCS = [
  '/scenes/desk.png',
  '/scenes/library.png',
  '/scenes/notes.png',
  '/scenes/board.png',
  '/scenes/settings.png',
  '/scenes/props-fx.png',
] as const;

type SceneKey = 'desk' | 'library' | 'notes' | 'board' | 'settings' | 'login';
type HorizonTone = 'midnight' | 'dawn' | 'dusk';

const SCENE_ORDER: Record<SceneKey, number> = {
  login: -1,
  desk: 0,
  library: 1,
  notes: 2,
  board: 3,
  settings: 4,
};

interface ShootingStarState {
  active: boolean;
  startX: number;
  startY: number;
  dx: 1 | -1;
  frame: number;
  nextAtTick: number;
}

interface PropPlacement {
  id: string;
  destX: number;
  destY: number;
  srcX: number;
  srcY: number;
  w: number;
  h: number;
  frames: 2 | 3 | 4;
  duration: string;
}

const SCENE_PROPS: Record<SceneKey, readonly PropPlacement[]> = {
  desk: [
    {
      id: 'desk-steam',
      destX: 258,
      destY: 126,
      srcX: 64,
      srcY: 32,
      w: 16,
      h: 16,
      frames: 4,
      duration: '1.6s',
    },
    {
      id: 'desk-lamp',
      destX: 264,
      destY: 82,
      srcX: 0,
      srcY: 0,
      w: 32,
      h: 32,
      frames: 3,
      duration: '2.4s',
    },
    {
      id: 'desk-splash',
      destX: 242,
      destY: 70,
      srcX: 64,
      srcY: 48,
      w: 16,
      h: 8,
      frames: 2,
      duration: '0.9s',
    },
  ],
  library: [
    {
      id: 'library-lantern',
      destX: 52,
      destY: 22,
      srcX: 0,
      srcY: 32,
      w: 16,
      h: 24,
      frames: 4,
      duration: '2.0s',
    },
  ],
  notes: [
    {
      id: 'notes-lamp',
      destX: 16,
      destY: 88,
      srcX: 0,
      srcY: 0,
      w: 32,
      h: 32,
      frames: 3,
      duration: '2.4s',
    },
  ],
  board: [
    {
      id: 'board-lights-left',
      destX: 18,
      destY: 28,
      srcX: 0,
      srcY: 56,
      w: 32,
      h: 16,
      frames: 4,
      duration: '2.8s',
    },
    {
      id: 'board-lights-right',
      destX: 270,
      destY: 28,
      srcX: 0,
      srcY: 56,
      w: 32,
      h: 16,
      frames: 4,
      duration: '2.8s',
    },
  ],
  settings: [
    {
      id: 'settings-led',
      destX: 18,
      destY: 96,
      srcX: 0,
      srcY: 72,
      w: 16,
      h: 16,
      frames: 4,
      duration: '3.2s',
    },
    {
      id: 'settings-scope',
      destX: 18,
      destY: 118,
      srcX: 96,
      srcY: 48,
      w: 16,
      h: 8,
      frames: 2,
      duration: '1.8s',
    },
  ],
  login: [
    {
      id: 'login-lantern',
      destX: 42,
      destY: 38,
      srcX: 0,
      srcY: 32,
      w: 16,
      h: 24,
      frames: 4,
      duration: '2.0s',
    },
  ],
};

function mapPathnameToScene(pathname: string): SceneKey {
  if (pathname === '/') return 'desk';
  if (pathname.startsWith('/library')) return 'library';
  if (pathname.startsWith('/notes')) return 'notes';
  if (pathname.startsWith('/board')) return 'board';
  if (pathname.startsWith('/settings')) return 'settings';
  return 'login';
}

// 2x2 Bayer threshold matrix normalized to 0..3
const BAYER_2X2 = [
  [0, 2],
  [3, 1],
] as const;

interface StarDef {
  x: number;
  y: number;
  phase: number;
  hero: boolean;
  tone: 0 | 1 | 2;
}

interface RainDrop {
  x: number;
  y: number;
  bright: boolean;
}

function createRng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 0xffffffff;
  };
}

function buildStars(): StarDef[] {
  const rng = createRng(0x51a7f01);
  const stars: StarDef[] = [];
  const moonCx = 254;
  const moonCy = 26;

  let attempts = 0;
  while (stars.length < 28 && attempts < 400) {
    attempts++;
    const x = 4 + Math.floor(rng() * (STAGE_W - 8));
    const y = 6 + Math.floor(rng() * 119);
    const dx = x - moonCx;
    const dy = y - moonCy;
    if (dx * dx + dy * dy < 15 * 15) continue;
    const tooClose = stars.some((st) => Math.abs(st.x - x) < 9 && Math.abs(st.y - y) < 7);
    if (tooClose) continue;
    const idx = stars.length;
    stars.push({
      x,
      y,
      phase: Math.floor(rng() * 18),
      hero: idx < 4,
      tone: (idx % 3) as 0 | 1 | 2,
    });
  }
  return stars;
}

function buildRain(): RainDrop[] {
  const rng = createRng(0x7a12b03);
  const drops: RainDrop[] = [];
  for (let i = 0; i < 24; i++) {
    drops.push({
      x: Math.floor(rng() * STAGE_W),
      y: Math.floor(rng() * STAGE_H),
      bright: i % 3 === 0,
    });
  }
  return drops;
}

const STAR_COLORS = ['#5B698A', '#A8B8D8', '#ECE9E2'] as const;

const HORIZON_PALETTES: Record<
  HorizonTone,
  { mid: string; lower: string; topDitherStart: number }
> = {
  midnight: { mid: '#05070E', lower: '#0A0F1D', topDitherStart: 76 },
  dawn: { mid: '#04060E', lower: '#0B1022', topDitherStart: 72 },
  dusk: { mid: '#06040C', lower: '#120C1F', topDitherStart: 72 },
};

function getHorizonToneForHour(hour: number): HorizonTone {
  if (hour >= 5 && hour <= 7) return 'dawn';
  if (hour >= 18 && hour <= 20) return 'dusk';
  return 'midnight';
}

function buildSkyBackdrop(tone: HorizonTone): HTMLCanvasElement {
  const off = document.createElement('canvas');
  off.width = STAGE_W;
  off.height = STAGE_H;
  const ctx = off.getContext('2d');
  if (!ctx) return off;

  const palette = HORIZON_PALETTES[tone];

  // True OLED zenith (strictly #000000 upper sky & room void)
  ctx.fillStyle = '#000000';
  ctx.fillRect(0, 0, STAGE_W, palette.topDitherStart);

  // 2x2 Bayer-dithered #000000 -> time-of-day lower horizon mid band (3 densities)
  ctx.fillStyle = '#000000';
  ctx.fillRect(0, palette.topDitherStart, STAGE_W, 112 - palette.topDitherStart);
  ctx.fillStyle = palette.mid;
  for (let y = palette.topDitherStart; y <= 111; y++) {
    const progress = (y - palette.topDitherStart) / (112 - palette.topDitherStart);
    const level = progress < 0.34 ? 1 : progress < 0.67 ? 2 : 3;
    const row = BAYER_2X2[y & 1];
    for (let x = 0; x < STAGE_W; x++) {
      if (row[x & 1] < level) {
        ctx.fillRect(x, y, 1, 1);
      }
    }
  }

  // Deep lower horizon band (y = 112..149)
  ctx.fillStyle = palette.mid;
  ctx.fillRect(0, 112, STAGE_W, 38);
  ctx.fillStyle = palette.lower;
  for (let y = 112; y <= 149; y++) {
    const level = y < 121 ? 1 : y < 130 ? 2 : y < 140 ? 3 : 4;
    const row = BAYER_2X2[y & 1];
    for (let x = 0; x < STAGE_W; x++) {
      if (row[x & 1] < level) {
        ctx.fillRect(x, y, 1, 1);
      }
    }
  }

  // Bottom return to pure #000000 OLED (y = 150..179)
  for (let y = 150; y < STAGE_H; y++) {
    ctx.fillStyle = y < 160 ? palette.mid : '#000000';
    ctx.fillRect(0, y, STAGE_W, 1);
    if (y < 160) {
      ctx.fillStyle = palette.lower;
      const row = BAYER_2X2[y & 1];
      const level = y < 155 ? 2 : 1;
      for (let x = 0; x < STAGE_W; x++) {
        if (row[x & 1] < level) ctx.fillRect(x, y, 1, 1);
      }
    }
  }

  // 12x12 crescent moon at (248, 20) with 1-step Bayer halo #151D33
  const mx = 248;
  const my = 20;
  const cx = mx + 5.5;
  const cy = my + 5.5;
  const cutX = mx + 8.6;
  const cutY = my + 4.0;

  ctx.fillStyle = '#151D33';
  for (let dy = -3; dy < 15; dy++) {
    const py = my + dy;
    const row = BAYER_2X2[py & 1];
    for (let dx = -3; dx < 15; dx++) {
      const px = mx + dx;
      const dist = Math.hypot(px - cx, py - cy);
      if (dist > 5.4 && dist <= 8.6 && row[px & 1] === 0) {
        ctx.fillRect(px, py, 1, 1);
      }
    }
  }

  for (let dy = 0; dy < 12; dy++) {
    for (let dx = 0; dx < 12; dx++) {
      const px = mx + dx;
      const py = my + dy;
      const dOuter = Math.hypot(px - cx, py - cy);
      const dCut = Math.hypot(px - cutX, py - cutY);
      if (dOuter <= 5.4 && dCut >= 4.4) {
        ctx.fillStyle = dOuter > 4.2 || dCut < 5.2 ? '#B8C5D8' : '#F4EFE6';
        ctx.fillRect(px, py, 1, 1);
      }
    }
  }

  return off;
}

function drawShootingStar(
  ctx: CanvasRenderingContext2D,
  star: ShootingStarState,
): void {
  if (!star.active || star.frame < 0 || star.frame >= 4) return;
  const headX = star.startX + star.dx * star.frame * 4;
  const headY = star.startY + star.frame * 2;
  const tailLen = star.frame === 0 ? 2 : star.frame === 1 ? 4 : star.frame === 2 ? 5 : 3;

  for (let t = 1; t <= tailLen; t++) {
    const tx = headX - star.dx * t * 2;
    const ty = headY - Math.floor(t / 2);
    if (tx < 0 || tx >= STAGE_W || ty < 8 || ty > 46) continue;
    ctx.fillStyle = t === tailLen ? '#4B749E' : '#8BD0FF';
    ctx.fillRect(tx, ty, 1, 1);
  }

  if (headX >= 0 && headX < STAGE_W && headY >= 8 && headY <= 46) {
    ctx.fillStyle = '#FFFDF7';
    ctx.fillRect(headX, headY, 1, 1);
  }
}

function drawSkyFrame(
  ctx: CanvasRenderingContext2D,
  backdrop: HTMLCanvasElement,
  stars: readonly StarDef[],
  rain: readonly RainDrop[],
  tick: number,
  animateMotion: boolean,
  shootingStar?: ShootingStarState,
): void {
  ctx.drawImage(backdrop, 0, 0);

  // 28 async twinkling pixel stars
  for (let i = 0; i < stars.length; i++) {
    const star = stars[i];
    const cycle = (Math.floor(tick / 6) + star.phase) % 18;
    const state = cycle < 2 ? 2 : cycle < 8 ? 1 : 0;
    const colorIdx = Math.min(2, state === 2 ? 2 : state === 1 ? Math.max(star.tone, 1) : 0);
    ctx.fillStyle = STAR_COLORS[colorIdx];
    ctx.fillRect(star.x, star.y, 1, 1);

    if (star.hero && state === 2) {
      ctx.fillStyle = '#5B698A';
      ctx.fillRect(star.x - 1, star.y, 1, 1);
      ctx.fillRect(star.x + 1, star.y, 1, 1);
      ctx.fillRect(star.x, star.y - 1, 1, 1);
      ctx.fillRect(star.x, star.y + 1, 1, 1);
    }
  }

  // Occasional subtle 4-frame diagonal pixel shooting star (skipped under reduced motion)
  if (animateMotion && shootingStar) {
    drawShootingStar(ctx, shootingStar);
  }

  // 24 subtle diagonal 1x4 pixel rain streaks (-1px X, +2px Y per tick)
  if (animateMotion) {
    for (let i = 0; i < rain.length; i++) {
      const drop = rain[i];
      const baseX = ((drop.x - tick) % STAGE_W + STAGE_W) % STAGE_W;
      const baseY = ((drop.y + tick * 2) % STAGE_H + STAGE_H) % STAGE_H;
      for (let s = 0; s < 4; s++) {
        const px = ((baseX + s * 0.5) | 0) % STAGE_W;
        const py = (baseY - s + STAGE_H) % STAGE_H;
        ctx.fillStyle = s === 0 ? (drop.bright ? '#6E86B8' : '#2B3A5E') : '#2B3A5E';
        ctx.fillRect(px, py, 1, 1);
      }
    }
  }
}

function ScenePropsLayer({ scene }: { scene: SceneKey }) {
  const props = SCENE_PROPS[scene];
  return (
    <>
      {props.map((prop) => {
        const stripW = prop.frames * prop.w;
        const wrapperStyle: CSSProperties = {
          left: `${(prop.destX / STAGE_W) * 100}%`,
          top: `${(prop.destY / STAGE_H) * 100}%`,
          width: `${(prop.w / STAGE_W) * 100}%`,
          height: `${(prop.h / STAGE_H) * 100}%`,
        };
        const stripStyle: CSSProperties = {
          width: `${prop.frames * 100}%`,
          height: '100%',
          animation: `pixel-strip-${prop.frames} ${prop.duration} steps(${prop.frames}) infinite`,
        };
        const imgStyle: CSSProperties = {
          position: 'absolute',
          left: `${-(prop.srcX / stripW) * 100}%`,
          top: `${-(prop.srcY / prop.h) * 100}%`,
          width: `${(ATLAS_W / stripW) * 100}%`,
          height: `${(ATLAS_H / prop.h) * 100}%`,
          maxWidth: 'none',
        };

        return (
          <div
            key={prop.id}
            aria-hidden="true"
            className="pointer-events-none absolute overflow-hidden"
            style={wrapperStyle}
          >
            <div className="pixel-prop-anim relative will-change-transform" style={stripStyle}>
              <Image
                src="/scenes/props-fx.png"
                alt=""
                width={ATLAS_W}
                height={ATLAS_H}
                unoptimized
                draggable={false}
                className="pixel-art select-none"
                style={imgStyle}
              />
            </div>
          </div>
        );
      })}
    </>
  );
}

export function PixelSceneryHost() {
  const pathname = usePathname();
  const scene = mapPathnameToScene(pathname);

  const skyCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const skyAnimRef = useRef<Animation | null>(null);
  const sceneStageRef = useRef<HTMLDivElement | null>(null);
  const incomingLayerRef = useRef<HTMLDivElement | null>(null);
  const outgoingLayerRef = useRef<HTMLDivElement | null>(null);
  const irisRef = useRef<HTMLDivElement | null>(null);
  const irisAnimRef = useRef<Animation | null>(null);
  const prevSceneRef = useRef<SceneKey>(scene);
  const prevIrisSceneRef = useRef<SceneKey>(scene);
  const navDirRef = useRef<1 | -1>(1);
  const clearTimerRef = useRef<number | null>(null);
  const [layers, setLayers] = useState<{ current: SceneKey; outgoing: SceneKey | null }>({
    current: scene,
    outgoing: null,
  });

  useEffect(() => {
    if (prevSceneRef.current === scene) return;
    prevSceneRef.current = scene;

    if (clearTimerRef.current !== null) {
      window.clearTimeout(clearTimerRef.current);
      clearTimerRef.current = null;
    }

    let cancelled = false;
    queueMicrotask(() => {
      if (cancelled) return;
      setLayers((prev) =>
        prev.current === scene ? prev : { current: scene, outgoing: prev.current },
      );
    });

    return () => {
      cancelled = true;
    };
  }, [scene]);

  // Idle-preload real scene PNGs once after mount so first-visit room switches never decode-flash
  useEffect(() => {
    const preload = () => {
      for (const src of SCENE_PRELOAD_SRCS) {
        const img = new window.Image();
        img.decoding = 'async';
        img.src = src;
      }
    };

    if (typeof window.requestIdleCallback === 'function') {
      const idleId = window.requestIdleCallback(preload);
      return () => {
        window.cancelIdleCallback(idleId);
      };
    }

    const timerId = window.setTimeout(preload, 300);
    return () => {
      window.clearTimeout(timerId);
    };
  }, []);

  // Exact fractional-DPI integer scale + --px root variable (zero React re-renders)
  useEffect(() => {
    const updateScale = () => {
      const dpr = window.devicePixelRatio || 1;
      const k = Math.max(
        1,
        Math.ceil(Math.max((window.innerWidth * dpr) / STAGE_W, (window.innerHeight * dpr) / STAGE_H)),
      );
      const cssW = `${(STAGE_W * k) / dpr}px`;
      const cssH = `${(STAGE_H * k) / dpr}px`;
      document.documentElement.style.setProperty(
        '--px',
        `${Math.max(1, Math.round(2 * dpr)) / dpr}px`,
      );
      if (skyCanvasRef.current) {
        skyCanvasRef.current.style.width = cssW;
        skyCanvasRef.current.style.height = cssH;
      }
      if (sceneStageRef.current) {
        sceneStageRef.current.style.width = cssW;
        sceneStageRef.current.style.height = cssH;
      }
    };

    updateScale();
    window.addEventListener('resize', updateScale, { passive: true });
    return () => {
      window.removeEventListener('resize', updateScale);
    };
  }, []);

  // Tier 1 midnight sky canvas loop (12fps, visibility pause, reduced-motion static Frame 0)
  useEffect(() => {
    const canvas = skyCanvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let currentTone = getHorizonToneForHour(new Date().getHours());
    let backdrop = buildSkyBackdrop(currentTone);
    const stars = buildStars();
    const rain = buildRain();
    const starRng = createRng(0x3f18c2d);
    const reducedQuery = window.matchMedia('(prefers-reduced-motion: reduce)');

    const nextShootingDelayTicks = () =>
      Math.round((35 + starRng() * 30) * 12);

    const shootingStar: ShootingStarState = {
      active: false,
      startX: 60,
      startY: 16,
      dx: 1,
      frame: 0,
      nextAtTick: nextShootingDelayTicks(),
    };

    let tick = 0;
    let rafId: number | null = null;
    let lastTime = 0;
    let accumulator = 0;

    const refreshHorizonTone = () => {
      const nextTone = getHorizonToneForHour(new Date().getHours());
      if (nextTone !== currentTone) {
        currentTone = nextTone;
        backdrop = buildSkyBackdrop(currentTone);
        if (reducedQuery.matches) {
          drawSkyFrame(ctx, backdrop, stars, rain, 0, false);
        }
      }
    };

    const advanceShootingStar = (steps: number) => {
      if (shootingStar.active) {
        shootingStar.frame += steps;
        if (shootingStar.frame >= 4) {
          shootingStar.active = false;
          shootingStar.nextAtTick = tick + nextShootingDelayTicks();
        }
      } else if (tick >= shootingStar.nextAtTick) {
        // Upper sky y = 8..46 (startY = 10..38 + max 6px drop = <= 44), clear of moon at x=248
        shootingStar.active = true;
        shootingStar.startX = 28 + Math.floor(starRng() * 184);
        shootingStar.startY = 10 + Math.floor(starRng() * 29);
        shootingStar.dx = starRng() < 0.5 ? 1 : -1;
        shootingStar.frame = 0;
      }
    };

    const stopLoop = () => {
      if (rafId !== null) {
        window.cancelAnimationFrame(rafId);
        rafId = null;
      }
    };

    const frame = (now: number) => {
      if (document.hidden || reducedQuery.matches) {
        rafId = null;
        return;
      }
      if (lastTime === 0) lastTime = now;
      accumulator += now - lastTime;
      lastTime = now;

      if (accumulator >= FRAME_INTERVAL_MS) {
        const steps = Math.min(3, Math.floor(accumulator / FRAME_INTERVAL_MS));
        accumulator -= steps * FRAME_INTERVAL_MS;
        tick += steps;
        advanceShootingStar(steps);
        drawSkyFrame(ctx, backdrop, stars, rain, tick, true, shootingStar);
      }
      rafId = window.requestAnimationFrame(frame);
    };

    const startLoop = () => {
      stopLoop();
      refreshHorizonTone();
      if (reducedQuery.matches) {
        shootingStar.active = false;
        drawSkyFrame(ctx, backdrop, stars, rain, 0, false);
        return;
      }
      drawSkyFrame(ctx, backdrop, stars, rain, tick, true, shootingStar);
      if (!document.hidden) {
        lastTime = 0;
        accumulator = 0;
        rafId = window.requestAnimationFrame(frame);
      }
    };

    startLoop();
    const horizonTimer = window.setInterval(
      refreshHorizonTone,
      HORIZON_CHECK_INTERVAL_MS,
    );
    document.addEventListener('visibilitychange', startLoop);
    reducedQuery.addEventListener('change', startLoop);

    return () => {
      stopLoop();
      window.clearInterval(horizonTimer);
      document.removeEventListener('visibilitychange', startLoop);
      reducedQuery.removeEventListener('change', startLoop);
    };
  }, []);

  // Tier 2 zero-dip GPU crossfade with mid-plane camera zoom + directional parallax:
  // outgoing pulls smoothly forward/past while incoming settles from subtle zoom-in back to 1:1 pixels.
  const { current: currentScene, outgoing: outgoingScene } = layers;
  useLayoutEffect(() => {
    if (!outgoingScene) return;
    const incomingEl = incomingLayerRef.current;
    const outgoingEl = outgoingLayerRef.current;
    const reduced =
      typeof window !== 'undefined' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const dir = navDirRef.current;

    let incomingAnim: Animation | undefined;
    let outgoingAnim: Animation | undefined;
    if (!reduced) {
      if (incomingEl && typeof incomingEl.animate === 'function') {
        incomingAnim = incomingEl.animate(
          [
            {
              opacity: 0,
              transform: `translate3d(${dir * 1.4}%, 0.4%, 0) scale(1.055)`,
            },
            {
              opacity: 1,
              transform: 'translate3d(0, 0, 0) scale(1)',
            },
          ],
          {
            duration: 360,
            easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
            fill: 'none',
          },
        );
      }
      if (outgoingEl && typeof outgoingEl.animate === 'function') {
        outgoingAnim = outgoingEl.animate(
          [
            {
              opacity: 1,
              transform: 'translate3d(0, 0, 0) scale(1)',
            },
            {
              opacity: 0,
              transform: `translate3d(${-dir * 1.4}%, -0.4%, 0) scale(1.055)`,
            },
          ],
          {
            duration: 300,
            easing: 'cubic-bezier(0.4, 0, 1, 1)',
            fill: 'forwards',
          },
        );
      }
    }

    if (clearTimerRef.current !== null) {
      window.clearTimeout(clearTimerRef.current);
    }
    clearTimerRef.current = window.setTimeout(() => {
      clearTimerRef.current = null;
      setLayers((prev) => (prev.outgoing ? { current: prev.current, outgoing: null } : prev));
    }, reduced ? 20 : 380);

    return () => {
      if (clearTimerRef.current !== null) {
        window.clearTimeout(clearTimerRef.current);
        clearTimerRef.current = null;
      }
      incomingAnim?.cancel();
      outgoingAnim?.cancel();
    };
  }, [currentScene, outgoingScene]);

  // Synchronized 3-plane parallax direction (--nav-dir), far sky depth zoom, and cinema feathered iris
  useLayoutEffect(() => {
    if (prevIrisSceneRef.current === scene) return;
    const prevScene = prevIrisSceneRef.current;
    prevIrisSceneRef.current = scene;

    const dir: 1 | -1 = SCENE_ORDER[scene] >= SCENE_ORDER[prevScene] ? 1 : -1;
    navDirRef.current = dir;
    document.documentElement.style.setProperty('--nav-dir', String(dir));

    const irisEl = irisRef.current;
    const skyEl = skyCanvasRef.current;
    const reduced =
      typeof window !== 'undefined' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (reduced) return;

    if (skyEl && typeof skyEl.animate === 'function') {
      skyAnimRef.current?.cancel();
      skyAnimRef.current = skyEl.animate(
        [
          {
            transform: 'translate3d(0, 0, 0) scale(1)',
            offset: 0,
            easing: 'cubic-bezier(0.32, 0, 0.2, 1)',
          },
          {
            transform: `translate3d(${-dir * 0.45}%, -0.2%, 0) scale(1.024)`,
            offset: 0.32,
            easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
          },
          {
            transform: 'translate3d(0, 0, 0) scale(1)',
            offset: 1,
          },
        ],
        {
          duration: 420,
          fill: 'none',
        },
      );
    }

    if (irisEl && typeof irisEl.animate === 'function') {
      irisAnimRef.current?.cancel();
      irisAnimRef.current = irisEl.animate(
        [
          {
            transform: 'translate3d(-50%, -50%, 0) scale(1.22)',
            opacity: 0,
            offset: 0,
            easing: 'cubic-bezier(0.32, 0, 0.2, 1)',
          },
          {
            transform: 'translate3d(-50%, -50%, 0) scale(0.46)',
            opacity: 0.92,
            offset: 0.28,
            easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
          },
          {
            transform: 'translate3d(-50%, -50%, 0) scale(1.32)',
            opacity: 0,
            offset: 1,
          },
        ],
        {
          duration: 460,
          fill: 'none',
        },
      );
    }
  }, [scene]);

  useEffect(() => {
    return () => {
      skyAnimRef.current?.cancel();
      irisAnimRef.current?.cancel();
    };
  }, []);

  const stageStyle: CSSProperties = {
    width: '100vw',
    height: '100dvh',
  };

  return (
    <>
      <div
        aria-hidden="true"
        className="pixel-scenery-layer pointer-events-none fixed inset-0 z-[var(--z-sky)]"
      >
        {/* Tier 1: Persistent OLED Midnight Sky */}
        <div className="pointer-events-none absolute inset-0 z-0 flex items-center justify-center overflow-hidden bg-[var(--bg-room)]">
          <canvas
            ref={skyCanvasRef}
            width={STAGE_W}
            height={STAGE_H}
            className="pixel-art shrink-0 object-cover"
            style={stageStyle}
          />
        </div>

        {/* Tier 2: Per-Route Pixel Room PNG + CSS steps() Props */}
        <div className="pointer-events-none absolute inset-0 z-[1] flex items-center justify-center overflow-hidden">
          <div ref={sceneStageRef} className="relative shrink-0" style={stageStyle}>
            {outgoingScene ? (
              <div
                ref={outgoingLayerRef}
                key={`out-${outgoingScene}`}
                className="absolute inset-0 opacity-100"
              >
                <Image
                  src={`/scenes/${outgoingScene}.png`}
                  alt=""
                  width={STAGE_W}
                  height={STAGE_H}
                  unoptimized
                  draggable={false}
                  className="pixel-art h-full w-full select-none object-cover"
                />
                <ScenePropsLayer scene={outgoingScene} />
              </div>
            ) : null}

            <div
              ref={incomingLayerRef}
              key={`in-${currentScene}`}
              className="absolute inset-0 opacity-100"
            >
              <Image
                src={`/scenes/${currentScene}.png`}
                alt=""
                width={STAGE_W}
                height={STAGE_H}
                unoptimized
                priority
                draggable={false}
                className="pixel-art h-full w-full select-none object-cover"
              />
              <ScenePropsLayer scene={currentScene} />
            </div>
          </div>
        </div>

        {/* Legibility Scrim keeping central content corridor readable */}
        <div className="room-ambient-backdrop" />
      </div>

      {/* Feathered circular cinema vignette iris above room content (z: 15), below chrome/Mochi */}
      <div
        aria-hidden="true"
        className="scene-iris-layer pointer-events-none fixed inset-0 z-[15] overflow-hidden"
      >
        <div ref={irisRef} className="scene-iris-vignette" />
      </div>
    </>
  );
}
