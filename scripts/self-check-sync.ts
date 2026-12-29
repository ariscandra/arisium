import 'fake-indexeddb/auto';
import assert from 'node:assert/strict';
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
import { pinnedSiteSchema } from '../src/lib/sync/schemas';
import type { DocumentChapter, LibraryItem, Note, PinnedSite } from '../src/lib/types';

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
  console.log('ALL PASS 2 SYNC & VALIDATION CHECKS PASSED (6/6).');
}

run().catch((err) => {
  console.error('Self-check failed:', err);
  process.exit(1);
});
