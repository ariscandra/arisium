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
  const lastPointerRef = useRef<{ x: number; y: number }>({ x: -1, y: -1 });
  const keyboardDrivenRef = useRef(false);

  useEffect(() => {
    const container = containerRef.current;
    const pill = pillRef.current;
    if (!container || !pill) return;

    const movePillTo = (item: HTMLElement | null, instant?: boolean) => {
      if (!item || !container.contains(item)) {
        if (restOnActive) {
          const activeItem = container.querySelector<HTMLElement>(ACTIVE_SELECTOR);
          if (activeItem) {
            movePillTo(activeItem, instant);
            return;
          }
        }
        currentTargetRef.current = null;
        pill.style.opacity = '0';
        isVisibleRef.current = false;
        return;
      }

      const containerRect = container.getBoundingClientRect();
      const itemRect = item.getBoundingClientRect();
      if (itemRect.width === 0 && itemRect.height === 0) return;

      const x = Math.round(itemRect.left - containerRect.left + container.scrollLeft);
      const y = Math.round(itemRect.top - containerRect.top + container.scrollTop);
      const w = Math.round(itemRect.width);
      const h = Math.round(itemRect.height);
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
      if (item !== currentTargetRef.current || !isVisibleRef.current) {
        movePillTo(item);
      }
    };

    const handlePointerLeave = () => {
      if (restOnActive) {
        const activeItem = container.querySelector<HTMLElement>(ACTIVE_SELECTOR);
        movePillTo(activeItem);
        return;
      }
      currentTargetRef.current = null;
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
