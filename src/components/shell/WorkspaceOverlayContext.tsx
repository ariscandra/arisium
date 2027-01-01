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
import type { FolderImportPreview, ImportedBook } from '@/lib/import';

export type GlobalImporterTab = 'file' | 'paste' | 'url';

export interface ImporterOpenOptions {
  tab?: GlobalImporterTab;
  initialImported?: ImportedBook | null;
  initialFolderPreview?: FolderImportPreview | null;
  initialPasteText?: string;
  initialPasteHtml?: string;
}

export interface ImporterOpenRequest {
  nonce: number;
  tab: GlobalImporterTab;
  initialImported: ImportedBook | null;
  initialFolderPreview: FolderImportPreview | null;
  initialPasteText: string;
  initialPasteHtml: string;
}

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
  importerOpen: boolean;
  importerRequest: ImporterOpenRequest;
  openImporter: (options?: ImporterOpenOptions) => void;
  closeImporter: () => void;
  isScrollPaused: boolean;
  acquireScrollPause: () => () => void;
}

const INITIAL_IMPORTER_REQUEST: ImporterOpenRequest = {
  nonce: 0,
  tab: 'file',
  initialImported: null,
  initialFolderPreview: null,
  initialPasteText: '',
  initialPasteHtml: '',
};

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
  const [importerOpen, setImporterOpen] = useState(false);
  const [importerRequest, setImporterRequest] = useState<ImporterOpenRequest>(
    INITIAL_IMPORTER_REQUEST,
  );
  const [scrollPauseCount, setScrollPauseCount] = useState(0);

  const openCommandPalette = useCallback(() => {
    setShortcutSheetOpen(false);
    setQuickCaptureOpen(false);
    setImporterOpen(false);
    setCommandPaletteOpen(true);
  }, []);

  const openShortcutSheet = useCallback(() => {
    setCommandPaletteOpen(false);
    setQuickCaptureOpen(false);
    setImporterOpen(false);
    setShortcutSheetOpen(true);
  }, []);

  const toggleQuickCapture = useCallback(() => {
    setCommandPaletteOpen(false);
    setShortcutSheetOpen(false);
    setImporterOpen(false);
    setQuickCaptureOpen((prev) => !prev);
  }, []);

  const openImporter = useCallback((options?: ImporterOpenOptions) => {
    setCommandPaletteOpen(false);
    setShortcutSheetOpen(false);
    setQuickCaptureOpen(false);
    setImporterRequest((prev) => ({
      nonce: prev.nonce + 1,
      tab: options?.tab ?? 'file',
      initialImported: options?.initialImported ?? null,
      initialFolderPreview: options?.initialFolderPreview ?? null,
      initialPasteText: options?.initialPasteText ?? '',
      initialPasteHtml: options?.initialPasteHtml ?? '',
    }));
    setImporterOpen(true);
  }, []);

  const closeImporter = useCallback(() => {
    setImporterOpen(false);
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
    importerOpen ||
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
      importerOpen,
      importerRequest,
      openImporter,
      closeImporter,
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
      importerOpen,
      importerRequest,
      openImporter,
      closeImporter,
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
