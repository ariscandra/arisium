'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useLiveQuery } from 'dexie-react-hooks';
import { Search, Settings } from 'lucide-react';
import { useSync } from '@/components/shell/SyncProvider';
import { useWorkspaceOverlays } from '@/components/shell/WorkspaceOverlayContext';
import { authClient } from '@/lib/auth-client';
import { db } from '@/lib/db/dexie';
import { formatShortcut, useIsMac } from '@/lib/hooks/use-hotkey';

function isFocusedStudioRoute(pathname: string): boolean {
  return (
    (pathname.startsWith('/library/') && pathname !== '/library') ||
    (pathname.startsWith('/notes/') && pathname !== '/notes')
  );
}

export function TopUtilityStrip() {
  const pathname = usePathname();
  const { sync, triggerSync } = useSync();
  const { openCommandPalette } = useWorkspaceOverlays();
  const isMac = useIsMac();
  const calendarStatusMeta = useLiveQuery(
    () => db._syncMeta.get('calendarStatus'),
    [],
  );
  const calendarNeedsReconnect =
    calendarStatusMeta?.value === 'reconnect_needed';

  if (isFocusedStudioRoute(pathname)) {
    return null;
  }

  const syncVisual = (() => {
    switch (sync.status) {
      case 'offline':
        return {
          dotClass: 'bg-[var(--state-warn)]',
          label: 'Offline · saved locally',
        };
      case 'auth_expired':
        return {
          dotClass: 'bg-[var(--state-warn)]',
          label: 'Session expired',
        };
      case 'error':
        return {
          dotClass: 'bg-[var(--state-danger)]',
          label: 'Sync retry',
        };
      case 'syncing':
        return {
          dotClass: 'bg-[var(--accent-lamp)]',
          label: 'Syncing',
        };
      default:
        return {
          dotClass: 'bg-[var(--state-success)]',
          label:
            sync.pendingCount > 0
              ? `Saved locally · ${sync.pendingCount}`
              : 'Synced',
        };
    }
  })();

  return (
    <header
      className="top-utility-strip sticky top-0 z-[var(--z-sticky)] h-[44px] w-full border-b border-[var(--border-subtle)] bg-[rgba(16,20,29,0.88)] backdrop-blur-md"
      aria-label="Workspace utility bar"
    >
      <div className="mx-auto flex h-full max-w-[1360px] items-center justify-between px-4 lg:px-9">
        <Link
          href="/"
          className="inline-flex items-center rounded py-1 focus-visible:outline-2"
          aria-label="arisium study desk"
        >
          <picture>
            <source srcSet="/brand/logo-full.webp" type="image/webp" />
            <img
              src="/brand/logo-full.png"
              alt="arisium"
              width={64}
              height={26}
              className="pixel-art h-[26px] w-auto select-none"
              fetchPriority="high"
            />
          </picture>
        </Link>

        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={openCommandPalette}
            title={`Command palette (${formatShortcut('Mod+K', isMac)})`}
            className="inline-flex h-7 items-center gap-2 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-desk)] px-2.5 text-[13px] font-medium text-[var(--ink-secondary)] transition-colors duration-150 hover:border-[var(--border-default)] hover:bg-[var(--bg-surface)] hover:text-[var(--ink-primary)] active:scale-[0.97]"
          >
            <Search size={14} strokeWidth={1.75} aria-hidden="true" />
            <span>Search</span>
            <kbd className="tnum rounded border border-[var(--border-subtle)] bg-[var(--bg-inset)] px-1.5 py-0.5 font-mono text-[11px] font-normal text-[var(--ink-muted)]">
              {formatShortcut('Mod+K', isMac)}
            </kbd>
          </button>

          {calendarNeedsReconnect ? (
            <button
              type="button"
              onClick={() =>
                void authClient.signIn.social({
                  provider: 'google',
                  callbackURL: '/board?reconnected=1',
                })
              }
              title="Reconnect Google Calendar"
              className="inline-flex h-7 items-center gap-2 rounded-full border border-[var(--border-warm)] bg-[var(--state-warn-bg)] px-2.5 text-[12px] font-medium whitespace-nowrap text-[var(--accent-lamp)] transition-colors duration-150 hover:bg-[rgba(239,184,104,0.22)] active:scale-[0.97]"
            >
              <span
                className="h-1.5 w-1.5 rounded-full bg-[var(--state-warn)]"
                aria-hidden="true"
              />
              <span>Reconnect calendar</span>
            </button>
          ) : null}

          {sync.status === 'auth_expired' ? (
            <Link
              href="/login"
              className="inline-flex h-7 items-center gap-2 rounded-full border border-[var(--border-warm)] bg-[var(--state-warn-bg)] px-2.5 text-[12px] font-medium text-[var(--accent-lamp)]"
            >
              <span
                className={`h-1.5 w-1.5 rounded-full ${syncVisual.dotClass}`}
                aria-hidden="true"
              />
              <span>Sign in</span>
            </Link>
          ) : (
            <button
              type="button"
              onClick={() => void triggerSync()}
              className="tnum inline-flex h-7 items-center gap-2 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-desk)] px-2.5 text-[12px] text-[var(--ink-secondary)] transition-colors duration-150 hover:border-[var(--border-default)] hover:text-[var(--ink-primary)]"
              title="Check sync now"
            >
              <span
                className={`h-1.5 w-1.5 rounded-full ${syncVisual.dotClass}`}
                aria-hidden="true"
              />
              <span className="whitespace-nowrap">{syncVisual.label}</span>
            </button>
          )}

          <Link
            href="/settings"
            aria-label="Settings"
            title="Settings"
            className={`inline-flex h-7 w-7 items-center justify-center rounded-md border transition-colors duration-150 ${
              pathname === '/settings'
                ? 'border-[var(--border-warm)] bg-[var(--accent-lamp-soft)] text-[var(--accent-lamp)]'
                : 'border-transparent text-[var(--ink-secondary)] hover:border-[var(--border-subtle)] hover:bg-[var(--bg-surface)] hover:text-[var(--ink-primary)]'
            }`}
          >
            <Settings size={16} strokeWidth={1.75} aria-hidden="true" />
          </Link>
        </div>
      </div>
    </header>
  );
}
