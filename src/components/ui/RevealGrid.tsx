'use client';

import {
  useEffect,
  useRef,
  type HTMLAttributes,
  type ReactNode,
  type RefObject,
} from 'react';

const PROXIMITY_RADIUS = 220;
const PROXIMITY_RADIUS_SQ = PROXIMITY_RADIUS * PROXIMITY_RADIUS;
const CARD_SELECTOR = '[data-reveal-card]';

interface CachedCardRect {
  el: HTMLElement;
  left: number;
  top: number;
  right: number;
  bottom: number;
}

function canUseFluentReveal(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return false;
  }
  const finePointer = window.matchMedia('(hover: hover) and (pointer: fine)').matches;
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  return finePointer && !reducedMotion;
}

export function invalidateRevealGridCache(): void {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new Event('arisium:reveal-invalidate'));
  }
}

export function useFluentRevealGrid(
  containerRef: RefObject<HTMLElement | null>,
) {
  useEffect(() => {
    const container = containerRef.current;
    if (!container || !canUseFluentReveal()) return;

    let cachedRects: CachedCardRect[] = [];
    let cacheDirty = true;
    let rafId: number | null = null;
    let latestX = -9999;
    let latestY = -9999;
    const activeCards = new Set<HTMLElement>();

    const rebuildCache = () => {
      const nodes = container.querySelectorAll<HTMLElement>(CARD_SELECTOR);
      const next: CachedCardRect[] = [];
      for (let i = 0; i < nodes.length; i++) {
        const el = nodes[i];
        const rect = el.getBoundingClientRect();
        next.push({
          el,
          left: rect.left,
          top: rect.top,
          right: rect.right,
          bottom: rect.bottom,
        });
      }
      cachedRects = next;
      cacheDirty = false;
    };

    const clearActive = () => {
      for (const el of activeCards) {
        el.style.setProperty('--reveal-opacity', '0');
      }
      activeCards.clear();
    };

    const flushFrame = () => {
      rafId = null;
      if (cacheDirty) {
        rebuildCache();
      }
      for (let i = 0; i < cachedRects.length; i++) {
        const item = cachedRects[i];
        if (item.el.dataset.revealDragging === 'true') {
          if (activeCards.has(item.el)) {
            item.el.style.setProperty('--reveal-opacity', '0');
            activeCards.delete(item.el);
          }
          continue;
        }

        const dx =
          latestX < item.left
            ? item.left - latestX
            : latestX > item.right
              ? latestX - item.right
              : 0;
        const dy =
          latestY < item.top
            ? item.top - latestY
            : latestY > item.bottom
              ? latestY - item.bottom
              : 0;

        if (dx * dx + dy * dy <= PROXIMITY_RADIUS_SQ) {
          item.el.style.setProperty('--rx', `${Math.round(latestX - item.left)}px`);
          item.el.style.setProperty('--ry', `${Math.round(latestY - item.top)}px`);
          item.el.style.setProperty('--reveal-opacity', '1');
          activeCards.add(item.el);
        } else if (activeCards.has(item.el)) {
          item.el.style.setProperty('--reveal-opacity', '0');
          activeCards.delete(item.el);
        }
      }
    };

    const markDirty = () => {
      cacheDirty = true;
    };

    const handlePointerEnter = () => {
      rebuildCache();
    };

    const handlePointerMove = (event: PointerEvent) => {
      latestX = event.clientX;
      latestY = event.clientY;
      if (rafId === null) {
        rafId = window.requestAnimationFrame(flushFrame);
      }
    };

    const handlePointerLeave = () => {
      if (rafId !== null) {
        window.cancelAnimationFrame(rafId);
        rafId = null;
      }
      clearActive();
    };

    container.addEventListener('pointerenter', handlePointerEnter, { passive: true });
    container.addEventListener('pointermove', handlePointerMove, { passive: true });
    container.addEventListener('pointerleave', handlePointerLeave);
    window.addEventListener('scroll', markDirty, { capture: true, passive: true });
    window.addEventListener('resize', markDirty, { passive: true });
    window.addEventListener('pointerup', markDirty, { passive: true });
    window.addEventListener('arisium:reveal-invalidate', markDirty);

    const resizeObserver =
      typeof ResizeObserver !== 'undefined' ? new ResizeObserver(markDirty) : null;
    resizeObserver?.observe(container);

    const mutationObserver =
      typeof MutationObserver !== 'undefined' ? new MutationObserver(markDirty) : null;
    mutationObserver?.observe(container, { childList: true, subtree: true });

    return () => {
      if (rafId !== null) {
        window.cancelAnimationFrame(rafId);
      }
      clearActive();
      container.removeEventListener('pointerenter', handlePointerEnter);
      container.removeEventListener('pointermove', handlePointerMove);
      container.removeEventListener('pointerleave', handlePointerLeave);
      window.removeEventListener('scroll', markDirty, { capture: true });
      window.removeEventListener('resize', markDirty);
      window.removeEventListener('pointerup', markDirty);
      window.removeEventListener('arisium:reveal-invalidate', markDirty);
      resizeObserver?.disconnect();
      mutationObserver?.disconnect();
    };
  }, [containerRef]);
}

export interface RevealGridProps extends Omit<HTMLAttributes<HTMLElement>, 'children'> {
  as?: 'div' | 'section' | 'ul';
  children: ReactNode;
}

export function RevealGrid({
  as = 'div',
  className,
  children,
  ...rest
}: RevealGridProps) {
  const containerRef = useRef<HTMLElement | null>(null);
  useFluentRevealGrid(containerRef);

  if (as === 'section') {
    return (
      <section
        ref={containerRef as RefObject<HTMLElement>}
        className={className}
        {...rest}
      >
        {children}
      </section>
    );
  }

  if (as === 'ul') {
    return (
      <ul
        ref={containerRef as RefObject<HTMLUListElement>}
        className={className}
        {...rest}
      >
        {children}
      </ul>
    );
  }

  return (
    <div
      ref={containerRef as RefObject<HTMLDivElement>}
      className={className}
      {...rest}
    >
      {children}
    </div>
  );
}
