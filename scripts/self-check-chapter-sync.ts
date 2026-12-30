import 'fake-indexeddb/auto';
import assert from 'node:assert/strict';
import { createArisiumDb } from '@/lib/db/dexie';
import {
  AUTO_CHECK_COOLDOWN_MS,
  DEFAULT_429_BACKOFF_MS,
  appendChaptersToBook,
  deriveChapterUuid,
  isAo3BackoffActive,
  isEligibleAo3Url,
  readAo3Backoff,
  recordAo3Backoff,
  resetChapterSyncStateForTest,
  runBookUpdateCheck,
  selectAutoCheckCandidates,
  shouldTriggerAo3Backoff,
  writeBookSyncMeta,
  type StorageLike,
} from '@/lib/import/chapter-sync';
import {
  extractAo3WorkId,
  parseAo3ChaptersMeta,
  parseAo3NavigateLinks,
} from '@/lib/import/server-html-parser';
import { parseRetryAfterHeader, safeFetchHtml } from '@/lib/import/ssrf';
import { workspaceBus } from '@/lib/mochi/events';
import { documentChapterSchema } from '@/lib/sync/schemas';
import type { DocumentChapter, LibraryItem } from '@/lib/types';

function createMemoryStorage(): StorageLike {
  const map = new Map<string, string>();
  return {
    getItem(key: string) {
      return map.get(key) ?? null;
    },
    setItem(key: string, value: string) {
      map.set(key, value);
    },
    removeItem(key: string) {
      map.delete(key);
    },
  };
}

function makeDoc(overrides: Partial<LibraryItem> = {}): LibraryItem {
  return {
    id: crypto.randomUUID(),
    title: 'Sample AO3 Work',
    author: 'Author',
    sourceType: 'url',
    sourceUrl: 'https://archiveofourown.org/works/4235662?view_full_work=true&view_adult=true',
    summary: 'Summary',
    tags: ['fiction'],
    coverAccent: 'indigo',
    wordCount: 3000,
    chapterCount: 2,
    isBookmarked: false,
    currentChapterIndex: 1,
    scrollProgress: 0.6,
    lastReadAt: 5000,
    createdAt: 1000,
    updatedAt: 5000,
    deletedAt: null,
    ...overrides,
  };
}

async function run() {
  console.log('Running Pass 16A AO3 chapter sync self-check...');

  // 1. Exact AO3 hostname equality & workId extraction
  assert.equal(extractAo3WorkId('https://archiveofourown.org/works/4235662'), '4235662');
  assert.equal(
    extractAo3WorkId('https://www.archiveofourown.org/works/4235662/chapters/9999?view_adult=true'),
    '4235662',
  );
  assert.equal(
    extractAo3WorkId('https://archiveofourown.org/works/4235662/navigate'),
    '4235662',
  );
  assert.equal(extractAo3WorkId('https://evilarchiveofourown.org/works/4235662'), null);
  assert.equal(extractAo3WorkId('https://archiveofourown.org.evil.com/works/4235662'), null);
  assert.equal(extractAo3WorkId('https://archiveofourown.org/users/login'), null);
  assert.equal(isEligibleAo3Url('https://archiveofourown.org/works/12345'), true);
  assert.equal(isEligibleAo3Url('https://evilarchiveofourown.org/works/12345'), false);
  console.log('  [PASS] Exact AO3 hostname equality & workId extraction');

  // 2. AO3 /navigate link parsing & strict chapterId validation
  const navigateHtml = `
    <html><body>
      <ol class="chapter index group">
        <li><a href="/works/4235662/chapters/1001">1. Opening</a></li>
        <li><a href="/works/4235662/chapters/1002?view_adult=true">2. Middle</a></li>
        <li><a href="/works/4235662/chapters/1002">Duplicate ignored</a></li>
        <li><a href="/works/9999999/chapters/1003">Wrong work ignored</a></li>
        <li><a href="/works/4235662/chapters/abc123">Non-digit ignored</a></li>
        <li><a href="https://evil.example/works/4235662/chapters/1004">Evil host ignored</a></li>
        <li><a href="https://archiveofourown.org/works/4235662/chapters/1005#workskin">3. Ending</a></li>
      </ol>
    </body></html>`;
  const navLinks = parseAo3NavigateLinks(navigateHtml, '4235662');
  assert.deepEqual(navLinks, [
    { chapterId: '1001', title: '1. Opening' },
    { chapterId: '1002', title: '2. Middle' },
    { chapterId: '1005', title: '3. Ending' },
  ]);
  console.log('  [PASS] AO3 /navigate link parser & strict digit chapterId validation');

  // 3. <dd class="chapters"> metadata parser
  assert.deepEqual(
    parseAo3ChaptersMeta('<dl class="stats"><dd class="chapters">5/12</dd></dl>'),
    { published: 5, expected: 12, isComplete: false },
  );
  assert.deepEqual(
    parseAo3ChaptersMeta('<dl class="stats"><dd class="chapters">12/12</dd></dl>'),
    { published: 12, expected: 12, isComplete: true },
  );
  assert.deepEqual(
    parseAo3ChaptersMeta('<dl class="stats"><dd class="chapters">7/?</dd></dl>'),
    { published: 7, expected: null, isComplete: false },
  );
  assert.equal(parseAo3ChaptersMeta('<dl class="stats"><dd class="chapters">invalid</dd></dl>'), null);
  console.log('  [PASS] <dd class="chapters"> published/expected/isComplete parser');

  // 4. Retry-After header parsing & safeFetchHtml 429 retryAfterSeconds surfacing
  const nowRef = Date.UTC(2026, 11, 30, 12, 0, 0);
  assert.equal(parseRetryAfterHeader('120', nowRef), 120);
  assert.equal(parseRetryAfterHeader('999999', nowRef), 86_400);
  assert.equal(parseRetryAfterHeader('0', nowRef), undefined);
  assert.equal(parseRetryAfterHeader('-10', nowRef), undefined);
  assert.equal(
    parseRetryAfterHeader(new Date(nowRef + 45_000).toUTCString(), nowRef),
    45,
  );
  assert.equal(
    parseRetryAfterHeader(new Date(nowRef - 5_000).toUTCString(), nowRef),
    undefined,
  );

  const res429 = await safeFetchHtml('https://archiveofourown.org/works/4235662/navigate', {
    lookupFn: async () => ['93.184.216.34'],
    fetchImpl: async () =>
      new Response('Too Many Requests', {
        status: 429,
        headers: { 'Retry-After': '300' },
      }),
  });
  assert.equal(res429.status, 429);
  assert.equal(res429.retryAfterSeconds, 300);
  console.log('  [PASS] Retry-After header parsing & safeFetchHtml 429 retryAfterSeconds');

  // 5. Global 429 circuit breaker triggers on BOTH full rate_limited AND partial synced with retryAfterSeconds
  assert.equal(shouldTriggerAo3Backoff({ status: 'rate_limited' }), true);
  assert.equal(
    shouldTriggerAo3Backoff({ status: 'synced', retryAfterSeconds: 600 }),
    true,
    'Partial synced response carrying retryAfterSeconds must trigger global backoff',
  );
  assert.equal(shouldTriggerAo3Backoff({ status: 'synced' }), false);

  const memStorage = createMemoryStorage();
  const backoff = recordAo3Backoff(120, 100_000, memStorage);
  assert.equal(
    backoff.backoffUntil,
    100_000 + DEFAULT_429_BACKOFF_MS,
    'Backoff floor must be 15 minutes',
  );
  assert.equal(isAo3BackoffActive(100_000 + 60_000, memStorage), true);
  assert.equal(isAo3BackoffActive(100_000 + DEFAULT_429_BACKOFF_MS + 1, memStorage), false);
  console.log('  [PASS] Global 15m 429 circuit breaker (full & partial responses)');

  // 6. Auto-check cooldown, max 3 per visit, skip complete, priority ordering
  const selStorage = createMemoryStorage();
  const nowSel = 10_000_000_000;
  const docComplete = makeDoc({ title: 'Complete', lastReadAt: nowSel });
  const docFresh = makeDoc({ title: 'Fresh', lastReadAt: nowSel - 10 });
  const docStale1 = makeDoc({ title: 'Stale Oldest Read', lastReadAt: 1000, isBookmarked: true });
  const docStale2 = makeDoc({ title: 'Stale Most Recent', lastReadAt: 9000 });
  const docStale3 = makeDoc({ title: 'Stale Mid', lastReadAt: 5000 });
  const docStale4 = makeDoc({ title: 'Stale Fourth', lastReadAt: 2000 });
  const docNonAo3 = makeDoc({ title: 'EPUB', sourceUrl: null, sourceType: 'epub' });

  writeBookSyncMeta(
    docComplete.id,
    { lastCheckedAt: nowSel - AUTO_CHECK_COOLDOWN_MS - 1000, remoteStatus: 'complete' },
    selStorage,
  );
  writeBookSyncMeta(
    docFresh.id,
    { lastCheckedAt: nowSel - 1000, remoteStatus: 'ok' },
    selStorage,
  );

  const selected = selectAutoCheckCandidates(
    [docComplete, docFresh, docStale1, docStale2, docStale3, docStale4, docNonAo3],
    { nowMs: nowSel, storage: selStorage },
  );
  assert.deepEqual(
    selected.map((d) => d.title),
    ['Stale Most Recent', 'Stale Mid', 'Stale Fourth'],
    'Must select max 3 stale non-complete AO3 books sorted by most recently read',
  );

  recordAo3Backoff(900, nowSel, selStorage);
  assert.equal(
    selectAutoCheckCandidates([docStale2], { nowMs: nowSel + 1000, storage: selStorage }).length,
    0,
    'Active backoff must suppress auto-checks',
  );
  console.log('  [PASS] Auto-check 6h cooldown, complete skip, max-3 priority & backoff suppression');

  // 7. Deterministic RFC 4122 v5 UUID passes Zod documentChapterSchema
  const testDocId = crypto.randomUUID();
  const uuidA1 = await deriveChapterUuid(testDocId, 12);
  const uuidA2 = await deriveChapterUuid(testDocId, 12);
  const uuidB = await deriveChapterUuid(testDocId, 13);
  assert.equal(uuidA1, uuidA2, 'deriveChapterUuid must be deterministic');
  assert.notEqual(uuidA1, uuidB, 'Different chapterIndex must yield different UUID');
  assert.match(
    uuidA1,
    /^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
    'Must be valid RFC 4122 version-5 variant-1 UUID',
  );
  const parsedChap = documentChapterSchema.safeParse({
    id: uuidA1,
    documentId: testDocId,
    chapterIndex: 12,
    title: 'Chapter 13',
    contentMarkdown: 'New prose',
    rawSnapshot: 'New prose',
    wordCount: 2,
    scrollOffsetPx: 0,
    createdAt: 1000,
    updatedAt: 1000,
    deletedAt: null,
  });
  assert.equal(parsedChap.success, true, 'Derived UUID must pass Zod documentChapterSchema');
  console.log('  [PASS] Deterministic RFC 4122 v5 deriveChapterUuid passes Zod validation');

  // 8. Lossless appendChaptersToBook + proportional scrollProgress rescale + event emission + partial 429 runBookUpdateCheck
  const testDb = createArisiumDb(`arisium-test-chapter-sync-${Date.now()}`);
  const doc = makeDoc({
    chapterCount: 2,
    wordCount: 1000,
    currentChapterIndex: 1,
    scrollProgress: 0.8,
  });
  await testDb.documents.put(doc);

  const ch0: DocumentChapter = {
    id: crypto.randomUUID(),
    documentId: doc.id,
    chapterIndex: 0,
    title: 'Ch 1 Edited',
    contentMarkdown: 'User edited chapter 1',
    rawSnapshot: 'Raw ch 1',
    wordCount: 500,
    scrollOffsetPx: 420,
    createdAt: 1000,
    updatedAt: 2000,
    deletedAt: null,
  };
  const ch1: DocumentChapter = {
    id: crypto.randomUUID(),
    documentId: doc.id,
    chapterIndex: 1,
    title: 'Ch 2 Current',
    contentMarkdown: 'User reading chapter 2',
    rawSnapshot: 'Raw ch 2',
    wordCount: 500,
    scrollOffsetPx: 980,
    createdAt: 1000,
    updatedAt: 2500,
    deletedAt: null,
  };
  // Include a soft-deleted row to confirm knownChapterCount uses active non-deleted count
  const chDeleted: DocumentChapter = {
    id: crypto.randomUUID(),
    documentId: doc.id,
    chapterIndex: 99,
    title: 'Deleted ghost',
    contentMarkdown: 'Deleted',
    rawSnapshot: null,
    wordCount: 10,
    scrollOffsetPx: 0,
    createdAt: 1000,
    updatedAt: 1500,
    deletedAt: 1600,
  };
  await testDb.documentChapters.bulkPut([ch0, ch1, chDeleted]);

  const syncedEvents: Array<{ documentId: string; addedCount: number; newTotal: number; firstNewChapterIndex: number }> = [];
  const unsub = workspaceBus.on('library:chapters-synced', (payload) => {
    syncedEvents.push(payload);
  });

  const appendRes = await appendChaptersToBook(
    doc.id,
    [
      {
        chapterIndex: 2,
        title: 'Chapter 3: Rain',
        contentMarkdown: 'Brand new third chapter.',
        rawSnapshot: 'Brand new third chapter.',
        wordCount: 400,
      },
      {
        chapterIndex: 3,
        title: 'Chapter 4: Dawn',
        contentMarkdown: 'Brand new fourth chapter.',
        rawSnapshot: 'Brand new fourth chapter.',
        wordCount: 600,
      },
    ],
    { db: testDb },
  );
  unsub();

  assert.equal(appendRes.addedCount, 2);
  assert.equal(appendRes.newTotal, 4);
  assert.equal(appendRes.firstNewChapterIndex, 2);

  const updatedDoc = await testDb.documents.get(doc.id);
  assert.ok(updatedDoc);
  assert.equal(updatedDoc.chapterCount, 4);
  assert.equal(updatedDoc.wordCount, 2000);
  assert.equal(updatedDoc.currentChapterIndex, 1, 'Must preserve currentChapterIndex');
  assert.ok(
    Math.abs(updatedDoc.scrollProgress - 0.4) < 1e-9,
    `Expected proportional scrollProgress 0.4 (0.8 * 2/4), got ${updatedDoc.scrollProgress}`,
  );

  const untouchedCh0 = await testDb.documentChapters.get(ch0.id);
  const untouchedCh1 = await testDb.documentChapters.get(ch1.id);
  assert.equal(untouchedCh0?.contentMarkdown, 'User edited chapter 1');
  assert.equal(untouchedCh0?.scrollOffsetPx, 420);
  assert.equal(untouchedCh1?.scrollOffsetPx, 980);

  assert.equal(syncedEvents.length, 1);
  assert.equal(syncedEvents[0].addedCount, 2);
  assert.equal(syncedEvents[0].newTotal, 4);
  assert.equal(syncedEvents[0].firstNewChapterIndex, 2);

  // Verify runBookUpdateCheck sends active non-deleted count (4, not 5) AND triggers backoff on partial 429
  resetChapterSyncStateForTest();
  const runStorage = createMemoryStorage();
  let seenKnownCount = -1;
  const partialRes = await runBookUpdateCheck(doc.id, {
    manual: true,
    deps: {
      db: testDb,
      storage: runStorage,
      now: () => 500_000,
      sleepFn: async () => {},
      fetchImpl: (async (_url, init) => {
        const parsed = JSON.parse(String(init?.body)) as { knownChapterCount: number };
        seenKnownCount = parsed.knownChapterCount;
        return new Response(
          JSON.stringify({
            status: 'synced',
            workId: '4235662',
            knownChapterCount: parsed.knownChapterCount,
            remoteChapterCount: 7,
            expectedChapters: null,
            isComplete: false,
            newChapters: [
              {
                chapterIndex: 4,
                title: 'Chapter 5: Partial',
                contentMarkdown: 'Fetched before 429.',
                rawSnapshot: 'Fetched before 429.',
                wordCount: 300,
              },
            ],
            hasMoreChapters: true,
            nextBatchOffset: 5,
            retryAfterSeconds: 600,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }) as typeof fetch,
    },
  });

  assert.equal(seenKnownCount, 4, 'knownChapterCount must exclude soft-deleted rows');
  assert.equal(partialRes.status, 'synced');
  assert.equal(partialRes.addedCount, 1);
  assert.equal(partialRes.hasMoreChapters, true);
  const recordedBackoff = readAo3Backoff(runStorage);
  assert.ok(
    recordedBackoff && recordedBackoff.backoffUntil >= 500_000 + DEFAULT_429_BACKOFF_MS,
    'Partial synced response with retryAfterSeconds must record global 15m backoff',
  );

  await testDb.delete();
  console.log('  [PASS] Lossless append, proportional rescale, active count & partial 429 backoff');
  console.log('ALL AO3 CHAPTER SYNC SELF-CHECKS PASSED (8/8).');
}

run().catch((err) => {
  console.error('Chapter sync self-check failed:', err);
  process.exit(1);
});
