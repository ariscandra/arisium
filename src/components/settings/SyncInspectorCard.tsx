'use client';

import { useLiveQuery } from 'dexie-react-hooks';
import { ChevronDown, ChevronRight, RefreshCw } from 'lucide-react';
import { useState, type CSSProperties } from 'react';
import { formatRelativeTime } from '@/components/desk/pin-utils';
import { useSync } from '@/components/shell/SyncProvider';
import { AppTooltip, TooltipGroup } from '@/components/ui/Tooltip';
import { db } from '@/lib/db/dexie';

export function SyncInspectorCard() {
  const { sync, triggerSync } = useSync();
  const [queueExpanded, setQueueExpanded] = useState(false);

  const outboxItems = useLiveQuery(
    () => db._outbox.orderBy('createdAt').toArray(),
    [],
    [],
  );

  const counts = useLiveQuery(
    async () => {
      const [pins, books, notes, tasks] = await Promise.all([
        db.pins.filter((item) => item.deletedAt === null).count(),
        db.documents.filter((item) => item.deletedAt === null).count(),
        db.notes.filter((item) => item.deletedAt === null).count(),
        db.tasks.filter((item) => item.deletedAt === null).count(),
      ]);
      return { pins, books, notes, tasks };
    },
    [],
    { pins: 0, books: 0, notes: 0, tasks: 0 },
  );

  const isOffline =
    sync.status === 'offline' ||
    (typeof navigator !== 'undefined' && navigator.onLine === false);
  const isSyncing = sync.status === 'syncing';

  const statusLabel = isOffline
    ? 'Offline'
    : sync.status === 'error'
      ? 'Retry needed'
      : sync.status === 'auth_expired'
        ? 'Sign in'
        : isSyncing
          ? 'Syncing'
          : 'Synced';

  const lastSyncedLabel =
    sync.lastSyncedAt > 0
      ? formatRelativeTime(sync.lastSyncedAt)
      : 'Not synced';

  return (
    <section
      id="sync"
      data-reveal-card
      style={{ '--reveal-radius': '10px' } as CSSProperties}
      className="reveal-card space-y-3 rounded-[10px] border border-[var(--border-subtle)] bg-[var(--bg-glass)] p-4 backdrop-blur-md"
    >
      <div className="flex items-center justify-between gap-2">
        <h2 className="font-pixel text-[10px] leading-[1.2] font-normal tracking-[0.06em] text-[var(--ink-muted)] uppercase">
          LOCAL SYNC &amp; STORAGE
        </h2>
        <TooltipGroup>
          <AppTooltip content={isSyncing ? 'Syncing' : 'Sync now'}>
            <button
              type="button"
              disabled={isSyncing}
              aria-label="Sync now"
              onClick={() => void triggerSync()}
              className="inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-[6px] border border-[var(--border-subtle)] bg-[var(--bg-inset)] text-[var(--ink-secondary)] transition-colors duration-150 hover:border-[var(--border-warm)] hover:text-[var(--ink-primary)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--border-focus)] active:scale-[0.96] disabled:cursor-default disabled:opacity-50"
            >
              <RefreshCw
                size={13.5}
                strokeWidth={1.75}
                className={
                  isSyncing ? 'motion-safe:rotate-180 transition-transform duration-500' : ''
                }
                aria-hidden="true"
              />
            </button>
          </AppTooltip>
        </TooltipGroup>
      </div>

      <dl className="grid grid-cols-3 gap-2">
        <div className="rounded-[7px] border border-[var(--border-subtle)] bg-[var(--bg-inset)] px-2.5 py-2">
          <dt className="text-[10.5px] font-semibold tracking-[0.06em] text-[var(--ink-muted)] uppercase">
            STATUS
          </dt>
          <dd className="mt-0.5 flex items-center gap-1.5 font-mono text-[12px] text-[var(--ink-primary)]">
            <span
              aria-hidden="true"
              className={`h-1.5 w-1.5 shrink-0 rounded-full ${
                isOffline
                  ? 'bg-[var(--state-warn)]'
                  : sync.status === 'error' || sync.status === 'auth_expired'
                    ? 'bg-[var(--state-danger)]'
                    : 'bg-[var(--state-success)]'
              }`}
            />
            <span className="truncate">{statusLabel}</span>
          </dd>
        </div>

        <div className="rounded-[7px] border border-[var(--border-subtle)] bg-[var(--bg-inset)] px-2.5 py-2">
          <dt className="text-[10.5px] font-semibold tracking-[0.06em] text-[var(--ink-muted)] uppercase">
            LAST SYNCED
          </dt>
          <dd className="tnum mt-0.5 truncate font-mono text-[12px] text-[var(--ink-primary)]">
            {lastSyncedLabel}
          </dd>
        </div>

        <div className="rounded-[7px] border border-[var(--border-subtle)] bg-[var(--bg-inset)] px-2.5 py-2">
          <dt className="text-[10.5px] font-semibold tracking-[0.06em] text-[var(--ink-muted)] uppercase">
            QUEUE
          </dt>
          <dd className="tnum mt-0.5 font-mono text-[12px] text-[var(--ink-primary)]">
            {outboxItems.length}
          </dd>
        </div>
      </dl>

      <p className="tnum border-t border-[var(--border-subtle)] pt-2 font-mono text-[11.5px] text-[var(--ink-muted)]">
        {counts.pins} pins · {counts.books} books · {counts.notes} notes ·{' '}
        {counts.tasks} tasks
      </p>

      {outboxItems.length > 0 ? (
        <div className="border-t border-[var(--border-subtle)] pt-2">
          <button
            type="button"
            aria-expanded={queueExpanded}
            onClick={() => setQueueExpanded((prev) => !prev)}
            className="inline-flex cursor-pointer items-center gap-1.5 text-[12.5px] font-medium text-[var(--ink-secondary)] transition-colors duration-150 hover:text-[var(--ink-primary)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--border-focus)]"
          >
            {queueExpanded ? (
              <ChevronDown size={13.5} strokeWidth={1.75} aria-hidden="true" />
            ) : (
              <ChevronRight size={13.5} strokeWidth={1.75} aria-hidden="true" />
            )}
            <span className="tnum">View sync queue ({outboxItems.length})</span>
          </button>

          {queueExpanded ? (
            <ul
              data-lenis-prevent
              className="mt-2 max-h-[180px] space-y-1 overflow-y-auto rounded-[7px] border border-[var(--border-subtle)] bg-[var(--bg-inset)] p-2"
            >
              {outboxItems.map((entry) => (
                <li
                  key={entry.id}
                  className="flex items-center justify-between gap-2 rounded-[5px] px-2 py-1 font-mono text-[11px] text-[var(--ink-secondary)]"
                >
                  <span className="truncate">
                    {entry.op} · {entry.entity} · {entry.entityId.slice(0, 8)}
                  </span>
                  <span className="tnum shrink-0 text-[var(--ink-muted)]">
                    attempts {entry.attempts}
                  </span>
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}
