import { z } from 'zod';
import type { TaskColumnId } from '@/lib/types';

export const GOOGLE_CALENDAR_SCOPE =
  'https://www.googleapis.com/auth/calendar.events.owned';

const GCAL_EVENTS_BASE_URL =
  'https://www.googleapis.com/calendar/v3/calendars/primary/events';

const ONE_HOUR_MS = 3_600_000;
const DAY_DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

export interface CalendarSyncTaskInput {
  id: string;
  title: string;
  description?: string | null;
  columnId: TaskColumnId;
  dueAt: number;
  isAllDay: boolean;
  gcalEventId?: string | null;
  timeZone?: string;
}

export type CalendarSyncResult =
  | {
      ok: true;
      status: 'synced' | 'deleted';
      gcalEventId?: string | null;
      htmlLink?: string;
    }
  | {
      ok: false;
      status: 'reconnect_needed' | 'error';
      error: string;
    };

export const calendarSyncRequestSchema = z.object({
  action: z.enum(['upsert', 'delete']),
  task: z.object({
    id: z.string().min(1).max(128),
    title: z.string().min(1).max(300),
    description: z.string().max(5000).nullable().optional(),
    columnId: z.enum(['todo', 'in_progress', 'done']),
    dueAt: z.number().int().nonnegative(),
    isAllDay: z.boolean(),
    gcalEventId: z.string().max(256).nullable().optional(),
    timeZone: z.string().max(100).optional(),
  }),
});

export type CalendarSyncRequest = z.infer<typeof calendarSyncRequestSchema>;

function formatUtcDate(date: Date): string {
  const year = date.getUTCFullYear();
  const month = String(date.getUTCMonth() + 1).padStart(2, '0');
  const day = String(date.getUTCDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

/**
 * Formats a Google Calendar all-day range where `endDate` is the exclusive
 * next calendar day (`YYYY-MM-DD`). Uses UTC calendar arithmetic so server
 * and client produce identical rollover across month, leap-day, and year boundaries.
 */
export function formatAllDayRange(
  dueAtMs: number,
  dateOverride?: string,
): { startDate: string; endDate: string } {
  let startUtcMs: number;
  if (dateOverride) {
    const match = DAY_DATE_RE.exec(dateOverride.trim());
    if (match) {
      startUtcMs = Date.UTC(
        Number(match[1]),
        Number(match[2]) - 1,
        Number(match[3]),
      );
    } else {
      const parsed = new Date(dueAtMs);
      startUtcMs = Date.UTC(
        parsed.getUTCFullYear(),
        parsed.getUTCMonth(),
        parsed.getUTCDate(),
      );
    }
  } else {
    const parsed = new Date(dueAtMs);
    startUtcMs = Date.UTC(
      parsed.getUTCFullYear(),
      parsed.getUTCMonth(),
      parsed.getUTCDate(),
    );
  }

  const start = new Date(startUtcMs);
  const nextDay = new Date(
    Date.UTC(
      start.getUTCFullYear(),
      start.getUTCMonth(),
      start.getUTCDate() + 1,
    ),
  );

  return {
    startDate: formatUtcDate(start),
    endDate: formatUtcDate(nextDay),
  };
}

export interface GoogleCalendarEventBody {
  summary: string;
  description: string;
  start: { date: string } | { dateTime: string; timeZone: string };
  end: { date: string } | { dateTime: string; timeZone: string };
  extendedProperties: {
    private: {
      arisiumTaskId: string;
    };
  };
}

export function buildCalendarEventBody(
  task: CalendarSyncTaskInput,
): GoogleCalendarEventBody {
  const baseTitle = task.title.trim();
  const summary =
    task.columnId === 'done'
      ? baseTitle.startsWith('✓ ')
        ? baseTitle
        : `✓ ${baseTitle}`
      : baseTitle;

  const description = task.description ?? '';

  if (task.isAllDay) {
    const { startDate, endDate } = formatAllDayRange(task.dueAt);
    return {
      summary,
      description,
      start: { date: startDate },
      end: { date: endDate },
      extendedProperties: {
        private: {
          arisiumTaskId: task.id,
        },
      },
    };
  }

  const timeZone = task.timeZone?.trim() || 'UTC';
  const startIso = new Date(task.dueAt).toISOString();
  const endIso = new Date(task.dueAt + ONE_HOUR_MS).toISOString();

  return {
    summary,
    description,
    start: { dateTime: startIso, timeZone },
    end: { dateTime: endIso, timeZone },
    extendedProperties: {
      private: {
        arisiumTaskId: task.id,
      },
    },
  };
}

function isAuthErrorText(text: string): boolean {
  return (
    text.includes('invalid_grant') ||
    text.includes('insufficientPermissions') ||
    text.includes('authError') ||
    text.includes('UNAUTHENTICATED')
  );
}

function extractSafeErrorMessage(status: number, bodyText: string): string {
  try {
    const parsed = JSON.parse(bodyText) as {
      error?: { message?: unknown } | string;
    };
    if (
      parsed.error &&
      typeof parsed.error === 'object' &&
      typeof parsed.error.message === 'string' &&
      parsed.error.message.trim()
    ) {
      return parsed.error.message.trim().slice(0, 200);
    }
    if (typeof parsed.error === 'string' && parsed.error.trim()) {
      return parsed.error.trim().slice(0, 200);
    }
  } catch {
    // Non-JSON response body
  }
  return `Google Calendar request failed (HTTP ${status}).`;
}

function extractEventMeta(bodyText: string): {
  id: string | null;
  htmlLink?: string;
} {
  try {
    const parsed = JSON.parse(bodyText) as {
      id?: unknown;
      htmlLink?: unknown;
    };
    const id = typeof parsed.id === 'string' && parsed.id.trim() ? parsed.id : null;
    const htmlLink =
      typeof parsed.htmlLink === 'string' &&
      (parsed.htmlLink.startsWith('https://') ||
        parsed.htmlLink.startsWith('http://'))
        ? parsed.htmlLink
        : undefined;
    return { id, htmlLink };
  } catch {
    return { id: null };
  }
}

export interface SyncTaskToGoogleCalendarArgs {
  accessToken: string;
  action: 'upsert' | 'delete';
  task: CalendarSyncTaskInput;
  fetchImpl?: typeof fetch;
}

/**
 * Direct fetch() wrapper for Google Calendar API v3 (zero googleapis dependency).
 * PUT falls back to POST on 404/410 so externally deleted events recreate cleanly.
 */
export async function syncTaskToGoogleCalendar({
  accessToken,
  action,
  task,
  fetchImpl = fetch,
}: SyncTaskToGoogleCalendarArgs): Promise<CalendarSyncResult> {
  const authHeaders = {
    Authorization: `Bearer ${accessToken}`,
  };

  try {
    if (action === 'delete') {
      if (!task.gcalEventId) {
        return { ok: true, status: 'deleted', gcalEventId: null };
      }

      const res = await fetchImpl(
        `${GCAL_EVENTS_BASE_URL}/${encodeURIComponent(task.gcalEventId)}`,
        {
          method: 'DELETE',
          headers: authHeaders,
          signal: AbortSignal.timeout(12_000),
        },
      );

      if (
        res.status === 200 ||
        res.status === 204 ||
        res.status === 404 ||
        res.status === 410
      ) {
        return { ok: true, status: 'deleted', gcalEventId: null };
      }

      const bodyText = await res.text();
      if (res.status === 401 || isAuthErrorText(bodyText)) {
        return {
          ok: false,
          status: 'reconnect_needed',
          error: 'Google Calendar session expired.',
        };
      }

      return {
        ok: false,
        status: 'error',
        error: extractSafeErrorMessage(res.status, bodyText),
      };
    }

    const body = JSON.stringify(buildCalendarEventBody(task));
    const jsonHeaders = {
      ...authHeaders,
      'Content-Type': 'application/json',
    };

    const postCreate = async (): Promise<CalendarSyncResult> => {
      const createRes = await fetchImpl(GCAL_EVENTS_BASE_URL, {
        method: 'POST',
        headers: jsonHeaders,
        body,
        signal: AbortSignal.timeout(12_000),
      });
      const createText = await createRes.text();

      if (createRes.ok) {
        const meta = extractEventMeta(createText);
        if (!meta.id) {
          return {
            ok: false,
            status: 'error',
            error: 'Google Calendar did not return an event ID.',
          };
        }
        return {
          ok: true,
          status: 'synced',
          gcalEventId: meta.id,
          htmlLink: meta.htmlLink,
        };
      }

      if (createRes.status === 401 || isAuthErrorText(createText)) {
        return {
          ok: false,
          status: 'reconnect_needed',
          error: 'Google Calendar session expired.',
        };
      }

      return {
        ok: false,
        status: 'error',
        error: extractSafeErrorMessage(createRes.status, createText),
      };
    };

    if (!task.gcalEventId) {
      return await postCreate();
    }

    const putRes = await fetchImpl(
      `${GCAL_EVENTS_BASE_URL}/${encodeURIComponent(task.gcalEventId)}`,
      {
        method: 'PUT',
        headers: jsonHeaders,
        body,
        signal: AbortSignal.timeout(12_000),
      },
    );

    if (putRes.status === 404 || putRes.status === 410) {
      return await postCreate();
    }

    const putText = await putRes.text();
    if (putRes.ok) {
      const meta = extractEventMeta(putText);
      return {
        ok: true,
        status: 'synced',
        gcalEventId: meta.id ?? task.gcalEventId,
        htmlLink: meta.htmlLink,
      };
    }

    if (putRes.status === 401 || isAuthErrorText(putText)) {
      return {
        ok: false,
        status: 'reconnect_needed',
        error: 'Google Calendar session expired.',
      };
    }

    return {
      ok: false,
      status: 'error',
      error: extractSafeErrorMessage(putRes.status, putText),
    };
  } catch {
    return {
      ok: false,
      status: 'error',
      error: 'Could not reach Google Calendar.',
    };
  }
}
