import 'fake-indexeddb/auto';
import assert from 'node:assert/strict';
import { Dexie } from 'dexie';
import { workspaceBackupSchema } from '../src/components/settings/backup-schema';
import { createArisiumDb } from '../src/lib/db/dexie';
import { mutateLocal } from '../src/lib/db/mutations';
import {
  STARTER_PIN_IDS,
  STARTER_SEED_EPOCH,
  seedStarterPlaceholdersIfEmpty,
} from '../src/lib/db/seed';
import {
  SyncEngine,
  sortOutboxForPush,
  type SyncNotice,
} from '../src/lib/sync/engine';
import {
  isSafeSearchTemplateUrl,
  mochiStateSchema,
  pinShellColorSchema,
  pinnedSiteSchema,
} from '../src/lib/sync/schemas';
import {
  DEFAULT_READER_PREFS,
  PIN_SHELL_PRESETS,
  type DocumentChapter,
  type LibraryItem,
  type Note,
  type PinnedSite,
} from '../src/lib/types';

async function run() {
  console.log('Running Pass 2 local-first sync & validation self-check...');

  // 1. Strict http:/https: pin URL validation rejects javascript:/data:/file:
  const validPin: PinnedSite = {
    id: crypto.randomUUID(),
    title: 'Krillion',
    url: 'https://krillion.io',
    category: 'dle',
    visualType: 'cartridge',
    accentColor: 'indigo',
    shellColor: null,
    iconUrl: null,
    description: null,
    sortOrder: 1000,
    playedDate: '2026-12-28',
    lastVisitedAt: null,
    createdAt: 1000,
    updatedAt: 1000,
    deletedAt: null,
  };
  assert.equal(pinnedSiteSchema.safeParse(validPin).success, true);

  for (const badUrl of [
    'javascript:alert(1)',
    'data:text/html,<script>alert(1)</script>',
    'file:///etc/passwd',
    'vbscript:msgbox(1)',
    'not-a-url',
  ]) {
    const res = pinnedSiteSchema.safeParse({ ...validPin, url: badUrl });
    assert.equal(res.success, false, `Expected URL "${badUrl}" to be rejected`);
  }
  console.log('  [PASS] Pin URL protocol validation blocks javascript:/data:/file:');

  // 2. Coalesced _outbox preserves earliest previousSnapshot + monotonic updatedAt
  const db1 = createArisiumDb(`arisium-test-coalesce-${Date.now()}`);
  const noteId = crypto.randomUUID();
  const baseNote: Note = {
    id: noteId,
    title: 'Original title',
    kind: 'learning',
    contentMarkdown: 'Original body',
    previousTidyBackup: null,
    tags: [],
    isPinned: false,
    wordCount: 2,
    lastBrainstormPrompt: null,
    lastBrainstormAt: null,
    createdAt: 1000,
    updatedAt: 1000,
    deletedAt: null,
  };
  await db1.notes.put(baseNote);

  await mutateLocal(
    'notes',
    noteId,
    (prev, now) => ({
      ...prev!,
      title: 'Edit 1',
      contentMarkdown: 'Draft v1',
      updatedAt: now,
    }),
    'upsert',
    { db: db1 },
  );
  const afterSecond = await mutateLocal(
    'notes',
    noteId,
    (prev, now) => ({
      ...prev!,
      title: 'Edit 2',
      contentMarkdown: 'Draft v2',
      updatedAt: now,
    }),
    'upsert',
    { db: db1 },
  );

  const outboxRows = await db1._outbox.toArray();
  assert.equal(outboxRows.length, 1, 'Rapid edits must coalesce into 1 _outbox row');
  assert.equal((outboxRows[0].payload as Note).title, 'Edit 2');
  assert.equal(
    (outboxRows[0].previousSnapshot as Note | null)?.title,
    'Original title',
    'Coalescing must preserve earliest pre-sync snapshot',
  );
  assert.ok(afterSecond.updatedAt > baseNote.updatedAt, 'updatedAt must advance monotonically');
  console.log('  [PASS] Transactional _outbox coalescing & earliest snapshot preservation');

  // 3. Strict FK push ordering (documents MUST precede documentChapters)
  const dbFk = createArisiumDb(`arisium-test-fk-${Date.now()}`);
  const docId = crypto.randomUUID();
  const chapId = crypto.randomUUID();
  await mutateLocal(
    'documentChapters',
    chapId,
    (_prev, now): DocumentChapter => ({
      id: chapId,
      documentId: docId,
      chapterIndex: 0,
      title: 'Chapter 1',
      contentMarkdown: 'Hello chapter',
      rawSnapshot: null,
      wordCount: 2,
      scrollOffsetPx: 0,
      createdAt: now,
      updatedAt: now,
      deletedAt: null,
    }),
    'upsert',
    { db: dbFk },
  );
  await mutateLocal(
    'documents',
    docId,
    (_prev, now): LibraryItem => ({
      id: docId,
      title: 'Test Book',
      author: null,
      sourceType: 'md',
      sourceUrl: null,
      summary: null,
      tags: [],
      coverAccent: 'indigo',
      wordCount: 2,
      chapterCount: 1,
      isBookmarked: false,
      currentChapterIndex: 0,
      scrollProgress: 0,
      lastReadAt: null,
      createdAt: now,
      updatedAt: now,
      deletedAt: null,
    }),
    'upsert',
    { db: dbFk },
  );
  const sorted = sortOutboxForPush(await dbFk._outbox.toArray());
  assert.deepEqual(
    sorted.map((item) => item.entity),
    ['documents', 'documentChapters'],
    'documents must be pushed strictly before documentChapters',
  );
  console.log('  [PASS] Strict FK push ordering (documents -> documentChapters)');

  // 4. LWW conflict merge + 4xx single-row rollback + Copy draft payload
  const dbSync = createArisiumDb(`arisium-test-sync-${Date.now()}`);
  const goodNoteId = crypto.randomUUID();
  const badNoteId = crypto.randomUUID();
  const conflictNoteId = crypto.randomUUID();

  await dbSync.notes.bulkPut([
    { ...baseNote, id: goodNoteId, title: 'Before good' },
    { ...baseNote, id: badNoteId, title: 'Stable server note', contentMarkdown: 'Safe body' },
    { ...baseNote, id: conflictNoteId, title: 'Stale local', updatedAt: 1000 },
  ]);

  await mutateLocal(
    'notes',
    goodNoteId,
    (prev, now) => ({ ...prev!, title: 'Accepted edit', updatedAt: now }),
    'upsert',
    { db: dbSync },
  );
  await mutateLocal(
    'notes',
    badNoteId,
    (prev, now) => ({
      ...prev!,
      title: 'Rejected edit',
      contentMarkdown: 'Unsaved draft text to copy',
      updatedAt: now,
    }),
    'upsert',
    { db: dbSync },
  );
  await mutateLocal(
    'notes',
    conflictNoteId,
    (prev) => ({ ...prev!, title: 'Older local edit', updatedAt: 2000 }),
    'upsert',
    { db: dbSync },
  );

  const notices: SyncNotice[] = [];
  const engine = new SyncEngine({
    db: dbSync,
    fetchImpl: (async (_input, init) => {
      const body = JSON.parse(String(init?.body)) as {
        operations: Array<{ outboxId: string; entityId: string; entity: string }>;
      };
      const goodOp = body.operations.find((op) => op.entityId === goodNoteId)!;
      const badOp = body.operations.find((op) => op.entityId === badNoteId)!;
      const conflictOp = body.operations.find((op) => op.entityId === conflictNoteId)!;

      return new Response(
        JSON.stringify({
          acceptedIds: [goodOp.outboxId, conflictOp.outboxId],
          conflicts: [
            {
              entity: 'notes',
              entityId: conflictNoteId,
              serverRecord: {
                ...baseNote,
                id: conflictNoteId,
                title: 'Newer server winner',
                updatedAt: 9_999_999_999_999,
              },
            },
          ],
          rejected: [
            {
              outboxId: badOp.outboxId,
              entity: 'notes',
              entityId: badNoteId,
              reason: 'Rejected by validation',
            },
          ],
          serverTime: Date.now(),
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }) as typeof fetch,
  });
  engine.subscribeNotices((n) => notices.push(n));

  await engine.pushOnce();

  assert.equal((await dbSync.notes.get(goodNoteId))?.title, 'Accepted edit');
  assert.equal(
    (await dbSync.notes.get(badNoteId))?.title,
    'Stable server note',
    '4xx rejection must rollback ONLY the rejected row to previousSnapshot',
  );
  assert.equal(
    (await dbSync.notes.get(conflictNoteId))?.title,
    'Newer server winner',
    'LWW conflict must adopt newer server record',
  );
  assert.equal(await dbSync._outbox.count(), 0);
  assert.equal(notices.length, 1);
  assert.equal(notices[0].kind, 'rejected_rollback');
  if (notices[0].kind === 'rejected_rollback') {
    assert.equal(notices[0].draftText, 'Unsaved draft text to copy');
  }
  console.log('  [PASS] LWW conflict merge & 4xx single-row rollback with Copy draft');

  // 5. Delta pull skips active _outbox + Device-2 race-safe Q11 seed
  const dbDev2 = createArisiumDb(`arisium-test-dev2-${Date.now()}`);
  const seeded = await seedStarterPlaceholdersIfEmpty(dbDev2);
  assert.equal(seeded, true);
  assert.equal(await dbDev2.pins.count(), 5, 'Should seed Aris 5 daily dles');
  assert.equal(await dbDev2._outbox.count(), 0, 'Starter placeholders must NOT enqueue _outbox');

  // Simulate editing 1 starter pin BEFORE initial pull resolves
  await mutateLocal(
    'pins',
    STARTER_PIN_IDS[0],
    (prev, now) => ({ ...prev!, title: 'Krillion Edited Locally', updatedAt: now }),
    'upsert',
    { db: dbDev2 },
  );

  const cloudPinId = crypto.randomUUID();
  const dev2Engine = new SyncEngine({
    db: dbDev2,
    fetchImpl: (async () =>
      new Response(
        JSON.stringify({
          data: {
            pins: [
              { ...validPin, id: cloudPinId, title: 'Cloud Pin', updatedAt: STARTER_SEED_EPOCH + 500 },
              // Also send an older remote version of STARTER_PIN_IDS[0] to confirm active _outbox is skipped
              { ...validPin, id: STARTER_PIN_IDS[0], title: 'Stale Cloud Krillion', updatedAt: STARTER_SEED_EPOCH + 900 },
            ],
            documents: [],
            documentChapters: [],
            notes: [],
            tasks: [],
            mochiState: [],
            mochiThreads: [],
          },
          serverTime: Date.now(),
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      )) as typeof fetch,
  });

  await dev2Engine.pullOnce();

  const remainingPins = await dbDev2.pins.toArray();
  const titles = remainingPins.map((p) => p.title).sort();
  assert.deepEqual(
    titles,
    ['Cloud Pin', 'Krillion Edited Locally'],
    'Device-2 pull must discard untouched placeholders, pull cloud rows, and preserve active _outbox edits',
  );
  console.log('  [PASS] Delta pull skips active _outbox & Device-2 Q11 seed avoids duplicates');

  // 6. 401 pauses sync & preserves local _outbox
  const authNotices: SyncNotice[] = [];
  const authEngine = new SyncEngine({
    db: dbDev2,
    fetchImpl: (async () => new Response('Unauthorized', { status: 401 })) as typeof fetch,
  });
  authEngine.subscribeNotices((n) => authNotices.push(n));

  const res401 = await authEngine.pushOnce();
  assert.equal(res401.pausedAuth, true);
  assert.equal(authEngine.getSnapshot().status, 'auth_expired');
  assert.equal(await dbDev2._outbox.count(), 1, '401 must preserve _outbox safely');
  assert.equal(authNotices[0]?.kind, 'auth_expired');
  console.log('  [PASS] 401 auth pause preserves local _outbox and notifies user');

  await Promise.all([db1.delete(), dbFk.delete(), dbSync.delete(), dbDev2.delete()]);

  // 7. Pass 9: v1 -> v2 Zod defaults (shellColor + 8 mochiState fields)
  const legacyPinPayload = {
    id: crypto.randomUUID(),
    title: 'Legacy Pin',
    url: 'https://example.com',
    category: 'daily' as const,
    visualType: 'folder' as const,
    accentColor: 'teal',
    iconUrl: null,
    description: null,
    sortOrder: 1000,
    playedDate: null,
    lastVisitedAt: null,
    createdAt: 1000,
    updatedAt: 2000,
    deletedAt: null,
  };
  const parsedLegacyPin = pinnedSiteSchema.parse(legacyPinPayload);
  assert.equal(parsedLegacyPin.shellColor, null);

  const legacyMochiPayload = {
    id: 'singleton' as const,
    energy: 80,
    boredom: 25,
    affection: 70,
    lastTickAt: 3000,
    lastFedAt: null,
    posXRatio: 0.5,
    activityLevel: 'normal' as const,
    stayHere: false,
    sfxEnabled: false,
    proactiveNudgesEnabled: true,
    showAmbientGreetings: true,
    readerPrefs: { ...DEFAULT_READER_PREFS },
    createdAt: 1000,
    updatedAt: 3000,
    deletedAt: null,
  };
  const parsedLegacyMochi = mochiStateSchema.parse(legacyMochiPayload);
  assert.equal(parsedLegacyMochi.searchEngine, 'duckduckgo');
  assert.equal(parsedLegacyMochi.searchCustomUrl, null);
  assert.equal(parsedLegacyMochi.searchOpenInNewTab, false);
  assert.equal(parsedLegacyMochi.mochiProactiveBubbles, true);
  assert.equal(parsedLegacyMochi.bowlXRatio, 0.78);
  assert.equal(parsedLegacyMochi.bowlFoodLevel, 100);
  assert.equal(parsedLegacyMochi.bowlLastRefillAt, null);
  assert.equal(parsedLegacyMochi.bowlAutoRefillMins, 45);
  console.log('  [PASS] v1 -> v2 schema defaults for pinnedSite and mochiState');

  // 8. Pass 9: pinShellColorSchema & isSafeSearchTemplateUrl validation
  for (const preset of PIN_SHELL_PRESETS) {
    assert.equal(pinShellColorSchema.safeParse(preset).success, true);
  }
  assert.equal(pinShellColorSchema.safeParse('#3B5B6E').success, true);
  assert.equal(pinShellColorSchema.safeParse('#abcdef').success, true);
  for (const badColor of ['#fff', '#12345G', 'rgb(0,0,0)', 'neon', '']) {
    assert.equal(
      pinShellColorSchema.safeParse(badColor).success,
      false,
      `Expected shellColor "${badColor}" to be rejected`,
    );
  }

  assert.equal(isSafeSearchTemplateUrl('https://kagi.com/search?q=%s'), true);
  assert.equal(isSafeSearchTemplateUrl('https://example.org/?q=%s&lang=en'), true);
  for (const badTemplate of [
    'http://example.com/?q=%s',
    'https://example.com/?q=missing',
    'javascript:alert(%s)',
    'not a url %s',
    '',
  ]) {
    assert.equal(
      isSafeSearchTemplateUrl(badTemplate),
      false,
      `Expected search template "${badTemplate}" to be rejected`,
    );
  }
  console.log('  [PASS] pinShellColorSchema & isSafeSearchTemplateUrl validation');

  // 9. Pass 9: Dexie v1 -> v2 upgrade preserves updatedAt and creates zero _outbox churn
  const upgradeDbName = `arisium-test-upgrade-${Date.now()}`;
  const legacyDb = new Dexie(upgradeDbName);
  legacyDb.version(1).stores({
    pins: 'id, category, sortOrder, updatedAt, deletedAt',
    documents: 'id, isBookmarked, lastReadAt, updatedAt, *tags',
    documentChapters: 'id, [documentId+chapterIndex], documentId, updatedAt',
    notes: 'id, kind, isPinned, updatedAt, *tags',
    tasks: 'id, [columnId+sortOrder], dueAt, gcalSyncStatus, updatedAt',
    mochiState: 'id, updatedAt',
    mochiThreads: 'id, updatedAt',
    _outbox: 'id, [entity+entityId], nextRetryAt, createdAt',
    _syncMeta: 'key',
  });
  await legacyDb.open();
  await legacyDb.table('pins').put(legacyPinPayload);
  await legacyDb.table('mochiState').put(legacyMochiPayload);
  legacyDb.close();

  const upgradedDb = createArisiumDb(upgradeDbName);
  await upgradedDb.open();
  const upgradedPin = await upgradedDb.pins.get(legacyPinPayload.id);
  const upgradedMochi = await upgradedDb.mochiState.get('singleton');
  assert.equal(upgradedPin?.shellColor, null);
  assert.equal(upgradedPin?.updatedAt, 2000, 'Upgrade must preserve pin updatedAt');
  assert.equal(upgradedMochi?.searchEngine, 'duckduckgo');
  assert.equal(upgradedMochi?.searchCustomUrl, null);
  assert.equal(upgradedMochi?.searchOpenInNewTab, false);
  assert.equal(upgradedMochi?.mochiProactiveBubbles, true);
  assert.equal(upgradedMochi?.bowlXRatio, 0.78);
  assert.equal(upgradedMochi?.bowlFoodLevel, 100);
  assert.equal(upgradedMochi?.bowlLastRefillAt, null);
  assert.equal(upgradedMochi?.bowlAutoRefillMins, 45);
  assert.equal(upgradedMochi?.updatedAt, 3000, 'Upgrade must preserve mochiState updatedAt');
  assert.equal(await upgradedDb._outbox.count(), 0, 'Upgrade must not enqueue _outbox churn');
  await upgradedDb.delete();
  console.log('  [PASS] Dexie v1 -> v2 upgrade preserves updatedAt with zero _outbox churn');

  // 10. Pass 9: Backup schema accepts both version 1 and version 2
  const emptyData = {
    pins: [legacyPinPayload],
    documents: [],
    documentChapters: [],
    notes: [],
    tasks: [],
    mochiState: [legacyMochiPayload],
    mochiThreads: [],
  };
  const v1Backup = workspaceBackupSchema.safeParse({
    version: 1,
    exportedAt: 1000,
    data: emptyData,
  });
  assert.equal(v1Backup.success, true, 'v1 backup must remain importable');
  if (v1Backup.success) {
    assert.equal(v1Backup.data.data.pins[0].shellColor, null);
    assert.equal(v1Backup.data.data.mochiState[0].searchEngine, 'duckduckgo');
  }

  const v2Backup = workspaceBackupSchema.safeParse({
    version: 2,
    exportedAt: 2000,
    data: {
      ...emptyData,
      pins: [{ ...legacyPinPayload, shellColor: 'cobalt' }],
      mochiState: [{ ...parsedLegacyMochi, searchEngine: 'brave', bowlAutoRefillMins: 30 }],
    },
  });
  assert.equal(v2Backup.success, true, 'v2 backup must import cleanly');
  assert.equal(
    workspaceBackupSchema.safeParse({ version: 3, exportedAt: 2000, data: emptyData }).success,
    false,
    'Unknown backup version must be rejected',
  );
  console.log('  [PASS] Workspace backup schema accepts v1 & v2 and rejects v3');

  // 11. Pass 16A: Multi-device documentChapters mismatched-ID conflict reconciliation + canonical outbox guard
  const dbChapConflict = createArisiumDb(`arisium-test-chap-conflict-${Date.now()}`);
  const sharedDocId = crypto.randomUUID();
  const localCollidingId = crypto.randomUUID();
  const canonicalServerId = crypto.randomUUID();

  await mutateLocal(
    'documentChapters',
    localCollidingId,
    (_prev, now): DocumentChapter => ({
      id: localCollidingId,
      documentId: sharedDocId,
      chapterIndex: 4,
      title: 'Device B colliding chapter',
      contentMarkdown: 'Device B body',
      rawSnapshot: 'Device B body',
      wordCount: 3,
      scrollOffsetPx: 0,
      createdAt: now,
      updatedAt: now + 5000, // Even with newer timestamp, colliding local ID must be removed
      deletedAt: null,
    }),
    'upsert',
    { db: dbChapConflict },
  );

  const chapterConflictEngine = new SyncEngine({
    db: dbChapConflict,
    fetchImpl: (async (_input, init) => {
      const body = JSON.parse(String(init?.body)) as {
        operations: Array<{ outboxId: string; entityId: string }>;
      };
      const op = body.operations[0]!;
      return new Response(
        JSON.stringify({
          acceptedIds: [op.outboxId],
          conflicts: [
            {
              entity: 'documentChapters',
              entityId: localCollidingId,
              serverRecord: {
                id: canonicalServerId,
                documentId: sharedDocId,
                chapterIndex: 4,
                title: 'Device A canonical chapter',
                contentMarkdown: 'Device A body',
                rawSnapshot: 'Device A body',
                wordCount: 3,
                scrollOffsetPx: 120,
                createdAt: 1000,
                updatedAt: 2000,
                deletedAt: null,
              },
            },
          ],
          rejected: [],
          serverTime: Date.now(),
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }) as typeof fetch,
  });

  await chapterConflictEngine.pushOnce();

  assert.equal(
    await dbChapConflict.documentChapters.get(localCollidingId),
    undefined,
    'Colliding local chapter ID must be deleted on mismatched-ID conflict',
  );
  const adoptedCanonical = await dbChapConflict.documentChapters.get(canonicalServerId);
  assert.equal(adoptedCanonical?.title, 'Device A canonical chapter');
  assert.equal(await dbChapConflict._outbox.count(), 0, 'Colliding outbox row must be cleared');

  // Guard check: if a newer pending _outbox entry already exists for canonicalServerId, never clobber it!
  const localCollidingId2 = crypto.randomUUID();
  await mutateLocal(
    'documentChapters',
    canonicalServerId,
    (prev): DocumentChapter => ({
      ...prev!,
      title: 'Newer local edit on canonical ID',
      updatedAt: 9_999_999_999_000,
    }),
    'upsert',
    { db: dbChapConflict },
  );
  await mutateLocal(
    'documentChapters',
    localCollidingId2,
    (_prev, now): DocumentChapter => ({
      id: localCollidingId2,
      documentId: sharedDocId,
      chapterIndex: 4,
      title: 'Another colliding local ID',
      contentMarkdown: 'Stale collision',
      rawSnapshot: 'Stale collision',
      wordCount: 2,
      scrollOffsetPx: 0,
      createdAt: now,
      updatedAt: 1500,
      deletedAt: null,
    }),
    'upsert',
    { db: dbChapConflict },
  );

  const guardEngine = new SyncEngine({
    db: dbChapConflict,
    fetchImpl: (async (_input, init) => {
      const body = JSON.parse(String(init?.body)) as {
        operations: Array<{ outboxId: string; entityId: string }>;
      };
      const collidingOp = body.operations.find((op) => op.entityId === localCollidingId2)!;
      // Only acknowledge collidingOp with older serverRecord for canonicalServerId; leave canonicalServerId pending
      return new Response(
        JSON.stringify({
          acceptedIds: [collidingOp.outboxId],
          conflicts: [
            {
              entity: 'documentChapters',
              entityId: localCollidingId2,
              serverRecord: {
                id: canonicalServerId,
                documentId: sharedDocId,
                chapterIndex: 4,
                title: 'Stale server canonical record',
                contentMarkdown: 'Stale',
                rawSnapshot: 'Stale',
                wordCount: 1,
                scrollOffsetPx: 0,
                createdAt: 1000,
                updatedAt: 3000,
                deletedAt: null,
              },
            },
          ],
          rejected: [],
          serverTime: Date.now(),
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }) as typeof fetch,
  });

  await guardEngine.pushOnce();

  assert.equal(
    await dbChapConflict.documentChapters.get(localCollidingId2),
    undefined,
    'Second colliding local ID must still be deleted',
  );
  assert.equal(
    (await dbChapConflict.documentChapters.get(canonicalServerId))?.title,
    'Newer local edit on canonical ID',
    'Must never clobber a newer pending _outbox entry for serverRecord.id',
  );
  chapterConflictEngine.stop();
  guardEngine.stop();
  await dbChapConflict.delete();
  console.log('  [PASS] documentChapters mismatched-ID conflict cleanup & canonical _outbox guard');

  console.log('ALL SYNC & VALIDATION CHECKS PASSED (11/11).');
}

run().catch((err) => {
  console.error('Self-check failed:', err);
  process.exit(1);
});
