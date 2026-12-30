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

type SceneKey = 'desk' | 'library' | 'notes' | 'board' | 'settings' | 'login';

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

function buildSkyBackdrop(): HTMLCanvasElement {
  const off = document.createElement('canvas');
  off.width = STAGE_W;
  off.height = STAGE_H;
  const ctx = off.getContext('2d');
  if (!ctx) return off;

  // True OLED zenith y = 0..75
  ctx.fillStyle = '#000000';
  ctx.fillRect(0, 0, STAGE_W, 76);

  // 2x2 Bayer-dithered #000000 -> #05070E (y = 76..111, 3 densities: 25%, 50%, 75%)
  ctx.fillStyle = '#000000';
  ctx.fillRect(0, 76, STAGE_W, 36);
  ctx.fillStyle = '#05070E';
  for (let y = 76; y <= 111; y++) {
    const level = y < 88 ? 1 : y < 100 ? 2 : 3;
    const row = BAYER_2X2[y & 1];
    for (let x = 0; x < STAGE_W; x++) {
      if (row[x & 1] < level) {
        ctx.fillRect(x, y, 1, 1);
      }
    }
  }

  // Deep midnight horizon #05070E -> #0A0F1D (y = 112..149)
  ctx.fillStyle = '#05070E';
  ctx.fillRect(0, 112, STAGE_W, 38);
  ctx.fillStyle = '#0A0F1D';
  for (let y = 112; y <= 149; y++) {
    const level = y < 121 ? 1 : y < 130 ? 2 : y < 140 ? 3 : 4;
    const row = BAYER_2X2[y & 1];
    for (let x = 0; x < STAGE_W; x++) {
      if (row[x & 1] < level) {
        ctx.fillRect(x, y, 1, 1);
      }
    }
  }

  // Bottom return #0A0F1D -> #05070E -> #000000 (y = 150..179)
  for (let y = 150; y < STAGE_H; y++) {
    ctx.fillStyle = y < 160 ? '#05070E' : '#000000';
    ctx.fillRect(0, y, STAGE_W, 1);
    if (y < 160) {
      ctx.fillStyle = '#0A0F1D';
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

function drawSkyFrame(
  ctx: CanvasRenderingContext2D,
  backdrop: HTMLCanvasElement,
  stars: readonly StarDef[],
  rain: readonly RainDrop[],
  tick: number,
  animateRain: boolean,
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

  // 24 subtle diagonal 1x4 pixel rain streaks (-1px X, +2px Y per tick)
  if (animateRain) {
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
  const sceneStageRef = useRef<HTMLDivElement | null>(null);
  const incomingLayerRef = useRef<HTMLDivElement | null>(null);
  const [layers, setLayers] = useState<{ current: SceneKey; outgoing: SceneKey | null }>({
    current: scene,
    outgoing: null,
  });

  if (layers.current !== scene) {
    setLayers({ current: scene, outgoing: layers.current });
  }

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

    const backdrop = buildSkyBackdrop();
    const stars = buildStars();
    const rain = buildRain();
    const reducedQuery = window.matchMedia('(prefers-reduced-motion: reduce)');

    let tick = 0;
    let rafId: number | null = null;
    let lastTime = 0;
    let accumulator = 0;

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
        drawSkyFrame(ctx, backdrop, stars, rain, tick, true);
      }
      rafId = window.requestAnimationFrame(frame);
    };

    const startLoop = () => {
      stopLoop();
      if (reducedQuery.matches) {
        drawSkyFrame(ctx, backdrop, stars, rain, 0, false);
        return;
      }
      drawSkyFrame(ctx, backdrop, stars, rain, tick, true);
      if (!document.hidden) {
        lastTime = 0;
        accumulator = 0;
        rafId = window.requestAnimationFrame(frame);
      }
    };

    startLoop();
    document.addEventListener('visibilitychange', startLoop);
    reducedQuery.addEventListener('change', startLoop);

    return () => {
      stopLoop();
      document.removeEventListener('visibilitychange', startLoop);
      reducedQuery.removeEventListener('change', startLoop);
    };
  }, []);

  // Tier 2 240ms ease opacity crossfade on route change
  const { current: currentScene, outgoing: outgoingScene } = layers;
  useLayoutEffect(() => {
    if (!outgoingScene) return;
    const el = incomingLayerRef.current;
    const reduced =
      typeof window !== 'undefined' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    let anim: Animation | undefined;
    if (el && !reduced && typeof el.animate === 'function') {
      anim = el.animate([{ opacity: 0 }, { opacity: 1 }], {
        duration: 240,
        easing: 'ease',
        fill: 'none',
      });
    }

    const timer = window.setTimeout(() => {
      setLayers((prev) => (prev.outgoing ? { current: prev.current, outgoing: null } : prev));
    }, reduced ? 20 : 250);

    return () => {
      window.clearTimeout(timer);
      anim?.cancel();
    };
  }, [currentScene, outgoingScene]);

  const stageStyle: CSSProperties = {
    width: '100vw',
    height: '100dvh',
  };

  return (
    <>
      {/* Tier 1: Persistent OLED Midnight Sky */}
      <div
        aria-hidden="true"
        className="pointer-events-none fixed inset-0 z-[var(--z-sky)] flex items-center justify-center overflow-hidden bg-[var(--bg-room)]"
      >
        <canvas
          ref={skyCanvasRef}
          width={STAGE_W}
          height={STAGE_H}
          className="pixel-art shrink-0 object-cover"
          style={stageStyle}
        />
      </div>

      {/* Tier 2: Per-Route Pixel Room PNG + CSS steps() Props */}
      <div
        aria-hidden="true"
        className="pointer-events-none fixed inset-0 z-[var(--z-scene)] flex items-center justify-center overflow-hidden"
      >
        <div ref={sceneStageRef} className="relative shrink-0" style={stageStyle}>
          {outgoingScene ? (
            <div key={`out-${outgoingScene}`} className="absolute inset-0 opacity-100">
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
      <div aria-hidden="true" className="room-ambient-backdrop" />
    </>
  );
}
