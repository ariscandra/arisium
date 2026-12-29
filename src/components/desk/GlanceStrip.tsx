'use client';

import Link from 'next/link';
import { useLiveQuery } from 'dexie-react-hooks';
import { Calendar, FileText } from 'lucide-react';
import {
  endOfTodayMs,
  formatRelativeTime,
  getShellVar,
  startOfTodayMs,
} from '@/components/desk/pin-utils';
import { db } from '@/lib/db/dexie';

export function GlanceStrip() {
  const glance = useLiveQuery(async () => {
    const startToday = startOfTodayMs();
    const endToday = endOfTodayMs();

    const [docs, notes, tasks] = await Promise.all([
      db.documents
        .filter((doc) => doc.deletedAt === null && doc.lastReadAt !== null)
        .toArray(),
      db.notes.filter((note) => note.deletedAt === null).toArray(),
      db.tasks
        .filter(
          (task) =>
            task.deletedAt === null &&
            task.columnId !== 'done' &&
            task.dueAt !== null &&
            task.dueAt <= endToday,
        )
        .toArray(),
    ]);

    docs.sort((a, b) => (b.lastReadAt ?? 0) - (a.lastReadAt ?? 0));
    notes.sort((a, b) => b.updatedAt - a.updatedAt);

    let overdueCount = 0;
    let todayCount = 0;
    for (const task of tasks) {
      if (task.dueAt !== null && task.dueAt < startToday) {
        overdueCount += 1;
      } else {
        todayCount += 1;
      }
    }

    return {
      resumeDoc: docs[0] ?? null,
      recentNote: notes[0] ?? null,
      overdueCount,
      todayCount,
    };
  }, []);

  if (!glance) return null;

  const hasDeadlines = glance.overdueCount > 0 || glance.todayCount > 0;
  if (!glance.resumeDoc && !glance.recentNote && !hasDeadlines) {
    return null;
  }

  return (
    <section
      aria-label="Resume and today"
      className="flex min-h-[56px] flex-wrap items-center gap-3 rounded-[10px] border border-[var(--border-subtle)] bg-[var(--bg-inset)] px-3.5 py-2.5"
    >
      {glance.resumeDoc ? (
        <Link
          href={`/library/${glance.resumeDoc.id}`}
          className="inline-flex max-w-[360px] items-center gap-2 rounded-md border border-[var(--border-default)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-[13px] text-[var(--ink-primary)] transition-[transform,border-color] duration-150 ease-[var(--ease-out-snappy)] hover:border-[var(--border-warm)] active:scale-[0.97]"
        >
          <span
            style={{ backgroundColor: getShellVar(glance.resumeDoc.coverAccent) }}
            className="h-3.5 w-2.5 shrink-0 rounded-[2px] border border-[rgba(255,255,255,0.14)]"
            aria-hidden="true"
          />
          <span className="truncate font-medium" title={glance.resumeDoc.title}>
            Continue: {glance.resumeDoc.title}
          </span>
          <span className="tnum shrink-0 font-mono text-[11.5px] font-medium text-[var(--ink-secondary)]">
            {Math.round(glance.resumeDoc.scrollProgress * 100)}%
          </span>
        </Link>
      ) : null}

      {glance.recentNote ? (
        <Link
          href={`/notes/${glance.recentNote.id}`}
          className="inline-flex max-w-[320px] items-center gap-2 rounded-md border border-[var(--border-default)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-[13px] text-[var(--ink-primary)] transition-[transform,border-color] duration-150 ease-[var(--ease-out-snappy)] hover:border-[var(--border-warm)] active:scale-[0.97]"
        >
          <FileText
            size={14}
            strokeWidth={1.75}
            className="shrink-0 text-[var(--ink-muted)]"
            aria-hidden="true"
          />
          <span className="truncate font-medium" title={glance.recentNote.title}>
            {glance.recentNote.title}
          </span>
          <span className="tnum shrink-0 font-mono text-[11.5px] text-[var(--ink-muted)]">
            {formatRelativeTime(glance.recentNote.updatedAt)}
          </span>
        </Link>
      ) : null}

      {hasDeadlines ? (
        <Link
          href="/board?filter=due"
          className="inline-flex items-center gap-2 rounded-md border border-[var(--border-default)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-[13px] text-[var(--ink-primary)] transition-[transform,border-color] duration-150 ease-[var(--ease-out-snappy)] hover:border-[var(--border-warm)] active:scale-[0.97]"
        >
          <Calendar
            size={14}
            strokeWidth={1.75}
            className="shrink-0 text-[var(--ink-muted)]"
            aria-hidden="true"
          />
          <span className="tnum font-mono text-[12px] font-medium">
            {glance.overdueCount > 0 && glance.todayCount > 0 ? (
              <>
                <span className="text-[var(--state-danger)]">
                  {glance.overdueCount} overdue
                </span>
                <span className="mx-1.5 text-[var(--ink-muted)]">·</span>
                <span className="text-[var(--state-warn)]">
                  {glance.todayCount} today
                </span>
              </>
            ) : glance.overdueCount > 0 ? (
              <span className="text-[var(--state-danger)]">
                {glance.overdueCount} overdue
              </span>
            ) : (
              <span className="text-[var(--state-warn)]">
                {glance.todayCount} due today
              </span>
            )}
          </span>
        </Link>
      ) : null}
    </section>
  );
}
