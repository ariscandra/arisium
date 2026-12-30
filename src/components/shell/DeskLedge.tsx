'use client';

import { useEffect, useState, useSyncExternalStore } from 'react';
import Image from 'next/image';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useLiveQuery } from 'dexie-react-hooks';
import {
  BookOpen,
  Columns3,
  FileText,
  LayoutGrid,
  Plus,
  Settings,
} from 'lucide-react';
import { useWorkspaceOverlays } from '@/components/shell/WorkspaceOverlayContext';
import { GlideHighlightList } from '@/components/ui/GlideHighlightList';
import { AppTooltip, TooltipGroup } from '@/components/ui/Tooltip';
import { db } from '@/lib/db/dexie';
import { formatShortcut, useIsMac } from '@/lib/hooks/use-hotkey';
import { workspaceBus } from '@/lib/mochi/events';
import { renderPalFrameToDataUrl } from '@/lib/mochi/pal-baker';
import { MOCHI_HEAD_16, PERSIAN_PALETTE } from '@/lib/mochi/persian-pal-data';

const NAV_ITEMS = [
  { href: '/', label: 'Desk', icon: LayoutGrid },
  { href: '/library', label: 'Library', icon: BookOpen },
  { href: '/notes', label: 'Notes', icon: FileText },
  { href: '/board', label: 'Board', icon: Columns3 },
] as const;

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

function subscribeSmUp(cb: () => void) {
  const mql = window.matchMedia('(min-width: 640px)');
  mql.addEventListener('change', cb);
  return () => mql.removeEventListener('change', cb);
}

function getSmUpSnapshot() {
  return typeof window === 'undefined'
    ? true
    : window.matchMedia('(min-width: 640px)').matches;
}

function getServerSmUpSnapshot() {
  return true;
}

const emptySubscribe = () => () => {};

function getMochiHeadUrl(): string {
  return renderPalFrameToDataUrl(MOCHI_HEAD_16, PERSIAN_PALETTE, 2);
}

function getServerMochiHeadUrl(): null {
  return null;
}

export function DeskLedge() {
  const pathname = usePathname();
  const activeIndex = getActiveNavIndex(pathname);
  const { quickCaptureOpen, toggleQuickCapture } = useWorkspaceOverlays();
  const isMac = useIsMac();

  const calendarMeta = useLiveQuery(() => db._syncMeta.get('calendarStatus'), []);

  const mochiHeadUrl = useSyncExternalStore(
    emptySubscribe,
    getMochiHeadUrl,
    getServerMochiHeadUrl,
  );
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
  const isSmUp = useSyncExternalStore(
    subscribeSmUp,
    getSmUpSnapshot,
    getServerSmUpSnapshot,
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

  const handleToggleMochi = () => {
    workspaceBus.emit('mochi:toggle-chat', { source: 'ledge' });
  };

  const calendarNeedsReconnect = calendarMeta?.value === 'reconnect_needed';
  const statusDotClass =
    streaming || nudgeActive
      ? 'bg-[var(--accent-lamp)]'
      : !isOnline || calendarNeedsReconnect
        ? 'bg-[var(--state-warn)]'
        : 'bg-[var(--state-success)]';

  const mochiTooltipText = calendarNeedsReconnect
    ? 'Toggle Mochi chat · Calendar needs reconnect'
    : !isOnline
      ? 'Toggle Mochi chat · Offline'
      : 'Toggle Mochi chat';

  return (
    <footer
      className="desk-ledge fixed inset-x-0 bottom-0 z-[var(--z-ledge)] flex h-[var(--ledge-height)] items-center justify-between px-3 sm:px-5"
      aria-label="Study desk ledge"
    >
      <TooltipGroup delay={300} closeDelay={80}>
        {/* Left Zone: Pixel-Labeled Room Switcher with 1D Smooth Glide */}
        <GlideHighlightList
          as="nav"
          restOnActive
          glideRadius="4px"
          aria-label="Workspace rooms"
          className="relative z-[1] flex items-center gap-1"
        >
          {NAV_ITEMS.map(({ href, label, icon: Icon }, index) => {
            const isActive = index === activeIndex;
            const linkEl = (
              <Link
                href={href}
                prefetch
                data-glide-item
                aria-label={label}
                aria-current={isActive ? 'page' : undefined}
                className={`relative z-[1] inline-flex h-8 w-9 items-center justify-center gap-1.5 rounded-[4px] px-0 whitespace-nowrap transition-[color,background-color,transform] duration-[120ms] ease-[var(--ease-out-snappy)] active:scale-[0.97] sm:w-auto sm:px-2.5 ${
                  isActive
                    ? 'bg-[rgba(242,184,102,0.06)] text-[var(--ink-primary)]'
                    : 'text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]'
                }`}
              >
                <Icon
                  size={15}
                  strokeWidth={1.75}
                  className={
                    isActive
                      ? 'text-[var(--accent-lamp)]'
                      : 'text-[var(--ink-muted)]'
                  }
                  aria-hidden="true"
                />
                <span className="font-pixel hidden text-[10px] leading-[1.2] tracking-[0.04em] sm:inline">
                  {label}
                </span>
                {isActive ? (
                  <span
                    aria-hidden="true"
                    className="pointer-events-none absolute bottom-[2px] left-1/2 h-[2px] w-[4px] -translate-x-1/2 bg-[var(--accent-lamp)]"
                  />
                ) : null}
              </Link>
            );

            return (
              <AppTooltip
                key={href}
                content={label}
                side="top"
                disabled={isSmUp}
              >
                {linkEl}
              </AppTooltip>
            );
          })}
        </GlideHighlightList>

        {/* Center Runway: Unobstructed obsidian-brass ledge for Mochi & free-standing Bowl */}
        <div
          className="pointer-events-none flex-1"
          data-mochi-runway="true"
          aria-hidden="true"
        />

        {/* Right Zone: Compact Icon-First Action Cluster */}
        <div className="relative z-[1] flex items-center gap-1.5">
          <AppTooltip
            content="Quick capture"
            shortcut={formatShortcut('Alt+C', isMac)}
            side="top"
          >
            <button
              type="button"
              onClick={toggleQuickCapture}
              aria-expanded={quickCaptureOpen}
              aria-label="Quick capture"
              className={`inline-flex h-8 w-8 items-center justify-center rounded-[5px] border transition-colors duration-150 active:scale-[0.97] ${
                quickCaptureOpen
                  ? 'border-[var(--border-warm)] bg-[var(--accent-lamp-soft)] text-[var(--accent-lamp)]'
                  : 'border-[var(--border-subtle)] bg-[rgba(11,11,15,0.65)] text-[var(--ink-secondary)] hover:border-[var(--border-warm)] hover:text-[var(--ink-primary)]'
              }`}
            >
              <Plus size={16} strokeWidth={1.75} aria-hidden="true" />
            </button>
          </AppTooltip>

          <AppTooltip
            content="Desk settings"
            shortcut={formatShortcut('Mod+,', isMac)}
            side="top"
          >
            <Link
              href="/settings"
              aria-label="Desk settings"
              aria-current={pathname === '/settings' ? 'page' : undefined}
              className={`inline-flex h-8 w-8 items-center justify-center rounded-[5px] border transition-colors duration-150 active:scale-[0.97] ${
                pathname === '/settings'
                  ? 'border-[var(--border-warm)] bg-[var(--accent-lamp-soft)] text-[var(--accent-lamp)]'
                  : 'border-[var(--border-subtle)] bg-[rgba(11,11,15,0.65)] text-[var(--ink-secondary)] hover:border-[var(--border-warm)] hover:text-[var(--ink-primary)]'
              }`}
            >
              <Settings size={15} strokeWidth={1.75} aria-hidden="true" />
            </Link>
          </AppTooltip>

          <AppTooltip
            content={mochiTooltipText}
            shortcut={formatShortcut('Mod+J', isMac)}
            side="top"
          >
            <button
              type="button"
              onClick={handleToggleMochi}
              aria-expanded={chatOpen}
              aria-label="Toggle Mochi chat"
              className={`relative inline-flex h-8 w-9 items-center justify-center rounded-[5px] border transition-colors duration-150 active:scale-[0.97] ${
                chatOpen
                  ? 'border-[var(--border-warm)] bg-[var(--accent-lamp-soft)]'
                  : 'border-[var(--border-subtle)] bg-[rgba(11,11,15,0.72)] hover:border-[var(--border-warm)]'
              }`}
            >
              {mochiHeadUrl ? (
                <Image
                  src={mochiHeadUrl}
                  alt=""
                  width={16}
                  height={16}
                  unoptimized
                  aria-hidden="true"
                  className="pixel-art block h-[16px] w-[16px] select-none"
                />
              ) : (
                <span aria-hidden="true" className="block h-[16px] w-[16px]" />
              )}
              <span
                aria-hidden="true"
                className={`absolute right-1 bottom-1 h-[5px] w-[5px] ${statusDotClass}`}
              />
            </button>
          </AppTooltip>
        </div>
      </TooltipGroup>
    </footer>
  );
}
