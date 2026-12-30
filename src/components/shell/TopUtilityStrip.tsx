'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useLiveQuery } from 'dexie-react-hooks';
import {
  CalendarSync,
  CloudCheck,
  CloudOff,
  RefreshCw,
  Search,
  Settings,
} from 'lucide-react';
import { useSync } from '@/components/shell/SyncProvider';
import { useWorkspaceOverlays } from '@/components/shell/WorkspaceOverlayContext';
import { AppTooltip, TooltipGroup } from '@/components/ui/Tooltip';
import { authClient } from '@/lib/auth-client';
import { db } from '@/lib/db/dexie';
import { formatShortcut, useIsMac } from '@/lib/hooks/use-hotkey';
import { useBackgroundImports } from '@/lib/import/background-import';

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
  const activeImports = useBackgroundImports();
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
          shortLabel: 'Offline',
          tooltip: 'Offline · changes saved locally',
          ariaLabel: 'Sync status: Offline. Check sync now',
          degraded: true,
          Icon: CloudOff,
        };
      case 'auth_expired':
        return {
          dotClass: 'bg-[var(--state-warn)]',
          shortLabel: 'Sign in',
          tooltip: 'Session expired · Sign in to resume sync',
          ariaLabel: 'Session expired. Sign in',
          degraded: true,
          Icon: CloudOff,
        };
      case 'error':
        return {
          dotClass: 'bg-[var(--state-danger)]',
          shortLabel: 'Sync retry',
          tooltip: 'Sync failed · Click to retry',
          ariaLabel: 'Sync status: Sync retry. Retry sync now',
          degraded: true,
          Icon: RefreshCw,
        };
      case 'syncing':
        return {
          dotClass: 'bg-[var(--accent-lamp)]',
          shortLabel: 'Syncing',
          tooltip: 'Syncing local changes',
          ariaLabel: 'Sync status: Syncing',
          degraded: false,
          Icon: RefreshCw,
        };
      default:
        return {
          dotClass: 'bg-[var(--state-success)]',
          shortLabel: 'Synced',
          tooltip:
            sync.pendingCount > 0
              ? `Saved locally · ${sync.pendingCount} pending · Click to sync`
              : 'Synced · Click to sync now',
          ariaLabel:
            sync.pendingCount > 0
              ? `Sync status: Saved locally, ${sync.pendingCount} pending. Sync now`
              : 'Sync status: Synced. Check sync now',
          degraded: false,
          Icon: CloudCheck,
        };
    }
  })();

  const SyncIcon = syncVisual.Icon;

  return (
    <header
      className="top-utility-strip sticky top-0 z-[var(--z-sticky)] h-[44px] w-full border-b border-[var(--border-subtle)] bg-[var(--bg-glass-bar)] backdrop-blur-md"
      aria-label="Workspace utility bar"
    >
      <div className="mx-auto flex h-full max-w-[1280px] items-center justify-between px-4 lg:px-10">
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
              className="pixel-art h-[24px] w-auto select-none"
              fetchPriority="high"
            />
          </picture>
        </Link>

        <TooltipGroup delay={300} closeDelay={80}>
          <div className="flex items-center gap-2">
            <AppTooltip
              content="Command palette"
              shortcut={formatShortcut('Mod+K', isMac)}
              side="bottom"
            >
              <button
                type="button"
                onClick={openCommandPalette}
                aria-label="Open command palette"
                className="inline-flex h-7 items-center gap-1.5 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-desk)] px-2 text-[12px] font-medium text-[var(--ink-secondary)] transition-colors duration-150 hover:border-[var(--border-default)] hover:bg-[var(--bg-surface)] hover:text-[var(--ink-primary)] active:scale-[0.97]"
              >
                <Search size={14} strokeWidth={1.75} aria-hidden="true" />
                <kbd className="tnum rounded border border-[var(--border-subtle)] bg-[var(--bg-inset)] px-1 py-0.5 font-mono text-[10.5px] font-normal text-[var(--ink-muted)]">
                  {formatShortcut('Mod+K', isMac)}
                </kbd>
              </button>
            </AppTooltip>

            {activeImports.length > 0 ? (
              <AppTooltip
                content={`Importing ${activeImports.map((j) => j.hostLabel).join(', ')} in background`}
                side="bottom"
              >
                <Link
                  href="/library"
                  aria-label={
                    activeImports.length === 1
                      ? `Importing from ${activeImports[0].hostLabel}`
                      : `Importing ${activeImports.length} items`
                  }
                  className="tnum inline-flex h-7 items-center gap-1.5 rounded-full border border-[var(--border-warm)] bg-[var(--accent-lamp-soft)] px-2.5 text-[12px] font-medium whitespace-nowrap text-[var(--accent-lamp)] transition-colors duration-150 hover:bg-[rgba(242,184,102,0.2)]"
                >
                  <span
                    className="h-1.5 w-1.5 rounded-full bg-[var(--accent-lamp)] animate-pulse"
                    aria-hidden="true"
                  />
                  <span>
                    {activeImports.length === 1
                      ? 'Importing...'
                      : `Importing (${activeImports.length})`}
                  </span>
                </Link>
              </AppTooltip>
            ) : null}

            {calendarNeedsReconnect ? (
              <AppTooltip content="Reconnect Google Calendar" side="bottom">
                <button
                  type="button"
                  onClick={() =>
                    void authClient.signIn.social({
                      provider: 'google',
                      callbackURL: '/board?reconnected=1',
                    })
                  }
                  aria-label="Reconnect Google Calendar"
                  className="inline-flex h-7 items-center gap-1.5 rounded-full border border-[var(--border-warm)] bg-[var(--state-warn-bg)] px-2.5 text-[12px] font-medium whitespace-nowrap text-[var(--accent-lamp)] transition-colors duration-150 hover:bg-[rgba(242,184,102,0.22)] active:scale-[0.97]"
                >
                  <CalendarSync size={14} strokeWidth={1.75} aria-hidden="true" />
                  <span>Reconnect</span>
                </button>
              </AppTooltip>
            ) : null}

            {sync.status === 'auth_expired' ? (
              <AppTooltip content={syncVisual.tooltip} side="bottom">
                <Link
                  href="/login"
                  aria-label={syncVisual.ariaLabel}
                  className="inline-flex h-7 items-center gap-1.5 rounded-full border border-[var(--border-warm)] bg-[var(--state-warn-bg)] px-2.5 text-[12px] font-medium text-[var(--accent-lamp)]"
                >
                  <span
                    className={`h-1.5 w-1.5 rounded-full ${syncVisual.dotClass}`}
                    aria-hidden="true"
                  />
                  <span>Sign in</span>
                </Link>
              </AppTooltip>
            ) : syncVisual.degraded ? (
              <AppTooltip content={syncVisual.tooltip} side="bottom">
                <button
                  type="button"
                  onClick={() => void triggerSync()}
                  aria-label={syncVisual.ariaLabel}
                  className={`tnum inline-flex h-7 items-center gap-1.5 rounded-full border px-2.5 text-[12px] font-medium whitespace-nowrap transition-colors duration-150 active:scale-[0.97] ${
                    sync.status === 'error'
                      ? 'border-[var(--state-danger)] bg-[var(--state-danger-bg)] text-[var(--state-danger)]'
                      : 'border-[var(--border-warm)] bg-[var(--state-warn-bg)] text-[var(--accent-lamp)]'
                  }`}
                >
                  <SyncIcon size={14} strokeWidth={1.75} aria-hidden="true" />
                  <span>{syncVisual.shortLabel}</span>
                  <span
                    className={`h-1.5 w-1.5 rounded-full ${syncVisual.dotClass}`}
                    aria-hidden="true"
                  />
                </button>
              </AppTooltip>
            ) : (
              <AppTooltip content={syncVisual.tooltip} side="bottom">
                <button
                  type="button"
                  onClick={() => void triggerSync()}
                  aria-label="Sync status"
                  className="relative inline-flex h-7 w-7 items-center justify-center rounded-md border border-transparent text-[var(--ink-secondary)] transition-colors duration-150 hover:border-[var(--border-subtle)] hover:bg-[var(--bg-surface)] hover:text-[var(--ink-primary)] active:scale-[0.97]"
                >
                  <SyncIcon size={15} strokeWidth={1.75} aria-hidden="true" />
                  <span
                    className={`absolute right-1 bottom-1 h-[6px] w-[6px] rounded-full ${syncVisual.dotClass}`}
                    aria-hidden="true"
                  />
                </button>
              </AppTooltip>
            )}

            <AppTooltip
              content="Desk settings"
              shortcut={formatShortcut('Mod+,', isMac)}
              side="bottom"
            >
              <Link
                href="/settings"
                aria-label="Desk settings"
                className={`inline-flex h-7 w-7 items-center justify-center rounded-md border transition-colors duration-150 active:scale-[0.97] ${
                  pathname === '/settings'
                    ? 'border-[var(--border-warm)] bg-[var(--accent-lamp-soft)] text-[var(--accent-lamp)]'
                    : 'border-transparent text-[var(--ink-secondary)] hover:border-[var(--border-subtle)] hover:bg-[var(--bg-surface)] hover:text-[var(--ink-primary)]'
                }`}
              >
                <Settings size={15} strokeWidth={1.75} aria-hidden="true" />
              </Link>
            </AppTooltip>
          </div>
        </TooltipGroup>
      </div>
    </header>
  );
}
