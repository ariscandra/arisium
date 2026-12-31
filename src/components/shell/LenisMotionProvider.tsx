'use client';

import 'lenis/dist/lenis.css';
import { ReactLenis, type LenisRef } from 'lenis/react';
import { cancelFrame, frame } from 'motion/react';
import { usePathname } from 'next/navigation';
import {
  useEffect,
  useRef,
  useSyncExternalStore,
  type ReactNode,
} from 'react';
import { useWorkspaceOverlays } from '@/components/shell/WorkspaceOverlayContext';
import { isReaderRoute } from '@/lib/library/route-predicates';

const FINE_POINTER_QUERY = '(hover: hover) and (pointer: fine)';
const REDUCED_MOTION_QUERY = '(prefers-reduced-motion: reduce)';

const LENIS_OPTIONS = {
  autoRaf: false,
  smoothWheel: true,
  syncTouch: false,
  lerp: 0.12,
  stopInertiaOnNavigate: true,
  respectReducedMotion: true,
} as const;

function subscribeMediaQuery(query: string, callback: () => void) {
  if (typeof window === 'undefined' || !window.matchMedia) {
    return () => {};
  }
  const mql = window.matchMedia(query);
  mql.addEventListener('change', callback);
  return () => mql.removeEventListener('change', callback);
}

function getMediaQuerySnapshot(query: string): boolean {
  if (typeof window === 'undefined' || !window.matchMedia) {
    return false;
  }
  return window.matchMedia(query).matches;
}

function getServerFalse(): boolean {
  return false;
}

function useDesktopLenisEnabled(): boolean {
  const isFinePointer = useSyncExternalStore(
    (cb) => subscribeMediaQuery(FINE_POINTER_QUERY, cb),
    () => getMediaQuerySnapshot(FINE_POINTER_QUERY),
    getServerFalse,
  );
  const prefersReducedMotion = useSyncExternalStore(
    (cb) => subscribeMediaQuery(REDUCED_MOTION_QUERY, cb),
    () => getMediaQuerySnapshot(REDUCED_MOTION_QUERY),
    getServerFalse,
  );
  return isFinePointer && !prefersReducedMotion;
}

export function LenisMotionProvider({ children }: { children: ReactNode }) {
  const enabled = useDesktopLenisEnabled();
  const pathname = usePathname();
  const { isScrollPaused } = useWorkspaceOverlays();
  const lenisRef = useRef<LenisRef>(null);
  const isScrollPausedRef = useRef(isScrollPaused);

  // Drive Lenis from Motion's single unified RAF loop (zero competing RAF loops)
  useEffect(() => {
    if (!enabled) return;

    function update(data: { timestamp: number }) {
      lenisRef.current?.lenis?.raf(data.timestamp);
    }

    frame.setup(update, true);
    return () => cancelFrame(update);
  }, [enabled]);

  // Pause Lenis while any modal, CommandPalette, ShortcutSheet, or ContextMenu is open
  useEffect(() => {
    isScrollPausedRef.current = isScrollPaused;
    if (!enabled) return;
    const lenis = lenisRef.current?.lenis;
    if (!lenis) return;

    if (isScrollPaused) {
      lenis.stop();
    } else {
      lenis.start();
    }
  }, [enabled, isScrollPaused]);

  // Cancel residual wheel inertia on programmatic route navigation
  useEffect(() => {
    if (!enabled) return;
    const lenis = lenisRef.current?.lenis;
    if (!lenis) return;

    if (isReaderRoute(pathname)) {
      // Stop residual wheel inertia without resetting targetScroll to 0
      lenis.stop();
      if (!isScrollPausedRef.current) {
        lenis.start();
      }
      return;
    }

    lenis.reset();
  }, [enabled, pathname]);

  if (!enabled) {
    return <>{children}</>;
  }

  return (
    <ReactLenis root options={LENIS_OPTIONS} ref={lenisRef}>
      {children}
    </ReactLenis>
  );
}
