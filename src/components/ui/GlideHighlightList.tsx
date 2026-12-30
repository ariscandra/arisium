'use client';

import {
  useEffect,
  useRef,
  type CSSProperties,
  type HTMLAttributes,
  type ReactNode,
  type RefObject,
} from 'react';

export interface UseGlideHighlightOptions {
  /** Selector for interactive rows/tabs inside the container (default: '[data-glide-item]') */
  itemSelector?: string;
  /** When true, pointer leave returns the pill to the active item instead of hiding */
  restOnActive?: boolean;
  /** Observe data-selected="true" / data-highlighted mutations (cmdk & Base UI menus) */
  observeSelectionAttr?: 'data-selected' | 'data-highlighted' | false;
}

const ACTIVE_SELECTOR = '[aria-current="page"], [data-active="true"]';

function isFinePointerDevice(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return true;
  }
  return window.matchMedia('(hover: hover) and (pointer: fine)').matches;
}

function isReducedMotion(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return false;
  }
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

export function measureUnscaledRect(
  container: HTMLElement,
  item: HTMLElement,
): { x: number; y: number; w: number; h: number } | null {
  const w = Math.round(item.offsetWidth);
  const h = Math.round(item.offsetHeight);
  if (w === 0 && h === 0) return null;

  // Walk offsetParent chain to stay immune to ancestor CSS transform scaling (e.g. .popover popover-in).
  let ox = 0;
  let oy = 0;
  let node: HTMLElement | null = item;
  let reachedContainer = false;

  while (node) {
    if (node === container) {
      reachedContainer = true;
      break;
    }
    ox += node.offsetLeft;
    oy += node.offsetTop;
    if (node !== item) {
      ox -= node.scrollLeft;
      oy -= node.scrollTop;
    }
    const parent: Element | null = node.offsetParent;
    if (!(parent instanceof HTMLElement)) break;
    if (parent !== container) {
      ox += parent.clientLeft;
      oy += parent.clientTop;
    }
    node = parent;
  }

  if (reachedContainer) {
    return { x: Math.round(ox), y: Math.round(oy), w, h };
  }

  const containerRect = container.getBoundingClientRect();
  const itemRect = item.getBoundingClientRect();
  const scaleX = container.offsetWidth > 0 ? containerRect.width / container.offsetWidth : 1;
  const scaleY = container.offsetHeight > 0 ? containerRect.height / container.offsetHeight : 1;
  const sx = Number.isFinite(scaleX) && scaleX > 0 ? scaleX : 1;
  const sy = Number.isFinite(scaleY) && scaleY > 0 ? scaleY : 1;
  return {
    x: Math.round((itemRect.left - containerRect.left) / sx + container.scrollLeft),
    y: Math.round((itemRect.top - containerRect.top) / sy + container.scrollTop),
    w: Math.round(itemRect.width / sx),
    h: Math.round(itemRect.height / sy),
  };
}

export function useGlideHighlight(
  containerRef: RefObject<HTMLElement | null>,
  pillRef: RefObject<HTMLSpanElement | null>,
  options: UseGlideHighlightOptions = {},
) {
  const {
    itemSelector = '[data-glide-item]',
    restOnActive = false,
    observeSelectionAttr = false,
  } = options;

  const isVisibleRef = useRef(false);
  const currentTargetRef = useRef<HTMLElement | null>(null);
  const lastGeomRef = useRef<{ x: number; y: number; w: number; h: number } | null>(null);
  const lastPointerRef = useRef<{ x: number; y: number }>({ x: -1, y: -1 });
  const keyboardDrivenRef = useRef(false);

  useEffect(() => {
    const container = containerRef.current;
    const pill = pillRef.current;
    if (!container || !pill) return;

    const movePillTo = (
      item: HTMLElement | null,
      instant?: boolean,
      precomputed?: { x: number; y: number; w: number; h: number } | null,
    ) => {
      if (!item || !container.contains(item)) {
        if (restOnActive) {
          const activeItem = container.querySelector<HTMLElement>(ACTIVE_SELECTOR);
          if (activeItem) {
            movePillTo(activeItem, instant);
            return;
          }
        }
        currentTargetRef.current = null;
        lastGeomRef.current = null;
        pill.style.opacity = '0';
        isVisibleRef.current = false;
        return;
      }

      const geom = precomputed ?? measureUnscaledRect(container, item);
      if (!geom) return;

      const { x, y, w, h } = geom;
      const isDanger = item.dataset.glideDanger === 'true';

      const shouldSnap = instant || !isVisibleRef.current || isReducedMotion();
      if (shouldSnap) {
        pill.style.transition = 'none';
        pill.style.transform = `translate3d(${x}px, ${y}px, 0)`;
        pill.style.width = `${w}px`;
        pill.style.height = `${h}px`;
        if (isDanger) {
          pill.dataset.danger = 'true';
        } else {
          delete pill.dataset.danger;
        }
        void pill.offsetHeight;
        pill.style.transition = '';
        pill.style.opacity = '1';
      } else {
        pill.style.transform = `translate3d(${x}px, ${y}px, 0)`;
        pill.style.width = `${w}px`;
        pill.style.height = `${h}px`;
        if (isDanger) {
          pill.dataset.danger = 'true';
        } else {
          delete pill.dataset.danger;
        }
        pill.style.opacity = '1';
      }

      isVisibleRef.current = true;
      currentTargetRef.current = item;
      lastGeomRef.current = geom;
    };

    const findSelectedItem = (): HTMLElement | null => {
      if (!observeSelectionAttr) return null;
      return (
        container.querySelector<HTMLElement>(`[${observeSelectionAttr}="true"]`) ??
        container.querySelector<HTMLElement>(`[${observeSelectionAttr}=""]`)
      );
    };

    const findItemFromTarget = (target: EventTarget | null): HTMLElement | null => {
      if (!(target instanceof Element)) return null;
      const match = target.closest(itemSelector);
      if (match instanceof HTMLElement && container.contains(match)) {
        return match;
      }
      return null;
    };

    // Initial resting position (active tab or pre-selected item)
    const initialSelected = findSelectedItem();
    if (initialSelected) {
      movePillTo(initialSelected, true);
    } else if (restOnActive) {
      const activeItem = container.querySelector<HTMLElement>(ACTIVE_SELECTOR);
      if (activeItem) {
        movePillTo(activeItem, true);
      }
    }

    const handlePointerMove = (event: PointerEvent) => {
      if (event.clientX === lastPointerRef.current.x && event.clientY === lastPointerRef.current.y) {
        return;
      }
      lastPointerRef.current = { x: event.clientX, y: event.clientY };
      keyboardDrivenRef.current = false;
    };

    const handlePointerOver = (event: PointerEvent) => {
      if (!isFinePointerDevice()) return;
      if (keyboardDrivenRef.current) return;
      const item = findItemFromTarget(event.target);
      if (!item || item.hasAttribute('disabled') || item.getAttribute('aria-disabled') === 'true') {
        return;
      }
      const nextGeom = measureUnscaledRect(container, item);
      if (!nextGeom) return;
      const prevGeom = lastGeomRef.current;
      const geomChanged =
        !prevGeom ||
        prevGeom.x !== nextGeom.x ||
        prevGeom.y !== nextGeom.y ||
        prevGeom.w !== nextGeom.w ||
        prevGeom.h !== nextGeom.h;
      if (item !== currentTargetRef.current || !isVisibleRef.current || geomChanged) {
        movePillTo(item, undefined, nextGeom);
      }
    };

    const handlePointerLeave = () => {
      if (restOnActive) {
        const activeItem = container.querySelector<HTMLElement>(ACTIVE_SELECTOR);
        movePillTo(activeItem);
        return;
      }
      currentTargetRef.current = null;
      lastGeomRef.current = null;
      pill.style.opacity = '0';
      isVisibleRef.current = false;
    };

    const handleFocusIn = (event: FocusEvent) => {
      const item = findItemFromTarget(event.target);
      if (!item) return;
      keyboardDrivenRef.current = true;
      movePillTo(item);
    };

    const handleFocusOut = (event: FocusEvent) => {
      if (event.relatedTarget instanceof Node && container.contains(event.relatedTarget)) {
        return;
      }
      if (!container.matches(':hover')) {
        handlePointerLeave();
      }
    };

    const handleKeyDown = () => {
      keyboardDrivenRef.current = true;
    };

    container.addEventListener('pointermove', handlePointerMove, { passive: true });
    container.addEventListener('pointerover', handlePointerOver, { passive: true });
    container.addEventListener('pointerleave', handlePointerLeave);
    container.addEventListener('focusin', handleFocusIn);
    container.addEventListener('focusout', handleFocusOut);
    container.addEventListener('keydown', handleKeyDown, { passive: true });

    let mutationObserver: MutationObserver | null = null;
    if (observeSelectionAttr) {
      mutationObserver = new MutationObserver(() => {
        const selected = findSelectedItem();
        if (selected) {
          movePillTo(selected);
        } else if (!container.matches(':hover')) {
          handlePointerLeave();
        }
      });
      mutationObserver.observe(container, {
        subtree: true,
        attributes: true,
        attributeFilter: [observeSelectionAttr],
      });
    }

    let activeObserver: MutationObserver | null = null;
    if (restOnActive) {
      activeObserver = new MutationObserver(() => {
        if (!container.matches(':hover')) {
          const activeItem = container.querySelector<HTMLElement>(ACTIVE_SELECTOR);
          movePillTo(activeItem);
        }
      });
      activeObserver.observe(container, {
        subtree: true,
        attributes: true,
        attributeFilter: ['aria-current', 'data-active'],
      });
    }

    const resizeObserver =
      typeof ResizeObserver !== 'undefined'
        ? new ResizeObserver(() => {
            if (currentTargetRef.current && container.contains(currentTargetRef.current)) {
              movePillTo(currentTargetRef.current, true);
            } else if (restOnActive) {
              const activeItem = container.querySelector<HTMLElement>(ACTIVE_SELECTOR);
              if (activeItem) movePillTo(activeItem, true);
            }
          })
        : null;
    resizeObserver?.observe(container);

    return () => {
      container.removeEventListener('pointermove', handlePointerMove);
      container.removeEventListener('pointerover', handlePointerOver);
      container.removeEventListener('pointerleave', handlePointerLeave);
      container.removeEventListener('focusin', handleFocusIn);
      container.removeEventListener('focusout', handleFocusOut);
      container.removeEventListener('keydown', handleKeyDown);
      mutationObserver?.disconnect();
      activeObserver?.disconnect();
      resizeObserver?.disconnect();
    };
  }, [containerRef, pillRef, itemSelector, restOnActive, observeSelectionAttr]);
}

export interface GlideHighlightListProps
  extends Omit<HTMLAttributes<HTMLElement>, 'children'> {
  as?: 'div' | 'nav' | 'ul';
  itemSelector?: string;
  restOnActive?: boolean;
  observeSelectionAttr?: 'data-selected' | 'data-highlighted' | false;
  glideRadius?: string;
  children: ReactNode;
}

export function GlideHighlightList({
  as = 'div',
  itemSelector = '[data-glide-item]',
  restOnActive = false,
  observeSelectionAttr = false,
  glideRadius,
  className,
  style,
  children,
  ...rest
}: GlideHighlightListProps) {
  const containerRef = useRef<HTMLElement | null>(null);
  const pillRef = useRef<HTMLSpanElement | null>(null);

  useGlideHighlight(containerRef, pillRef, {
    itemSelector,
    restOnActive,
    observeSelectionAttr,
  });

  const mergedStyle: CSSProperties = glideRadius
    ? ({ ...style, '--glide-radius': glideRadius } as CSSProperties)
    : (style ?? {});

  const mergedClassName = className ? `relative ${className}` : 'relative';

  if (as === 'nav') {
    return (
      <nav
        ref={containerRef as RefObject<HTMLElement>}
        className={mergedClassName}
        style={mergedStyle}
        {...rest}
      >
        <span ref={pillRef} aria-hidden="true" className="glide-pill" />
        {children}
      </nav>
    );
  }

  if (as === 'ul') {
    return (
      <ul
        ref={containerRef as RefObject<HTMLUListElement>}
        className={mergedClassName}
        style={mergedStyle}
        {...rest}
      >
        <li aria-hidden="true" className="pointer-events-none list-none contents">
          <span ref={pillRef} aria-hidden="true" className="glide-pill" />
        </li>
        {children}
      </ul>
    );
  }

  return (
    <div
      ref={containerRef as RefObject<HTMLDivElement>}
      className={mergedClassName}
      style={mergedStyle}
      {...rest}
    >
      <span ref={pillRef} aria-hidden="true" className="glide-pill" />
      {children}
    </div>
  );
}
