'use client';

import { useLiveQuery } from 'dexie-react-hooks';
import { Calendar, CalendarSync, LogOut, Unlink } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useEffect, useState, type CSSProperties } from 'react';
import { setCalendarMetaStatus } from '@/components/board/board-utils';
import { usePauseLenis } from '@/components/shell/WorkspaceOverlayContext';
import { AppTooltip, TooltipGroup } from '@/components/ui/Tooltip';
import { authClient } from '@/lib/auth-client';
import { db } from '@/lib/db/dexie';
import { useToast } from '@/lib/hooks/use-toast';

interface CalendarAccountStatus {
  connected: boolean;
  hasCalendarScope: boolean;
  email: string | null;
  name: string | null;
}

export function AccountCalendarCard() {
  const router = useRouter();
  const { toast } = useToast();
  const [account, setAccount] = useState<CalendarAccountStatus | null>(null);
  const [signingOut, setSigningOut] = useState(false);
  const [reconnecting, setReconnecting] = useState(false);
  const [confirmDisconnectOpen, setConfirmDisconnectOpen] = useState(false);
  usePauseLenis(confirmDisconnectOpen);

  const calendarMeta = useLiveQuery(
    () => db._syncMeta.get('calendarStatus'),
    [],
    undefined,
  );
  const localCalendarStatus =
    typeof calendarMeta?.value === 'string' ? calendarMeta.value : null;

  // Lazy non-blocking check so Settings renders immediately from Dexie.
  useEffect(() => {
    let active = true;
    fetch('/api/calendar/sync', { method: 'GET' })
      .then(async (res) => {
        if (!res.ok) return null;
        return (await res.json()) as CalendarAccountStatus;
      })
      .then((data) => {
        if (active && data) setAccount(data);
      })
      .catch(() => {
        // Offline or unreachable; keep local status visible.
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (!confirmDisconnectOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.stopPropagation();
        setConfirmDisconnectOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [confirmDisconnectOpen]);

  async function handleSignOut() {
    setSigningOut(true);
    try {
      await authClient.signOut();
      router.replace('/login');
    } finally {
      setSigningOut(false);
    }
  }

  async function handleReconnectCalendar() {
    setReconnecting(true);
    try {
      await setCalendarMetaStatus('connected');
      await authClient.signIn.social({
        provider: 'google',
        callbackURL: '/board?reconnected=1',
      });
    } finally {
      setReconnecting(false);
    }
  }

  async function handleDisconnectCalendar() {
    await setCalendarMetaStatus('disconnected');
    setConfirmDisconnectOpen(false);
    toast({
      message: 'Google Calendar disconnected. Future task updates stay local.',
      durationMs: 4000,
    });
  }

  const isDisconnected = localCalendarStatus === 'disconnected';
  const needsReconnect =
    localCalendarStatus === 'reconnect_needed' ||
    (account !== null && (!account.connected || !account.hasCalendarScope));
  const isConnected = !isDisconnected && !needsReconnect;

  return (
    <section
      id="calendar"
      data-reveal-card
      style={{ '--reveal-radius': '10px' } as CSSProperties}
      className="reveal-card space-y-3 rounded-[10px] border border-[var(--border-subtle)] bg-[var(--bg-glass)] p-4 backdrop-blur-md"
    >
      <TooltipGroup>
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0 space-y-1">
            <h2 className="font-pixel text-[10px] leading-[1.2] font-normal tracking-[0.06em] text-[var(--ink-muted)] uppercase">
              ACCOUNT &amp; CALENDAR
            </h2>
            <p className="truncate text-[14px] font-medium text-[var(--ink-primary)]">
              {account?.name || 'Workspace owner'}
            </p>
            {account?.email ? (
              <p className="truncate font-mono text-[11.5px] text-[var(--ink-secondary)]">
                {account.email}
              </p>
            ) : null}
          </div>

          <AppTooltip content="Sign out">
            <button
              type="button"
              disabled={signingOut}
              aria-label="Sign out"
              onClick={() => void handleSignOut()}
              className="inline-flex h-7 w-7 shrink-0 cursor-pointer items-center justify-center rounded-[6px] border border-[var(--border-subtle)] bg-transparent text-[var(--ink-secondary)] transition-colors duration-150 hover:border-[rgba(238,123,123,0.35)] hover:bg-[var(--state-danger-bg)] hover:text-[var(--state-danger)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--border-focus)] active:scale-[0.96] disabled:opacity-60"
            >
              <LogOut size={14} strokeWidth={1.75} aria-hidden="true" />
            </button>
          </AppTooltip>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2.5 border-t border-[var(--border-subtle)] pt-3">
          <div className="flex min-w-0 items-center gap-2 text-[12.5px]">
            <span
              aria-hidden="true"
              className={`h-2 w-2 shrink-0 rounded-full ${
                isConnected
                  ? 'bg-[var(--state-success)]'
                  : 'bg-[var(--state-warn)]'
              }`}
            />
            <Calendar
              size={14}
              strokeWidth={1.75}
              className="shrink-0 text-[var(--ink-secondary)]"
              aria-hidden="true"
            />
            <span className="truncate text-[var(--ink-primary)]">
              {isDisconnected
                ? 'Disconnected · updates stay local'
                : needsReconnect
                  ? 'Session expired · reconnect needed'
                  : 'In Google Calendar'}
            </span>
          </div>

          {isConnected ? (
            <AppTooltip content="Disconnect Google Calendar">
              <button
                type="button"
                aria-label="Disconnect Google Calendar"
                onClick={() => setConfirmDisconnectOpen(true)}
                className="inline-flex h-7 w-7 shrink-0 cursor-pointer items-center justify-center rounded-[6px] border border-[var(--border-subtle)] bg-[var(--bg-inset)] text-[var(--ink-secondary)] transition-colors duration-150 hover:border-[var(--border-warm)] hover:text-[var(--ink-primary)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--border-focus)] active:scale-[0.96]"
              >
                <Unlink size={13.5} strokeWidth={1.75} aria-hidden="true" />
              </button>
            </AppTooltip>
          ) : (
            <AppTooltip content="Reconnect Google Calendar">
              <button
                type="button"
                disabled={reconnecting}
                onClick={() => void handleReconnectCalendar()}
                className="inline-flex h-7 shrink-0 cursor-pointer items-center gap-1.5 rounded-[6px] bg-[var(--accent-lamp)] px-2.5 text-[12px] font-semibold text-[var(--ink-on-lamp)] transition-colors duration-150 hover:bg-[var(--accent-lamp-hover)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--border-focus)] active:scale-[0.97] disabled:opacity-60"
              >
                <CalendarSync size={13} strokeWidth={1.85} aria-hidden="true" />
                <span>Reconnect</span>
              </button>
            </AppTooltip>
          )}
        </div>
      </TooltipGroup>

      {confirmDisconnectOpen ? (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="disconnect-calendar-title"
          className="fixed inset-0 z-[var(--z-modal)] flex items-center justify-center bg-[rgba(0,0,0,0.72)] p-4"
          onClick={(event) => {
            if (event.target === event.currentTarget) {
              setConfirmDisconnectOpen(false);
            }
          }}
        >
          <div className="w-full max-w-[420px] space-y-4 rounded-[12px] border border-[var(--border-default)] bg-[var(--bg-elevated)] p-6 shadow-[0_20px_48px_rgba(4,7,13,0.65)]">
            <div className="space-y-2">
              <h3
                id="disconnect-calendar-title"
                className="text-[16px] font-semibold text-[var(--ink-primary)]"
              >
                Disconnect Google Calendar?
              </h3>
              <p className="text-[13.5px] leading-[1.5] text-[var(--ink-secondary)]">
                Existing calendar events remain in Google Calendar, and future task updates will stay local.
              </p>
            </div>

            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setConfirmDisconnectOpen(false)}
                className="h-8 cursor-pointer rounded-[7px] border border-[var(--border-default)] bg-transparent px-3 text-[13px] font-medium text-[var(--ink-secondary)] transition-colors duration-150 hover:text-[var(--ink-primary)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--border-focus)] active:scale-[0.97]"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => void handleDisconnectCalendar()}
                className="h-8 cursor-pointer rounded-[7px] bg-[var(--state-danger)] px-3 text-[13px] font-semibold text-[var(--ink-on-lamp)] transition-opacity duration-150 hover:opacity-90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--border-focus)] active:scale-[0.97]"
              >
                Disconnect calendar
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </section>
  );
}
