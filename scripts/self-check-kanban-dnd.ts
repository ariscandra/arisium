import 'fake-indexeddb/auto';
import assert from 'node:assert/strict';
import { createArisiumDb } from '../src/lib/db/dexie';
import { mutateLocalBatch } from '../src/lib/db/mutations';
import {
  computeColumnInsertUpdates,
} from '../src/components/board/board-utils';
import { applyDragMove } from '../src/components/board/KanbanBoard';
import type { DocumentChapter, LibraryItem, Task, TaskColumnId } from '../src/lib/types';

function makeTask(id: string, columnId: TaskColumnId, sortOrder: number, dueAt: number | null = null): Task {
  return {
    id,
    createdAt: 1000,
    updatedAt: 1000,
    deletedAt: null,
    title: `Task ${id}`,
    description: null,
    columnId,
    sortOrder,
    priority: 'medium',
    tags: [],
    dueAt,
    isAllDay: true,
    syncToCalendar: false,
    gcalEventId: null,
    gcalSyncStatus: 'none',
    gcalLastError: null,
    completedAt: columnId === 'done' ? 1000 : null,
  };
}

function makeDoc(id: string, chapterCount: number): LibraryItem {
  return {
    id,
    createdAt: 1000,
    updatedAt: 1000,
    deletedAt: null,
    title: `Doc ${id}`,
    author: 'Author',
    sourceType: 'url',
    sourceUrl: 'https://archiveofourown.org/works/1',
    summary: null,
    tags: [],
    coverAccent: 'indigo',
    wordCount: 1000,
    chapterCount,
    currentChapterIndex: 0,
    scrollProgress: 0,
    isBookmarked: false,
    lastReadAt: null,
  };
}

function makeChapter(id: string, documentId: string, chapterIndex: number): DocumentChapter {
  return {
    id,
    documentId,
    chapterIndex,
    title: `Chapter ${chapterIndex + 1}`,
    contentMarkdown: `Body ${chapterIndex + 1}`,
    wordCount: 250,
    rawSnapshot: null,
    scrollOffsetPx: 0,
    createdAt: 1000,
    updatedAt: 1000,
    deletedAt: null,
  };
}

async function checkApplyDragMove() {
  const baseDraft: Record<TaskColumnId, Task[]> = {
    todo: [
      makeTask('a', 'todo', 1000),
      makeTask('b', 'todo', 2000, Date.now() + 3600_000),
      makeTask('c', 'todo', 3000),
    ],
    in_progress: [makeTask('d', 'in_progress', 1000)],
    done: [],
  };

  // 1. Intra-column reorder (a -> c)
  const reordered = applyDragMove(baseDraft, 'a', 'c', 'todo');
  assert.deepEqual(
    reordered.todo.map((t) => t.id),
    ['b', 'c', 'a'],
    'Intra-column drag should move card a to index of c',
  );
  // Immutability check (cancel rollback leaves baseDraft intact)
  assert.deepEqual(
    baseDraft.todo.map((t) => t.id),
    ['a', 'b', 'c'],
    'Cancel rollback must keep original snapshot untouched',
  );

  // 2. Same-slot no-op guard returns identical reference
  const sameSlot = applyDragMove(baseDraft, 'a', 'a', 'todo');
  assert.equal(sameSlot, baseDraft, 'Same-slot move must be a reference-preserving no-op');
  const sameColumnBg = applyDragMove(baseDraft, 'a', 'todo', 'todo');
  assert.equal(
    sameColumnBg,
    baseDraft,
    'Hovering source column background must not reorder',
  );

  // 3. Cross-column move onto existing task (b -> d in in_progress)
  const cross = applyDragMove(baseDraft, 'b', 'd', 'in_progress');
  assert.deepEqual(cross.todo.map((t) => t.id), ['a', 'c']);
  assert.deepEqual(cross.in_progress.map((t) => t.id), ['b', 'd']);
  assert.equal(cross.in_progress[0]?.columnId, 'in_progress');

  // 4. Empty-column drop (c -> done)
  const intoEmpty = applyDragMove(baseDraft, 'c', 'done', 'done');
  assert.deepEqual(intoEmpty.todo.map((t) => t.id), ['a', 'b']);
  assert.deepEqual(intoEmpty.done.map((t) => t.id), ['c']);
  assert.equal(intoEmpty.done[0]?.columnId, 'done');

  // 5. Filtered-board sortOrder preservation (dragged against unfiltered draft)
  const filteredMove = applyDragMove(baseDraft, 'b', 'a', 'todo');
  const updates = computeColumnInsertUpdates(
    filteredMove.todo,
    'b',
    filteredMove.todo.findIndex((t) => t.id === 'b'),
  );
  assert.deepEqual(updates, [{ id: 'b', sortOrder: 0 }]);
  assert.equal(filteredMove.todo[2]?.id, 'c', 'Hidden unfiltered task must remain in draft');
}

async function checkMutateLocalBatch() {
  const testDb = createArisiumDb(`arisium-batch-test-${crypto.randomUUID()}`);
  try {
    // Empty batch is a complete no-op
    let schedulerCalls: number[] = [];
    const emptyRes = await mutateLocalBatch([], {
      db: testDb,
      schedulePush: (ms) => schedulerCalls.push(ms),
    });
    assert.deepEqual(emptyRes, []);
    assert.equal(schedulerCalls.length, 0);

    // Seed initial document & task
    const initialDoc = makeDoc('doc-1', 1);
    const initialTask = makeTask('t-1', 'todo', 1000);
    await testDb.documents.put(initialDoc);
    await testDb.tasks.put(initialTask);

    // Heterogeneous batch with duplicate (documents, 'doc-1') preserving earliest previousSnapshot
    schedulerCalls = [];
    const saved = await mutateLocalBatch(
      [
        {
          entity: 'documents',
          id: 'doc-1',
          updater: (prev, now) => ({
            ...(prev ?? initialDoc),
            chapterCount: 2,
            updatedAt: now,
          }),
        },
        {
          entity: 'documentChapters',
          id: 'ch-2',
          updater: (_prev, now) => ({
            ...makeChapter('ch-2', 'doc-1', 1),
            createdAt: now,
            updatedAt: now,
          }),
        },
        {
          entity: 'documents',
          id: 'doc-1',
          updater: (prev, now) => ({
            ...(prev ?? initialDoc),
            chapterCount: 3,
            updatedAt: now,
          }),
        },
        {
          entity: 'tasks',
          id: 't-1',
          updater: (prev, now) => ({
            ...(prev ?? initialTask),
            columnId: 'in_progress',
            sortOrder: 500,
            updatedAt: now,
          }),
        },
      ],
      {
        db: testDb,
        schedulePush: (ms) => schedulerCalls.push(ms),
      },
    );

    assert.equal(saved.length, 4);
    assert.deepEqual(
      schedulerCalls,
      [400],
      'Single scheduler call must use max debounce (400ms for documentChapters)',
    );

    const finalDoc = await testDb.documents.get('doc-1');
    assert.equal(finalDoc?.chapterCount, 3);
    const finalCh = await testDb.documentChapters.get('ch-2');
    assert.equal(finalCh?.chapterIndex, 1);
    const finalTask = await testDb.tasks.get('t-1');
    assert.equal(finalTask?.columnId, 'in_progress');
    assert.equal(finalTask?.sortOrder, 500);

    const outboxRows = await testDb._outbox.toArray();
    assert.equal(
      outboxRows.length,
      3,
      'Duplicate (documents, doc-1) must coalesce into a single _outbox row',
    );
    const docOutbox = outboxRows.find(
      (row) => row.entity === 'documents' && row.entityId === 'doc-1',
    );
    assert.equal(
      (docOutbox?.previousSnapshot as LibraryItem | null)?.chapterCount,
      1,
      'Coalesced _outbox row must preserve earliest previousSnapshot',
    );
    assert.equal(
      (docOutbox?.payload as LibraryItem).chapterCount,
      3,
      'Coalesced _outbox row must store latest payload',
    );
  } finally {
    await testDb.delete();
  }
}

async function run() {
  await checkApplyDragMove();
  await checkMutateLocalBatch();
  console.log('self-check-kanban-dnd: OK (applyDragMove + heterogeneous mutateLocalBatch)');
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
