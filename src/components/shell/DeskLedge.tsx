'use client';

import { useEffect, useState, useSyncExternalStore } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useLiveQuery } from 'dexie-react-hooks';
import {
  BookOpen,
  Columns3,
  FileText,
  LayoutGrid,
  Plus,
} from 'lucide-react';
import { useWorkspaceOverlays } from '@/components/shell/WorkspaceOverlayContext';
import { db } from '@/lib/db/dexie';
import { formatShortcut, useIsMac } from '@/lib/hooks/use-hotkey';
import { workspaceBus } from '@/lib/mochi/events';
import { MOCHI_ATLAS, MOCHI_FX } from '@/lib/mochi/sprite-manifest';

const NAV_ITEMS = [
  { href: '/', label: 'Desk', icon: LayoutGrid },
  { href: '/library', label: 'Library', icon: BookOpen },
  { href: '/notes', label: 'Notes', icon: FileText },
  { href: '/board', label: 'Board', icon: Columns3 },
] as const;

const NAV_GAP_PX = 4;

function getActiveNavIndex(pathname: string): number {
  if (pathname === '/') return 0;
  if (pathname.startsWith('/library')) return 1;
  if (pathname.startsWith('/notes')) return 2;
  if (pathname.startsWith('/board')) return 3;
  return -1;
}

function subscribeOnline(cb: () => void) {
  window.addEventListener('online', cb);
  window.addEventListener('offline', cb);
  return () => {
    window.removeEventListener('online', cb);
    window.removeEventListener('offline', cb);
  };
}

function getOnlineSnapshot() {
  return typeof navigator === 'undefined' ? true : navigator.onLine;
}

function getServerOnlineSnapshot() {
  return true;
}

export function DeskLedge() {
  const pathname = usePathname();
  const activeIndex = getActiveNavIndex(pathname);
  const { quickCaptureOpen, toggleQuickCapture } = useWorkspaceOverlays();
  const isMac = useIsMac();

  const calendarMeta = useLiveQuery(() => db._syncMeta.get('calendarStatus'), []);

  const [bowlEmpty, setBowlEmpty] = useState(false);
  const [chatOpen, setChatOpen] = useState(
    () => workspaceBus.getSnapshot().chatOpen,
  );
  const [streaming, setStreaming] = useState(
    () => workspaceBus.getSnapshot().streaming,
  );
  const [nudgeActive, setNudgeActive] = useState(
    () => workspaceBus.getSnapshot().nudgeActive,
  );
  const isOnline = useSyncExternalStore(
    subscribeOnline,
    getOnlineSnapshot,
    getServerOnlineSnapshot,
  );

  useEffect(() => {
    const unsubChat = workspaceBus.on('mochi:chat-state', ({ open }) => {
      setChatOpen(open);
    });
    const unsubStream = workspaceBus.on('ai:streaming', ({ active }) => {
      setStreaming(active);
    });
    const unsubNudge = workspaceBus.on('mochi:nudge-state', ({ active }) => {
      setNudgeActive(active);
    });

    return () => {
      unsubChat();
      unsubStream();
      unsubNudge();
    };
  }, []);

  const handleDropTreat = () => {
    workspaceBus.emit('mochi:feed-treat', { source: 'bowl' });
    setBowlEmpty(true);
    window.setTimeout(() => {
      setBowlEmpty(false);
    }, 1400);
  };

  const handleToggleMochi = () => {
    workspaceBus.emit('mochi:toggle-chat', { source: 'ledge' });
  };

  const bowlSprite = bowlEmpty
    ? MOCHI_FX.treat_bowl_empty
    : MOCHI_FX.treat_bowl_full;
  const bowlScale = 2; // Strictly 2x integer scale -> 32x32 CSS px
  const bowlCellPx = MOCHI_ATLAS.fxCellSize * bowlScale;

  const headSprite = MOCHI_FX.mochi_head;
  const headCellPx = MOCHI_ATLAS.fxCellSize; // 16x16 crisp 1x pixel mark

  const calendarNeedsReconnect = calendarMeta?.value === 'reconnect_needed';
  const statusDotClass =
    streaming || nudgeActive
      ? 'bg-[var(--accent-lamp)]'
      : !isOnline || calendarNeedsReconnect
        ? 'bg-[var(--state-warn)]'
        : 'bg-[var(--state-success)]';

  const mochiTooltip = calendarNeedsReconnect
    ? `Toggle Mochi chat (${formatShortcut('Mod+J', isMac)}) · Google Calendar needs reconnect`
    : !isOnline
      ? `Toggle Mochi chat (${formatShortcut('Mod+J', isMac)}) · Offline`
      : `Toggle Mochi chat (${formatShortcut('Mod+J', isMac)})`;

  return (
    <footer
      className="desk-ledge fixed inset-x-0 bottom-0 z-[var(--z-ledge)] flex h-[52px] items-center justify-between px-3 sm:px-5"
      aria-label="Study desk ledge"
    >
      {/* Left Zone: Quiet Room Switcher with pure CSS translateX active bar */}
      <nav aria-label="Workspace rooms" className="relative flex items-center gap-1">
        {NAV_ITEMS.map(({ href, label, icon: Icon }, index) => {
          const isActive = index === activeIndex;
          return (
            <Link
              key={href}
              href={href}
              prefetch
              aria-label={label}
              aria-current={isActive ? 'page' : undefined}
              style={{ width: 'var(--ledge-nav-w)' }}
              className={`inline-flex h-9 items-center justify-center gap-1.5 rounded-md px-1.5 text-[13px] font-medium whitespace-nowrap transition-[color,background-color,transform] duration-[120ms] ease-[var(--ease-out-snappy)] active:scale-[0.97] sm:px-2 ${
                isActive
                  ? 'text-[var(--ink-primary)]'
                  : 'text-[var(--ink-secondary)] hover:bg-[rgba(244,239,230,0.06)] hover:text-[var(--ink-primary)]'
              }`}
            >
              <Icon
                size={18}
                strokeWidth={1.75}
                className={`sm:h-[15px] sm:w-[15px] ${
                  isActive ? 'text-[var(--accent-lamp)]' : 'text-[var(--ink-muted)]'
                }`}
                aria-hidden="true"
              />
              <span className="hidden sm:inline">{label}</span>
            </Link>
          );
        })}

        <span
          aria-hidden="true"
          style={{
            width: 'calc(var(--ledge-nav-w) - 12px)',
            transform:
              activeIndex >= 0
                ? `translateX(calc(${activeIndex} * (var(--ledge-nav-w) + ${NAV_GAP_PX}px) + 6px))`
                : 'translateX(0px)',
            opacity: activeIndex >= 0 ? 1 : 0,
            transition:
              'transform 220ms var(--ease-in-out-move), opacity 150ms ease',
          }}
          className="pointer-events-none absolute -bottom-[7px] left-0 h-[2px] rounded-full bg-[var(--accent-lamp)]"
        />
      </nav>

      {/* Center Runway: Unobstructed walnut bevel for MochiPetHost */}
      <div
        className="pointer-events-none flex-1"
        data-mochi-runway="true"
        aria-hidden="true"
      />

      {/* Right Zone: 32x32px pixel Treat Bowl, Quick Capture, Mochi Status Trigger */}
      <div className="flex items-center gap-2">
        <button
          type="button"
          data-mochi-treat-bowl="true"
          onClick={handleDropTreat}
          title="Drop treat for Mochi"
          aria-label="Drop treat for Mochi"
          className="inline-flex h-[32px] w-[32px] items-center justify-center rounded-md border border-[var(--border-subtle)] bg-[rgba(16,20,29,0.45)] transition-colors duration-150 hover:border-[var(--border-warm)] active:scale-[0.97]"
        >
          <span
            aria-hidden="true"
            className="pixel-art block h-[32px] w-[32px]"
            style={{
              backgroundImage: `url(${MOCHI_ATLAS.fxSrc})`,
              backgroundSize: `${MOCHI_ATLAS.fxWidth * bowlScale}px ${MOCHI_ATLAS.fxHeight * bowlScale}px`,
              backgroundPosition: `-${bowlSprite.startCol * bowlCellPx}px -${bowlSprite.row * bowlCellPx}px`,
              backgroundRepeat: 'no-repeat',
            }}
          />
        </button>

        <button
          type="button"
          onClick={toggleQuickCapture}
          aria-expanded={quickCaptureOpen}
          title={`Quick capture (${formatShortcut('Alt+C', isMac)})`}
          aria-label="Quick capture"
          className={`inline-flex h-8 w-8 items-center justify-center rounded-md border transition-colors duration-150 active:scale-[0.97] ${
            quickCaptureOpen
              ? 'border-[var(--border-warm)] bg-[var(--accent-lamp-soft)] text-[var(--accent-lamp)]'
              : 'border-[var(--border-subtle)] bg-[rgba(16,20,29,0.45)] text-[var(--ink-secondary)] hover:border-[var(--border-default)] hover:text-[var(--ink-primary)]'
          }`}
        >
          <Plus size={16} strokeWidth={1.75} aria-hidden="true" />
        </button>

        <button
          type="button"
          onClick={handleToggleMochi}
          aria-expanded={chatOpen}
          title={mochiTooltip}
          aria-label="Toggle Mochi chat"
          className={`inline-flex h-8 items-center gap-2 rounded-md border px-2.5 text-[13px] font-medium transition-colors duration-150 active:scale-[0.97] ${
            chatOpen
              ? 'border-[var(--border-warm)] bg-[var(--accent-lamp-soft)] text-[var(--ink-primary)]'
              : 'border-[var(--border-subtle)] bg-[rgba(16,20,29,0.55)] text-[var(--ink-secondary)] hover:border-[var(--border-warm)] hover:text-[var(--ink-primary)]'
          }`}
        >
          <span
            aria-hidden="true"
            className="pixel-art block h-[16px] w-[16px] shrink-0"
            style={{
              backgroundImage: `url(${MOCHI_ATLAS.fxSrc})`,
              backgroundSize: `${MOCHI_ATLAS.fxWidth}px ${MOCHI_ATLAS.fxHeight}px`,
              backgroundPosition: `-${headSprite.startCol * headCellPx}px -${headSprite.row * headCellPx}px`,
              backgroundRepeat: 'no-repeat',
            }}
          />
          <span>Mochi</span>
          <span
            aria-hidden="true"
            className={`h-1.5 w-1.5 rounded-full ${statusDotClass}`}
          />
          <kbd className="tnum hidden rounded border border-[var(--border-subtle)] bg-[var(--bg-inset)] px-1 py-0.5 font-mono text-[11px] font-normal text-[var(--ink-muted)] sm:inline-block">
            {formatShortcut('Mod+J', isMac)}
          </kbd>
        </button>
      </div>
    </footer>
  );
}
