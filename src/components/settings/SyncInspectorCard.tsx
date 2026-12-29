'use client';

import { useLiveQuery } from 'dexie-react-hooks';
import { ChevronDown, ChevronRight, RefreshCw } from 'lucide-react';
import { useState } from 'react';
import { formatRelativeTime } from '@/components/desk/pin-utils';
import { useSync } from '@/components/shell/SyncProvider';
import { db } from '@/lib/db/dexie';

export function SyncInspectorCard() {
  const { sync, triggerSync } = useSync();
  const [queueExpanded, setQueueExpanded] = useState(false);

  const outboxItems = useLiveQuery(
    () => db._outbox.orderBy('createdAt').toArray(),
    [],
    [],
  );

  const isOffline =
    sync.status === 'offline' ||
    (typeof navigator !== 'undefined' && navigator.onLine === false);
  const isSyncing = sync.status === 'syncing';

  const lastSyncedLabel =
    sync.lastSyncedAt > 0
      ? formatRelativeTime(sync.lastSyncedAt)
      : 'Not synced yet';

  return (
    <section
      id="sync"
      className="space-y-4 rounded-[10px] border border-[var(--border-default)] bg-[var(--bg-surface)] px-6 py-5"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-[11px] font-semibold tracking-[0.07em] text-[var(--ink-muted)] uppercase">
          LOCAL SYNC &amp; STORAGE
        </h2>
        <button
          type="button"
          disabled={isSyncing}
          onClick={() => void triggerSync()}
          className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-[7px] border border-[var(--border-default)] bg-[var(--bg-elevated)] px-3 text-[13px] font-medium text-[var(--ink-primary)] transition-colors duration-150 hover:border-[var(--border-warm)] active:scale-[0.97] disabled:cursor-default disabled:opacity-60"
        >
          <RefreshCw size={13.5} strokeWidth={1.75} aria-hidden="true" />
          <span>{isSyncing ? 'Syncing' : 'Sync now'}</span>
        </button>
      </div>

      <dl className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <div className="rounded-[7px] border border-[var(--border-subtle)] bg-[var(--bg-inset)] px-3.5 py-2.5">
          <dt className="text-[11px] font-semibold tracking-[0.07em] text-[var(--ink-muted)] uppercase">
            LAST SYNCED
          </dt>
          <dd className="tnum mt-1 font-mono text-[13px] text-[var(--ink-primary)]">
            {lastSyncedLabel}
          </dd>
        </div>

        <div className="rounded-[7px] border border-[var(--border-subtle)] bg-[var(--bg-inset)] px-3.5 py-2.5">
          <dt className="text-[11px] font-semibold tracking-[0.07em] text-[var(--ink-muted)] uppercase">
            PENDING CHANGES
          </dt>
          <dd className="tnum mt-1 font-mono text-[13px] text-[var(--ink-primary)]">
            {outboxItems.length}
          </dd>
        </div>

        <div className="rounded-[7px] border border-[var(--border-subtle)] bg-[var(--bg-inset)] px-3.5 py-2.5">
          <dt className="text-[11px] font-semibold tracking-[0.07em] text-[var(--ink-muted)] uppercase">
            CONNECTION
          </dt>
          <dd className="mt-1 flex items-center gap-2 font-mono text-[13px] text-[var(--ink-primary)]">
            <span
              aria-hidden="true"
              className={`h-2 w-2 rounded-full ${
                isOffline
                  ? 'bg-[var(--state-warn)]'
                  : sync.status === 'error'
                    ? 'bg-[var(--state-danger)]'
                    : 'bg-[var(--state-success)]'
              }`}
            />
            <span>{isOffline ? 'Offline' : 'Online'}</span>
          </dd>
        </div>
      </dl>

      {outboxItems.length > 0 ? (
        <div className="border-t border-[var(--border-subtle)] pt-3">
          <button
            type="button"
            aria-expanded={queueExpanded}
            onClick={() => setQueueExpanded((prev) => !prev)}
            className="inline-flex cursor-pointer items-center gap-1.5 text-[13px] font-medium text-[var(--ink-secondary)] transition-colors duration-150 hover:text-[var(--ink-primary)]"
          >
            {queueExpanded ? (
              <ChevronDown size={14} strokeWidth={1.75} aria-hidden="true" />
            ) : (
              <ChevronRight size={14} strokeWidth={1.75} aria-hidden="true" />
            )}
            <span className="tnum">View sync queue ({outboxItems.length})</span>
          </button>

          {queueExpanded ? (
            <ul
              data-lenis-prevent
              className="mt-2.5 max-h-[220px] space-y-1.5 overflow-y-auto rounded-[7px] border border-[var(--border-subtle)] bg-[var(--bg-inset)] p-2.5"
            >
              {outboxItems.map((entry) => (
                <li
                  key={entry.id}
                  className="flex items-center justify-between gap-3 rounded-[5px] px-2 py-1.5 font-mono text-[11.5px] text-[var(--ink-secondary)]"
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
