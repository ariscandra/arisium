'use client';

import { useEffect, useRef, type ReactNode } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { ImporterModal } from '@/components/library/ImporterModal';
import { MochiChatDrawer } from '@/components/mochi/MochiChatDrawer';
import { MochiPetHost } from '@/components/mochi/MochiPetHost';
import { CommandPalette } from '@/components/shell/CommandPalette';
import { DeskLedge } from '@/components/shell/DeskLedge';
import { QuickCapturePopover } from '@/components/shell/QuickCapturePopover';
import { ShortcutSheet } from '@/components/shell/ShortcutSheet';
import { useSync } from '@/components/shell/SyncProvider';
import { ToastViewport } from '@/components/shell/ToastViewport';
import { TopUtilityStrip } from '@/components/shell/TopUtilityStrip';
import { useWorkspaceOverlays } from '@/components/shell/WorkspaceOverlayContext';
import { toggleAmbientRain } from '@/lib/audio/ambient-engine';
import { useChordHotkey, useHotkey } from '@/lib/hooks/use-hotkey';
import { triggerLastUndoToast } from '@/lib/hooks/use-toast';
import {
  isNotesStudioRoute,
  isReaderRoute,
} from '@/lib/library/route-predicates';
import { workspaceBus } from '@/lib/mochi/events';

export function WorkspaceShell({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const { triggerSync } = useSync();
  const {
    commandPaletteOpen,
    setCommandPaletteOpen,
    shortcutSheetOpen,
    setShortcutSheetOpen,
    quickCaptureOpen,
    setQuickCaptureOpen,
    importerOpen,
    importerRequest,
    openImporter,
    closeImporter,
  } = useWorkspaceOverlays();

  const isNotesStudio = isNotesStudioRoute(pathname);
  const isReader = isReaderRoute(pathname);
  const prevPathnameRef = useRef<string>(pathname);

  useEffect(() => {
    if (prevPathnameRef.current !== pathname) {
      workspaceBus.emit('route:changed', {
        from: prevPathnameRef.current,
        to: pathname,
      });
      prevPathnameRef.current = pathname;
    }
  }, [pathname]);

  useEffect(() => {
    const handleToggleRain = () => {
      toggleAmbientRain();
    };
    window.addEventListener('arisium:toggle-rain', handleToggleRain);
    return () => {
      window.removeEventListener('arisium:toggle-rain', handleToggleRain);
    };
  }, []);

  useEffect(() => {
    return workspaceBus.on('ui:open-importer', ({ tab }) => {
      openImporter({ tab });
    });
  }, [openImporter]);

  useHotkey(
    'alt+i',
    () => {
      openImporter({ tab: 'file' });
    },
    { allowInInput: true },
  );

  useHotkey(
    'alt+r',
    () => {
      toggleAmbientRain();
    },
    { allowInInput: true },
  );

  useHotkey(
    'mod+k',
    () => {
      setShortcutSheetOpen(false);
      setQuickCaptureOpen(false);
      closeImporter();
      setCommandPaletteOpen(!commandPaletteOpen);
    },
    { allowInInput: true },
  );

  useHotkey(
    '?',
    () => {
      setCommandPaletteOpen(false);
      setQuickCaptureOpen(false);
      closeImporter();
      setShortcutSheetOpen(!shortcutSheetOpen);
    },
    { allowInInput: false },
  );

  useHotkey(
    'mod+/',
    () => {
      setCommandPaletteOpen(false);
      setQuickCaptureOpen(false);
      closeImporter();
      setShortcutSheetOpen(!shortcutSheetOpen);
    },
    { allowInInput: true },
  );

  useHotkey(
    'alt+c',
    () => {
      setCommandPaletteOpen(false);
      setShortcutSheetOpen(false);
      closeImporter();
      setQuickCaptureOpen(!quickCaptureOpen);
    },
    { allowInInput: true },
  );

  useHotkey(
    'mod+,',
    () => {
      router.push('/settings');
    },
    { allowInInput: true },
  );

  useHotkey(
    'mod+s',
    () => {
      void triggerSync();
    },
    { allowInInput: true },
  );

  useHotkey(
    'mod+z',
    () => {
      triggerLastUndoToast();
    },
    { allowInInput: false, preventDefault: false },
  );

  useChordHotkey('g', {
    d: () => router.push('/'),
    l: () => router.push('/library'),
    n: () => router.push('/notes'),
    b: () => router.push('/board'),
  });

  return (
    <div className="relative flex min-h-dvh flex-col">
      <TopUtilityStrip />
      <main
        className={
          isNotesStudio
            ? 'relative z-[var(--z-content)] w-full flex-1 pb-0'
            : isReader
              ? 'relative z-[var(--z-content)] w-full flex-1 pb-[var(--bottom-safe-area)]'
              : 'relative z-[var(--z-content)] w-full flex-1 px-4 pt-5 pb-[var(--bottom-safe-area)] lg:px-6'
        }
      >
        {children}
      </main>
      <MochiPetHost />
      <MochiChatDrawer />
      <DeskLedge />
      <ToastViewport />
      <CommandPalette
        open={commandPaletteOpen}
        onOpenChange={setCommandPaletteOpen}
      />
      <ShortcutSheet
        open={shortcutSheetOpen}
        onOpenChange={setShortcutSheetOpen}
      />
      <QuickCapturePopover
        open={quickCaptureOpen}
        onOpenChange={setQuickCaptureOpen}
      />
      {importerOpen ? (
        <ImporterModal
          key={importerRequest.nonce}
          initialTab={importerRequest.tab}
          initialImported={importerRequest.initialImported}
          initialFolderPreview={importerRequest.initialFolderPreview}
          initialPasteText={importerRequest.initialPasteText}
          initialPasteHtml={importerRequest.initialPasteHtml}
          onClose={closeImporter}
          onSaved={closeImporter}
        />
      ) : null}
    </div>
  );
}
