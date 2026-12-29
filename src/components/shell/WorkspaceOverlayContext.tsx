'use client';

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';

interface WorkspaceOverlayContextValue {
  commandPaletteOpen: boolean;
  openCommandPalette: () => void;
  setCommandPaletteOpen: (open: boolean) => void;
  shortcutSheetOpen: boolean;
  openShortcutSheet: () => void;
  setShortcutSheetOpen: (open: boolean) => void;
  quickCaptureOpen: boolean;
  toggleQuickCapture: () => void;
  setQuickCaptureOpen: (open: boolean) => void;
  isScrollPaused: boolean;
  acquireScrollPause: () => () => void;
}

const WorkspaceOverlayContext =
  createContext<WorkspaceOverlayContextValue | null>(null);

export function WorkspaceOverlayProvider({
  children,
}: {
  children: ReactNode;
}) {
  const [commandPaletteOpen, setCommandPaletteOpen] = useState(false);
  const [shortcutSheetOpen, setShortcutSheetOpen] = useState(false);
  const [quickCaptureOpen, setQuickCaptureOpen] = useState(false);
  const [scrollPauseCount, setScrollPauseCount] = useState(0);

  const openCommandPalette = useCallback(() => {
    setShortcutSheetOpen(false);
    setQuickCaptureOpen(false);
    setCommandPaletteOpen(true);
  }, []);

  const openShortcutSheet = useCallback(() => {
    setCommandPaletteOpen(false);
    setQuickCaptureOpen(false);
    setShortcutSheetOpen(true);
  }, []);

  const toggleQuickCapture = useCallback(() => {
    setCommandPaletteOpen(false);
    setShortcutSheetOpen(false);
    setQuickCaptureOpen((prev) => !prev);
  }, []);

  const acquireScrollPause = useCallback(() => {
    let released = false;
    setScrollPauseCount((count) => count + 1);
    return () => {
      if (released) return;
      released = true;
      setScrollPauseCount((count) => Math.max(0, count - 1));
    };
  }, []);

  const isScrollPaused =
    commandPaletteOpen ||
    shortcutSheetOpen ||
    quickCaptureOpen ||
    scrollPauseCount > 0;

  const value = useMemo(
    () => ({
      commandPaletteOpen,
      openCommandPalette,
      setCommandPaletteOpen,
      shortcutSheetOpen,
      openShortcutSheet,
      setShortcutSheetOpen,
      quickCaptureOpen,
      toggleQuickCapture,
      setQuickCaptureOpen,
      isScrollPaused,
      acquireScrollPause,
    }),
    [
      commandPaletteOpen,
      openCommandPalette,
      shortcutSheetOpen,
      openShortcutSheet,
      quickCaptureOpen,
      toggleQuickCapture,
      isScrollPaused,
      acquireScrollPause,
    ],
  );

  return (
    <WorkspaceOverlayContext.Provider value={value}>
      {children}
    </WorkspaceOverlayContext.Provider>
  );
}

export function useWorkspaceOverlays(): WorkspaceOverlayContextValue {
  const ctx = useContext(WorkspaceOverlayContext);
  if (!ctx) {
    throw new Error(
      'useWorkspaceOverlays must be used within WorkspaceOverlayProvider',
    );
  }
  return ctx;
}

/**
 * Pauses root Lenis desktop smooth scroll while a modal, drawer, or context menu is open.
 * Safe no-op outside WorkspaceOverlayProvider.
 */
export function usePauseLenis(active: boolean): void {
  const ctx = useContext(WorkspaceOverlayContext);
  const acquireScrollPause = ctx?.acquireScrollPause;

  useEffect(() => {
    if (!active || !acquireScrollPause) return;
    return acquireScrollPause();
  }, [active, acquireScrollPause]);
}
