'use client';

import { CalendarX2, X } from 'lucide-react';
import { authClient } from '@/lib/auth-client';
import { useState } from 'react';

export interface CalendarReconnectBannerProps {
  onDismiss: () => void;
}

export function CalendarReconnectBanner({
  onDismiss,
}: CalendarReconnectBannerProps) {
  const [redirecting, setRedirecting] = useState(false);

  async function handleReconnect() {
    setRedirecting(true);
    try {
      await authClient.signIn.social({
        provider: 'google',
        callbackURL: '/board?reconnected=1',
      });
    } finally {
      setRedirecting(false);
    }
  }

  return (
    <div
      role="status"
      className="flex flex-wrap items-center justify-between gap-3 rounded-[8px] border border-[var(--border-warm)] bg-[var(--state-warn-bg)] px-3.5 py-2.5 text-[13px] text-[var(--ink-primary)]"
    >
      <div className="flex min-w-0 items-center gap-2.5">
        <CalendarX2
          size={15}
          strokeWidth={1.75}
          className="shrink-0 text-[var(--state-warn)]"
          aria-hidden="true"
        />
        <span>
          Google Calendar session expired. Tasks remain saved locally.
        </span>
      </div>

      <div className="flex items-center gap-2">
        <button
          type="button"
          disabled={redirecting}
          onClick={() => void handleReconnect()}
          className="h-7 cursor-pointer rounded-[6px] bg-[var(--accent-lamp)] px-2.5 text-[12.5px] font-semibold text-[var(--ink-on-lamp)] transition-colors duration-150 hover:bg-[var(--accent-lamp-hover)] active:scale-[0.97] disabled:opacity-60"
        >
          Reconnect Google Calendar
        </button>
        <button
          type="button"
          aria-label="Dismiss calendar notice"
          onClick={onDismiss}
          className="flex h-7 w-7 cursor-pointer items-center justify-center rounded-[6px] text-[var(--ink-secondary)] transition-colors duration-150 hover:bg-[rgba(255,255,255,0.06)] hover:text-[var(--ink-primary)] active:scale-[0.97]"
        >
          <X size={14} strokeWidth={1.75} aria-hidden="true" />
        </button>
      </div>
    </div>
  );
}
