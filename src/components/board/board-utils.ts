import {
  SORT_ORDER_GAP,
  endOfTodayMs,
  startOfTodayMs,
} from '@/components/desk/pin-utils';
import type { CalendarSyncResult } from '@/lib/calendar/google';
import { db } from '@/lib/db/dexie';
import { mutateLocal } from '@/lib/db/mutations';
import type { Task, TaskColumnId, TaskPriority } from '@/lib/types';

export const BOARD_COLUMNS: ReadonlyArray<{
  id: TaskColumnId;
  label: string;
  titleCase: string;
}> = [
  { id: 'todo', label: 'TO DO', titleCase: 'To do' },
  { id: 'in_progress', label: 'IN PROGRESS', titleCase: 'In progress' },
  { id: 'done', label: 'DONE', titleCase: 'Done' },
] as const;

export const PRIORITY_OPTIONS: ReadonlyArray<{
  id: TaskPriority;
  label: string;
}> = [
  { id: 'low', label: 'Low' },
  { id: 'medium', label: 'Medium' },
  { id: 'high', label: 'High' },
] as const;

const PRIORITY_RANK: Record<TaskPriority, number> = {
  high: 0,
  medium: 1,
  low: 2,
};

/**
 * Computes minimal integer sortOrder updates for inserting `movedTaskId` into
 * `targetColumnTasks` at `insertIndex` using gap-1000 spacing and single-column
 * renormalization whenever adjacent gap < 2 or leading sortOrder would go negative.
 */
export function computeColumnInsertUpdates(
  targetColumnTasks: ReadonlyArray<{ id: string; sortOrder: number }>,
  movedTaskId: string,
  insertIndex: number,
): Array<{ id: string; sortOrder: number }> {
  const withoutMoved = targetColumnTasks.filter(
    (task) => task.id !== movedTaskId,
  );
  const clampedIndex = Math.max(0, Math.min(insertIndex, withoutMoved.length));
  const reordered = withoutMoved.slice();
  reordered.splice(clampedIndex, 0, { id: movedTaskId, sortOrder: 0 });

  const prev = reordered[clampedIndex - 1];
  const next = reordered[clampedIndex + 1];

  if (!prev && !next) {
    return [{ id: movedTaskId, sortOrder: SORT_ORDER_GAP }];
  }

  if (prev && next) {
    if (next.sortOrder - prev.sortOrder < 2) {
      return reordered.map((item, idx) => ({
        id: item.id,
        sortOrder: (idx + 1) * SORT_ORDER_GAP,
      }));
    }
    return [
      {
        id: movedTaskId,
        sortOrder: Math.floor((prev.sortOrder + next.sortOrder) / 2),
      },
    ];
  }

  if (!prev && next) {
    const candidate = next.sortOrder - SORT_ORDER_GAP;
    if (candidate >= 0) {
      return [{ id: movedTaskId, sortOrder: candidate }];
    }
    return reordered.map((item, idx) => ({
      id: item.id,
      sortOrder: (idx + 1) * SORT_ORDER_GAP,
    }));
  }

  return [{ id: movedTaskId, sortOrder: prev.sortOrder + SORT_ORDER_GAP }];
}

export type ColumnSortMode = 'due' | 'priority' | 'manual';

export function buildSortColumnUpdates(
  tasks: readonly Task[],
  mode: ColumnSortMode,
): Array<{ id: string; sortOrder: number }> {
  const sorted = tasks.slice();

  if (mode === 'due') {
    sorted.sort((a, b) => {
      if (a.dueAt !== null && b.dueAt !== null && a.dueAt !== b.dueAt) {
        return a.dueAt - b.dueAt;
      }
      if (a.dueAt !== null && b.dueAt === null) return -1;
      if (a.dueAt === null && b.dueAt !== null) return 1;
      return a.sortOrder - b.sortOrder;
    });
  } else if (mode === 'priority') {
    sorted.sort((a, b) => {
      const diff = PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority];
      if (diff !== 0) return diff;
      if (a.dueAt !== null && b.dueAt !== null && a.dueAt !== b.dueAt) {
        return a.dueAt - b.dueAt;
      }
      if (a.dueAt !== null && b.dueAt === null) return -1;
      if (a.dueAt === null && b.dueAt !== null) return 1;
      return a.sortOrder - b.sortOrder;
    });
  } else {
    sorted.sort((a, b) => a.sortOrder - b.sortOrder);
  }

  return sorted.map((task, idx) => ({
    id: task.id,
    sortOrder: (idx + 1) * SORT_ORDER_GAP,
  }));
}

export async function getCalendarMetaStatus(): Promise<string | null> {
  const record = await db._syncMeta.get('calendarStatus');
  return typeof record?.value === 'string' ? record.value : null;
}

export async function setCalendarMetaStatus(
  status: 'connected' | 'reconnect_needed' | 'disconnected',
): Promise<void> {
  await db._syncMeta.put({ key: 'calendarStatus', value: status });
}

function getLocalTimeZone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  } catch {
    return 'UTC';
  }
}

export async function syncTaskWithCalendar(
  task: Task,
  action: 'upsert' | 'delete',
): Promise<CalendarSyncResult | { ok: true; status: 'skipped' }> {
  const calStatus = await getCalendarMetaStatus();
  if (calStatus === 'disconnected') {
    return { ok: true, status: 'skipped' };
  }

  if (action === 'upsert' && task.dueAt === null) {
    return { ok: true, status: 'skipped' };
  }

  if (action === 'delete' && !task.gcalEventId) {
    return { ok: true, status: 'skipped' };
  }

  try {
    const response = await fetch('/api/calendar/sync', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action,
        task: {
          id: task.id,
          title: task.title,
          description: task.description,
          columnId: task.columnId,
          dueAt: task.dueAt ?? Date.now(),
          isAllDay: task.isAllDay,
          gcalEventId: task.gcalEventId,
          timeZone: getLocalTimeZone(),
        },
      }),
    });

    if (response.status === 401 || response.status === 403) {
      await setCalendarMetaStatus('reconnect_needed');
      await mutateLocal('tasks', task.id, (prev, now) => {
        if (!prev) return task;
        return {
          ...prev,
          gcalSyncStatus: 'reconnect_needed',
          gcalLastError: 'Google Calendar session expired.',
          updatedAt: now,
        };
      });
      return {
        ok: false,
        status: 'reconnect_needed',
        error: 'Google Calendar session expired.',
      };
    }

    const result = (await response.json()) as CalendarSyncResult;

    if (result.ok) {
      if (result.status === 'deleted') {
        await mutateLocal('tasks', task.id, (prev, now) => {
          if (!prev) return task;
          return {
            ...prev,
            gcalEventId: null,
            gcalSyncStatus: 'none',
            gcalLastError: null,
            updatedAt: now,
          };
        });
      } else {
        await setCalendarMetaStatus('connected');
        await mutateLocal('tasks', task.id, (prev, now) => {
          if (!prev) return task;
          return {
            ...prev,
            gcalEventId: result.gcalEventId ?? prev.gcalEventId,
            gcalSyncStatus: 'synced',
            gcalLastError: null,
            updatedAt: now,
          };
        });
      }
      return result;
    }

    if (result.status === 'reconnect_needed') {
      await setCalendarMetaStatus('reconnect_needed');
      await mutateLocal('tasks', task.id, (prev, now) => {
        if (!prev) return task;
        return {
          ...prev,
          gcalSyncStatus: 'reconnect_needed',
          gcalLastError: result.error,
          updatedAt: now,
        };
      });
      return result;
    }

    await mutateLocal('tasks', task.id, (prev, now) => {
      if (!prev) return task;
      return {
        ...prev,
        gcalSyncStatus: 'error',
        gcalLastError: result.error,
        updatedAt: now,
      };
    });
    return result;
  } catch {
    await mutateLocal('tasks', task.id, (prev, now) => {
      if (!prev) return task;
      return {
        ...prev,
        gcalSyncStatus: 'error',
        gcalLastError: 'Could not reach Google Calendar.',
        updatedAt: now,
      };
    });
    return {
      ok: false,
      status: 'error',
      error: 'Could not reach Google Calendar.',
    };
  }
}

export async function replayCalendarTasks(): Promise<{
  syncedCount: number;
  failedCount: number;
}> {
  const calStatus = await getCalendarMetaStatus();
  if (calStatus === 'disconnected') {
    return { syncedCount: 0, failedCount: 0 };
  }

  const candidates = await db.tasks
    .filter(
      (task) =>
        task.deletedAt === null &&
        task.syncToCalendar &&
        task.dueAt !== null &&
        (task.gcalSyncStatus === 'reconnect_needed' ||
          task.gcalSyncStatus === 'pending'),
    )
    .toArray();

  let syncedCount = 0;
  let failedCount = 0;
  let hitReconnect = false;

  for (const task of candidates) {
    const result = await syncTaskWithCalendar(task, 'upsert');
    if (result.ok) {
      if (result.status === 'synced') syncedCount += 1;
    } else {
      failedCount += 1;
      if (result.status === 'reconnect_needed') {
        hitReconnect = true;
      }
    }
  }

  if (!hitReconnect && candidates.length > 0) {
    await setCalendarMetaStatus('connected');
  } else if (!hitReconnect && calStatus === 'reconnect_needed') {
    await setCalendarMetaStatus('connected');
  }

  return { syncedCount, failedCount };
}

const MONTH_DAY_FMT = new Intl.DateTimeFormat('en-US', {
  month: 'short',
  day: 'numeric',
});

const MONTH_DAY_TIME_FMT = new Intl.DateTimeFormat('en-US', {
  month: 'short',
  day: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
});

export type DueTone = 'normal' | 'soon' | 'overdue';

export function formatDueBadge(
  dueAt: number,
  isAllDay: boolean,
  now = new Date(),
): { label: string; tone: DueTone } {
  const todayStart = startOfTodayMs(now);
  const todayEnd = endOfTodayMs(now);
  const tomorrowEnd = todayEnd + 86_400_000;
  const fortyEightHoursEnd = now.getTime() + 48 * 3_600_000;

  let tone: DueTone = 'normal';
  if (dueAt < (isAllDay ? todayStart : now.getTime())) {
    tone = 'overdue';
  } else if (dueAt <= Math.max(tomorrowEnd, fortyEightHoursEnd)) {
    tone = 'soon';
  }

  if (dueAt >= todayStart && dueAt <= todayEnd) {
    if (isAllDay) return { label: 'Today', tone };
    const hh = String(new Date(dueAt).getHours()).padStart(2, '0');
    const mm = String(new Date(dueAt).getMinutes()).padStart(2, '0');
    return { label: `Today · ${hh}:${mm}`, tone };
  }

  if (dueAt > todayEnd && dueAt <= tomorrowEnd) {
    return { label: 'Tomorrow', tone };
  }

  const label = isAllDay
    ? MONTH_DAY_FMT.format(new Date(dueAt))
    : MONTH_DAY_TIME_FMT.format(new Date(dueAt));
  return { label, tone };
}

export function isTaskDueSoonOrOverdue(task: Task, now = new Date()): boolean {
  if (task.dueAt === null || task.columnId === 'done') return false;
  const limit = endOfTodayMs(now) + 48 * 3_600_000;
  return task.dueAt <= limit;
}

export function toLocalDateInputValue(dueAt: number): string {
  const d = new Date(dueAt);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function toLocalTimeInputValue(dueAt: number): string {
  const d = new Date(dueAt);
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  return `${hh}:${mm}`;
}

export function buildDueTimestamp(
  dateStr: string,
  isAllDay: boolean,
  timeStr: string,
): number | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateStr.trim());
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]) - 1;
  const day = Number(match[3]);

  if (isAllDay) {
    return new Date(year, month, day, 12, 0, 0, 0).getTime();
  }

  const timeMatch = /^(\d{2}):(\d{2})$/.exec(timeStr.trim());
  const hour = timeMatch ? Number(timeMatch[1]) : 9;
  const minute = timeMatch ? Number(timeMatch[2]) : 0;
  return new Date(year, month, day, hour, minute, 0, 0).getTime();
}
