'use client';

import { useLiveQuery } from 'dexie-react-hooks';
import { Calendar, LogOut } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import {
  setCalendarMetaStatus,
} from '@/components/board/board-utils';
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
        // Offline or unreachable — keep local status visible
      });
    return () => {
      active = false;
    };
  }, []);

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
      message:
        'Google Calendar disconnected. Future task updates stay local.',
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
      className="space-y-4 rounded-[10px] border border-[var(--border-default)] bg-[var(--bg-surface)] px-6 py-5"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1">
          <h2 className="text-[11px] font-semibold tracking-[0.07em] text-[var(--ink-muted)] uppercase">
            ACCOUNT &amp; GOOGLE CALENDAR
          </h2>
          <p className="text-[14.5px] font-medium text-[var(--ink-primary)]">
            {account?.name || 'Workspace owner'}
          </p>
          {account?.email ? (
            <p className="font-mono text-[12px] text-[var(--ink-secondary)]">
              {account.email}
            </p>
          ) : null}
        </div>

        <button
          type="button"
          disabled={signingOut}
          onClick={() => void handleSignOut()}
          className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-[7px] border border-[var(--border-subtle)] bg-transparent px-3 text-[13px] font-medium text-[var(--state-danger)] transition-colors duration-150 hover:bg-[var(--state-danger-bg)] active:scale-[0.97] disabled:opacity-60"
        >
          <LogOut size={13.5} strokeWidth={1.75} aria-hidden="true" />
          <span>Sign out</span>
        </button>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[var(--border-subtle)] pt-4">
        <div className="flex min-w-0 items-center gap-2.5 text-[13.5px]">
          <span
            aria-hidden="true"
            className={`h-2 w-2 shrink-0 rounded-full ${
              isConnected
                ? 'bg-[var(--state-success)]'
                : 'bg-[var(--state-warn)]'
            }`}
          />
          <Calendar
            size={15}
            strokeWidth={1.75}
            className="shrink-0 text-[var(--ink-secondary)]"
            aria-hidden="true"
          />
          <span className="text-[var(--ink-primary)]">
            {isDisconnected
              ? 'Disconnected. Future task updates stay local.'
              : needsReconnect
                ? 'Session expired. Reconnect to resume task push.'
                : 'Connected to primary Google Calendar'}
          </span>
        </div>

        {isConnected ? (
          <button
            type="button"
            onClick={() => setConfirmDisconnectOpen(true)}
            className="h-8 cursor-pointer rounded-[7px] border border-[var(--border-default)] bg-[var(--bg-elevated)] px-3 text-[13px] font-medium text-[var(--ink-secondary)] transition-colors duration-150 hover:border-[var(--border-warm)] hover:text-[var(--ink-primary)] active:scale-[0.97]"
          >
            Disconnect calendar
          </button>
        ) : (
          <button
            type="button"
            disabled={reconnecting}
            onClick={() => void handleReconnectCalendar()}
            className="h-8 cursor-pointer rounded-[7px] bg-[var(--accent-lamp)] px-3 text-[13px] font-semibold text-[var(--ink-on-lamp)] transition-colors duration-150 hover:bg-[var(--accent-lamp-hover)] active:scale-[0.97] disabled:opacity-60"
          >
            Reconnect Google Calendar
          </button>
        )}
      </div>

      {confirmDisconnectOpen ? (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="disconnect-calendar-title"
          className="fixed inset-0 z-[var(--z-modal)] flex items-center justify-center bg-[rgba(8,10,16,0.72)] p-4"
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
                className="h-8 cursor-pointer rounded-[7px] border border-[var(--border-default)] bg-transparent px-3 text-[13px] font-medium text-[var(--ink-secondary)] transition-colors duration-150 hover:text-[var(--ink-primary)] active:scale-[0.97]"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => void handleDisconnectCalendar()}
                className="h-8 cursor-pointer rounded-[7px] bg-[var(--state-danger)] px-3 text-[13px] font-semibold text-[var(--ink-on-lamp)] transition-opacity duration-150 hover:opacity-90 active:scale-[0.97]"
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
