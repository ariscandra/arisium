import { db as defaultDb, type ArisiumDb } from '@/lib/db/dexie';
import {
  DEFAULT_READER_PREFS,
  type MochiState,
  type Note,
  type PinnedSite,
  type Task,
} from '@/lib/types';

// Fixed low epoch so any real user edit or cloud row cleanly supersedes placeholders.
export const STARTER_SEED_EPOCH = 1_700_000_000_000;

export const STARTER_PIN_IDS = [
  '00000000-0000-4000-8000-000000000001',
  '00000000-0000-4000-8000-000000000002',
  '00000000-0000-4000-8000-000000000003',
  '00000000-0000-4000-8000-000000000004',
  '00000000-0000-4000-8000-000000000005',
] as const;

export const STARTER_NOTE_ID = '00000000-0000-4000-8000-000000000101';
export const STARTER_TASK_ID = '00000000-0000-4000-8000-000000000201';

export function buildStarterSeed(timestamp = STARTER_SEED_EPOCH): {
  pins: PinnedSite[];
  notes: Note[];
  tasks: Task[];
  mochiState: MochiState;
} {
  const pins: PinnedSite[] = [
    {
      id: STARTER_PIN_IDS[0],
      title: 'Krillion',
      url: 'https://krillion.io',
      category: 'dle',
      visualType: 'cartridge',
      accentColor: 'indigo',
      iconUrl: null,
      description: 'Daily puzzle',
      sortOrder: 1000,
      playedDate: null,
      lastVisitedAt: null,
      createdAt: timestamp,
      updatedAt: timestamp,
      deletedAt: null,
    },
    {
      id: STARTER_PIN_IDS[1],
      title: 'Wonderhop',
      url: 'https://wonderhop.io',
      category: 'dle',
      visualType: 'cartridge',
      accentColor: 'sage',
      iconUrl: null,
      description: 'Daily puzzle',
      sortOrder: 2000,
      playedDate: null,
      lastVisitedAt: null,
      createdAt: timestamp,
      updatedAt: timestamp,
      deletedAt: null,
    },
    {
      id: STARTER_PIN_IDS[2],
      title: 'Wordle',
      url: 'https://www.nytimes.com/games/wordle/index.html',
      category: 'dle',
      visualType: 'cartridge',
      accentColor: 'ochre',
      iconUrl: null,
      description: 'Daily word puzzle',
      sortOrder: 3000,
      playedDate: null,
      lastVisitedAt: null,
      createdAt: timestamp,
      updatedAt: timestamp,
      deletedAt: null,
    },
    {
      id: STARTER_PIN_IDS[3],
      title: 'Connections',
      url: 'https://www.nytimes.com/games/connections',
      category: 'dle',
      visualType: 'cartridge',
      accentColor: 'plum',
      iconUrl: null,
      description: 'Daily category puzzle',
      sortOrder: 4000,
      playedDate: null,
      lastVisitedAt: null,
      createdAt: timestamp,
      updatedAt: timestamp,
      deletedAt: null,
    },
    {
      id: STARTER_PIN_IDS[4],
      title: 'Football IQ',
      url: 'https://football-iq.app',
      category: 'dle',
      visualType: 'cartridge',
      accentColor: 'teal',
      iconUrl: null,
      description: 'Daily football trivia',
      sortOrder: 5000,
      playedDate: null,
      lastVisitedAt: null,
      createdAt: timestamp,
      updatedAt: timestamp,
      deletedAt: null,
    },
  ];

  const starterNoteContent = [
    '# Study desk notes',
    '',
    'Keep lecture outlines, paper reading notes, and project scratchpads here.',
    '',
    '- Press Ctrl+Shift+M inside the editor to switch between visual and raw Markdown.',
    '- Use Tidy Markdown when pasted notes need cleaner headings or list structure.',
    '- Use Copy brainstorm prompt to bring a note straight into Claude or Antigravity.',
  ].join('\n');

  const notes: Note[] = [
    {
      id: STARTER_NOTE_ID,
      title: 'Study desk notes',
      kind: 'learning',
      contentMarkdown: starterNoteContent,
      previousTidyBackup: null,
      tags: ['study'],
      isPinned: true,
      wordCount: starterNoteContent.split(/\s+/).filter(Boolean).length,
      lastBrainstormPrompt: null,
      lastBrainstormAt: null,
      createdAt: timestamp,
      updatedAt: timestamp,
      deletedAt: null,
    },
  ];

  const tasks: Task[] = [
    {
      id: STARTER_TASK_ID,
      title: 'Review this week deadlines on the board',
      description: 'Add a due date to push a task to Google Calendar.',
      columnId: 'todo',
      sortOrder: 1000,
      priority: 'medium',
      tags: ['study'],
      dueAt: null,
      isAllDay: true,
      syncToCalendar: false,
      gcalEventId: null,
      gcalSyncStatus: 'none',
      gcalLastError: null,
      completedAt: null,
      createdAt: timestamp,
      updatedAt: timestamp,
      deletedAt: null,
    },
  ];

  const mochiState: MochiState = {
    id: 'singleton',
    energy: 88,
    boredom: 18,
    affection: 76,
    lastTickAt: timestamp,
    lastFedAt: null,
    posXRatio: 0.55,
    activityLevel: 'normal',
    stayHere: false,
    sfxEnabled: false,
    proactiveNudgesEnabled: true,
    showAmbientGreetings: true,
    readerPrefs: { ...DEFAULT_READER_PREFS },
    createdAt: timestamp,
    updatedAt: timestamp,
    deletedAt: null,
  };

  return { pins, notes, tasks, mochiState };
}

/**
 * Q11 Phase 1 (Device-2 race-safe):
 * Renders clean starter items locally on a brand-new browser WITHOUT enqueuing
 * them into `_outbox`, so an immediate cloud pull on Device #2 replaces untouched
 * placeholders without creating duplicates.
 */
export async function seedStarterPlaceholdersIfEmpty(
  targetDb: ArisiumDb = defaultDb,
): Promise<boolean> {
  return targetDb.transaction(
    'rw',
    [
      targetDb.pins,
      targetDb.documents,
      targetDb.notes,
      targetDb.tasks,
      targetDb.mochiState,
      targetDb._syncMeta,
    ],
    async () => {
      const initialized = await targetDb._syncMeta.get('initialized');
      if (initialized?.value === true) return false;

      const [pinCount, docCount, noteCount, taskCount] = await Promise.all([
        targetDb.pins.count(),
        targetDb.documents.count(),
        targetDb.notes.count(),
        targetDb.tasks.count(),
      ]);

      if (pinCount + docCount + noteCount + taskCount > 0) {
        return false;
      }

      const seed = buildStarterSeed(STARTER_SEED_EPOCH);
      await targetDb.pins.bulkPut(seed.pins);
      await targetDb.notes.bulkPut(seed.notes);
      await targetDb.tasks.bulkPut(seed.tasks);
      await targetDb.mochiState.put(seed.mochiState);
      await targetDb._syncMeta.put({ key: 'seedState', value: 'placeholder' });
      return true;
    },
  );
}

/**
 * Q11 Phase 2:
 * Runs right after the first `GET /api/sync/pull?since=0` completes.
 * - If cloud already has data (Device #2): removes untouched placeholder rows
 *   while preserving anything Aris edited before the pull resolved.
 * - If cloud is empty (True First Run): promotes starter rows into `_outbox`
 *   as real editable records so they sync to Neon.
 */
export async function finalizeSeedAfterInitialPull(
  targetDb: ArisiumDb,
  cloudHadData: boolean,
): Promise<{ promotedToOutbox: boolean }> {
  let promotedToOutbox = false;

  await targetDb.transaction(
    'rw',
    [
      targetDb.pins,
      targetDb.notes,
      targetDb.tasks,
      targetDb.mochiState,
      targetDb._outbox,
      targetDb._syncMeta,
    ],
    async () => {
      const initialized = await targetDb._syncMeta.get('initialized');
      if (initialized?.value === true) return;

      const seedState = await targetDb._syncMeta.get('seedState');
      const outboxEntries = await targetDb._outbox.toArray();
      const pendingKeys = new Set(
        outboxEntries.map((entry) => `${entry.entity}:${entry.entityId}`),
      );

      if (seedState?.value === 'placeholder') {
        if (cloudHadData) {
          for (const pinId of STARTER_PIN_IDS) {
            if (pendingKeys.has(`pins:${pinId}`)) continue;
            const row = await targetDb.pins.get(pinId);
            if (row && row.updatedAt === STARTER_SEED_EPOCH) {
              await targetDb.pins.delete(pinId);
            }
          }

          if (!pendingKeys.has(`notes:${STARTER_NOTE_ID}`)) {
            const note = await targetDb.notes.get(STARTER_NOTE_ID);
            if (note && note.updatedAt === STARTER_SEED_EPOCH) {
              await targetDb.notes.delete(STARTER_NOTE_ID);
            }
          }

          if (!pendingKeys.has(`tasks:${STARTER_TASK_ID}`)) {
            const task = await targetDb.tasks.get(STARTER_TASK_ID);
            if (task && task.updatedAt === STARTER_SEED_EPOCH) {
              await targetDb.tasks.delete(STARTER_TASK_ID);
            }
          }
        } else {
          const now = Date.now();
          const pins = await targetDb.pins.toArray();
          const notes = await targetDb.notes.toArray();
          const tasks = await targetDb.tasks.toArray();
          const mochi = await targetDb.mochiState.get('singleton');

          const enqueueIfNeeded = async <T extends { id: string; updatedAt: number }>(
            entity: 'pins' | 'notes' | 'tasks' | 'mochiState',
            row: T,
          ) => {
            if (pendingKeys.has(`${entity}:${row.id}`)) return;
            const promoted = { ...row, createdAt: now, updatedAt: now };
            if (entity === 'pins') {
              await targetDb.pins.put(promoted as unknown as PinnedSite);
            } else if (entity === 'notes') {
              await targetDb.notes.put(promoted as unknown as Note);
            } else if (entity === 'tasks') {
              await targetDb.tasks.put(promoted as unknown as Task);
            } else {
              await targetDb.mochiState.put(promoted as unknown as MochiState);
            }
            await targetDb._outbox.put({
              id: crypto.randomUUID(),
              entity,
              entityId: row.id,
              op: 'upsert',
              payload: promoted as unknown as PinnedSite,
              previousSnapshot: null,
              attempts: 0,
              nextRetryAt: 0,
              createdAt: now,
              updatedAt: now,
            });
            promotedToOutbox = true;
          };

          for (const pin of pins) await enqueueIfNeeded('pins', pin);
          for (const note of notes) await enqueueIfNeeded('notes', note);
          for (const task of tasks) await enqueueIfNeeded('tasks', task);
          if (mochi) await enqueueIfNeeded('mochiState', mochi);
        }
      }

      await targetDb._syncMeta.put({ key: 'seedState', value: 'finalized' });
      await targetDb._syncMeta.put({ key: 'initialized', value: true });
    },
  );

  return { promotedToOutbox };
}
