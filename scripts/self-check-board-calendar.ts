import 'fake-indexeddb/auto';
import assert from 'node:assert/strict';
import { computeColumnInsertUpdates } from '../src/components/board/board-utils';
import { workspaceBackupSchema } from '../src/components/settings/backup-schema';
import {
  buildCalendarEventBody,
  formatAllDayRange,
  syncTaskToGoogleCalendar,
} from '../src/lib/calendar/google';

function jsonResponse(status: number, body: unknown): Response {
  return new Response(body === undefined ? null : JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

async function run() {
  // 1. Kanban sortOrder midpoint & single-column renormalization
  {
    const midUpdates = computeColumnInsertUpdates(
      [
        { id: 'a', sortOrder: 1000 },
        { id: 'b', sortOrder: 2000 },
      ],
      'moved',
      1,
    );
    assert.deepEqual(midUpdates, [{ id: 'moved', sortOrder: 1500 }]);

    const renormUpdates = computeColumnInsertUpdates(
      [
        { id: 'a', sortOrder: 1000 },
        { id: 'b', sortOrder: 1001 },
      ],
      'moved',
      1,
    );
    assert.deepEqual(renormUpdates, [
      { id: 'a', sortOrder: 1000 },
      { id: 'moved', sortOrder: 2000 },
      { id: 'b', sortOrder: 3000 },
    ]);

    const leadingRenorm = computeColumnInsertUpdates(
      [{ id: 'a', sortOrder: 0 }],
      'moved',
      0,
    );
    assert.deepEqual(leadingRenorm, [
      { id: 'moved', sortOrder: 1000 },
      { id: 'a', sortOrder: 2000 },
    ]);
  }

  // 2. Google Calendar all-day exclusive end-date formatting
  {
    assert.deepEqual(formatAllDayRange(Date.UTC(2026, 4, 12, 12, 0, 0)), {
      startDate: '2026-05-12',
      endDate: '2026-05-13',
    });
    assert.deepEqual(formatAllDayRange(Date.UTC(2026, 0, 31, 12, 0, 0)), {
      startDate: '2026-01-31',
      endDate: '2026-02-01',
    });
    assert.deepEqual(formatAllDayRange(Date.UTC(2024, 1, 28, 12, 0, 0)), {
      startDate: '2024-02-28',
      endDate: '2024-02-29',
    });
    assert.deepEqual(formatAllDayRange(Date.UTC(2026, 11, 31, 12, 0, 0)), {
      startDate: '2026-12-31',
      endDate: '2027-01-01',
    });
  }

  // 3. Completed task summary prefixes `✓ ` once (no double prefix)
  {
    const doneBody = buildCalendarEventBody({
      id: 'task-1',
      title: 'Submit OS lab 3',
      description: 'Upload PDF',
      columnId: 'done',
      dueAt: Date.UTC(2026, 11, 31, 12, 0, 0),
      isAllDay: true,
    });
    assert.equal(doneBody.summary, '✓ Submit OS lab 3');
    assert.deepEqual(doneBody.start, { date: '2026-12-31' });
    assert.deepEqual(doneBody.end, { date: '2027-01-01' });
    assert.deepEqual(doneBody.extendedProperties, {
      private: { arisiumTaskId: 'task-1' },
    });

    const alreadyPrefixed = buildCalendarEventBody({
      id: 'task-1',
      title: '✓ Submit OS lab 3',
      columnId: 'done',
      dueAt: Date.UTC(2026, 11, 31, 12, 0, 0),
      isAllDay: true,
    });
    assert.equal(alreadyPrefixed.summary, '✓ Submit OS lab 3');
  }

  // 4. PUT 404 and 410 fall back to POST and return new gcalEventId
  for (const statusCode of [404, 410] as const) {
    const calls: string[] = [];
    const result = await syncTaskToGoogleCalendar({
      accessToken: 'tok-test',
      action: 'upsert',
      task: {
        id: 'task-fallback',
        title: 'Draft notes',
        columnId: 'todo',
        dueAt: Date.UTC(2026, 5, 10, 12, 0, 0),
        isAllDay: true,
        gcalEventId: 'stale-event-id',
      },
      fetchImpl: async (_url, init) => {
        const method = init?.method ?? 'GET';
        calls.push(method);
        if (method === 'PUT') return jsonResponse(statusCode, { error: { message: 'Gone' } });
        return jsonResponse(200, {
          id: `recreated-${statusCode}`,
          htmlLink: 'https://calendar.google.com/calendar/event?eid=abc',
        });
      },
    });
    assert.deepEqual(calls, ['PUT', 'POST']);
    assert.equal(result.ok, true);
    if (result.ok) {
      assert.equal(result.status, 'synced');
      assert.equal(result.gcalEventId, `recreated-${statusCode}`);
    }
  }

  // 5. DELETE 404 and 410 return { ok: true, status: 'deleted' }
  for (const statusCode of [404, 410] as const) {
    const result = await syncTaskToGoogleCalendar({
      accessToken: 'tok-test',
      action: 'delete',
      task: {
        id: 'task-del',
        title: 'Remove me',
        columnId: 'todo',
        dueAt: Date.UTC(2026, 5, 10, 12, 0, 0),
        isAllDay: true,
        gcalEventId: 'gone-id',
      },
      fetchImpl: async () => jsonResponse(statusCode, { error: { message: 'Missing' } }),
    });
    assert.deepEqual(result, { ok: true, status: 'deleted', gcalEventId: null });
  }

  // 6. 401 and invalid_grant return { ok: false, status: 'reconnect_needed' }
  {
    const res401 = await syncTaskToGoogleCalendar({
      accessToken: 'tok-expired',
      action: 'upsert',
      task: {
        id: 'task-401',
        title: 'Test 401',
        columnId: 'todo',
        dueAt: Date.UTC(2026, 5, 10, 12, 0, 0),
        isAllDay: true,
      },
      fetchImpl: async () => jsonResponse(401, { error: { message: 'Unauthorized' } }),
    });
    assert.equal(res401.ok, false);
    assert.equal(res401.status, 'reconnect_needed');

    const resGrant = await syncTaskToGoogleCalendar({
      accessToken: 'tok-revoked',
      action: 'upsert',
      task: {
        id: 'task-grant',
        title: 'Test grant',
        columnId: 'todo',
        dueAt: Date.UTC(2026, 5, 10, 12, 0, 0),
        isAllDay: true,
      },
      fetchImpl: async () =>
        jsonResponse(400, { error: { message: 'invalid_grant: token expired' } }),
    });
    assert.equal(resGrant.ok, false);
    assert.equal(resGrant.status, 'reconnect_needed');
  }

  // 7. backup-schema rejects javascript: and data: URLs and accepts valid https: payloads
  {
    const basePin = {
      id: '11111111-1111-4111-8111-111111111111',
      createdAt: 1_700_000_000_000,
      updatedAt: 1_700_000_000_000,
      deletedAt: null,
      title: 'Wordle',
      url: 'https://www.nytimes.com/games/wordle/index.html',
      category: 'dle' as const,
      visualType: 'cartridge' as const,
      accentColor: 'ochre',
      iconUrl: null,
      description: 'Daily word puzzle',
      sortOrder: 1000,
      playedDate: null,
      lastVisitedAt: null,
    };

    const emptyData = {
      documents: [],
      documentChapters: [],
      notes: [],
      tasks: [],
      mochiState: [],
      mochiThreads: [],
    };

    const valid = workspaceBackupSchema.safeParse({
      version: 1,
      exportedAt: 1_700_000_000_000,
      data: { ...emptyData, pins: [basePin] },
    });
    assert.equal(valid.success, true);
    if (valid.success) {
      assert.equal(valid.data.data.pins[0]?.shellColor, null);
    }

    const jsUrl = workspaceBackupSchema.safeParse({
      version: 1,
      exportedAt: 1_700_000_000_000,
      data: { ...emptyData, pins: [{ ...basePin, url: 'javascript:alert(1)' }] },
    });
    assert.equal(jsUrl.success, false);

    const dataUrl = workspaceBackupSchema.safeParse({
      version: 1,
      exportedAt: 1_700_000_000_000,
      data: {
        ...emptyData,
        pins: [{ ...basePin, url: 'data:text/html,<script>' }],
      },
    });
    assert.equal(dataUrl.success, false);
  }

  console.log('self-check-board-calendar: 7/7 checks passed');
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
