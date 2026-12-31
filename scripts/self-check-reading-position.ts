import assert from 'node:assert/strict';
import {
  HEIGHT_DRIFT_RATIO_THRESHOLD,
  READ_POS_STORAGE_PREFIX,
  canAcceptScrollWrite,
  canFlushScrollSnapshot,
  readLocalPositionMirror,
  readPosStorageKey,
  resolveTargetScrollOffset,
  writeLocalPositionMirror,
  type ReaderScrollSnapshot,
  type ReaderWriteGateState,
} from '../src/lib/library/reading-position';

function createMemoryStorage(initial?: Record<string, string>) {
  const store = new Map<string, string>(Object.entries(initial ?? {}));
  return {
    getItem(key: string): string | null {
      return store.has(key) ? store.get(key)! : null;
    },
    setItem(key: string, value: string): void {
      store.set(key, value);
    },
    raw: store,
  };
}

function checkMirrorVsDexieRecency() {
  assert.equal(HEIGHT_DRIFT_RATIO_THRESHOLD, 0.15);
  assert.equal(readPosStorageKey('ch-1'), `${READ_POS_STORAGE_PREFIX}ch-1`);

  // Newer localStorage mirror wins over stale Dexie offset (hard tab close)
  const newerMirror = resolveTargetScrollOffset({
    dbOffsetPx: 1200,
    dbUpdatedAt: 1_700_000_000_000,
    mirror: {
      offsetPx: 1850,
      ratio: 1850 / 4000,
      maxScroll: 4000,
      updatedAt: 1_700_000_000_500,
    },
    currentMaxScroll: 4000,
  });
  assert.equal(newerMirror, 1850, 'Newer localStorage mirror must win over stale Dexie offset');

  // Newer Dexie offset wins over stale localStorage mirror (cross-device sync)
  const newerDexie = resolveTargetScrollOffset({
    dbOffsetPx: 2400,
    dbUpdatedAt: 1_700_000_005_000,
    mirror: {
      offsetPx: 900,
      ratio: 900 / 4000,
      maxScroll: 4000,
      updatedAt: 1_700_000_001_000,
    },
    currentMaxScroll: 4000,
  });
  assert.equal(newerDexie, 2400, 'Newer Dexie offset must win over stale mirror');

  // Missing mirror falls back to Dexie offset
  const noMirror = resolveTargetScrollOffset({
    dbOffsetPx: 1500,
    dbUpdatedAt: 1_700_000_001_000,
    mirror: null,
    currentMaxScroll: 4000,
  });
  assert.equal(noMirror, 1500, 'Missing mirror must fall back to Dexie offset');
}

function checkHeightDriftProjection() {
  // Drift <= 15% (4000 -> 4560 = 14% drift, and boundary 4000 -> 4600 = 15% exact): preserve exact offsetPx
  const underThreshold = resolveTargetScrollOffset({
    dbOffsetPx: 2000,
    dbUpdatedAt: 1000,
    mirror: {
      offsetPx: 2000,
      ratio: 0.5,
      maxScroll: 4000,
      updatedAt: 1200,
    },
    currentMaxScroll: 4560,
  });
  assert.equal(underThreshold, 2000, 'Drift <= 15% (14%) must preserve exact offsetPx');

  const exactThreshold = resolveTargetScrollOffset({
    dbOffsetPx: 2000,
    dbUpdatedAt: 1000,
    mirror: {
      offsetPx: 2000,
      ratio: 0.5,
      maxScroll: 4000,
      updatedAt: 1200,
    },
    currentMaxScroll: 4600,
  });
  assert.equal(exactThreshold, 2000, 'Exact 15% drift must preserve exact offsetPx');

  // Drift > 15% (e.g. font size 18px -> 22px shifts maxScroll 4000 -> 5200, 30% drift): project ratio * currentMaxScroll
  const overThreshold = resolveTargetScrollOffset({
    dbOffsetPx: 2000,
    dbUpdatedAt: 1000,
    mirror: {
      offsetPx: 2000,
      ratio: 0.5,
      maxScroll: 4000,
      updatedAt: 1200,
    },
    currentMaxScroll: 5200,
  });
  assert.equal(overThreshold, 2600, 'Drift > 15% must project ratio * currentMaxScroll');

  // Also projects when Dexie committed 1ms after mirror with identical offsetPx (normal steady-state save)
  const overThresholdAfterDbCommit = resolveTargetScrollOffset({
    dbOffsetPx: 2000,
    dbUpdatedAt: 1201,
    mirror: {
      offsetPx: 2000,
      ratio: 0.5,
      maxScroll: 4000,
      updatedAt: 1200,
    },
    currentMaxScroll: 5200,
  });
  assert.equal(
    overThresholdAfterDbCommit,
    2600,
    'Drift > 15% must still project when Dexie committed matching offsetPx right after mirror write',
  );

  // Shrink > 15% (4000 -> 3000, 25% drift): project 0.5 * 3000 = 1500
  const shrinkOverThreshold = resolveTargetScrollOffset({
    dbOffsetPx: 2000,
    dbUpdatedAt: 1000,
    mirror: {
      offsetPx: 2000,
      ratio: 0.5,
      maxScroll: 4000,
      updatedAt: 1200,
    },
    currentMaxScroll: 3000,
  });
  assert.equal(shrinkOverThreshold, 1500, 'Negative height drift > 15% must project ratio * currentMaxScroll');

  // Guard against poisoned shrunk-route mirror (ratio 1.0 at tiny maxScroll 450 vs 6000 chapter):
  // must NOT teleport user to chapter end (6000)
  const poisonedShrunkRoute = resolveTargetScrollOffset({
    dbOffsetPx: 450,
    dbUpdatedAt: 1000,
    mirror: {
      offsetPx: 450,
      ratio: 1,
      maxScroll: 450,
      updatedAt: 1200,
    },
    currentMaxScroll: 6000,
  });
  assert.equal(
    poisonedShrunkRoute,
    450,
    'Poisoned shrunk-route mirror at ratio 1.0 must not project to chapter end',
  );
}

function checkBoundsClamping() {
  assert.equal(
    resolveTargetScrollOffset({
      dbOffsetPx: 1400,
      dbUpdatedAt: 1000,
      mirror: { offsetPx: 1400, ratio: 0.7, maxScroll: 2000, updatedAt: 1200 },
      currentMaxScroll: 0,
    }),
    0,
    'currentMaxScroll === 0 must clamp cleanly to 0',
  );

  assert.equal(
    resolveTargetScrollOffset({
      dbOffsetPx: 5000,
      dbUpdatedAt: 1000,
      mirror: null,
      currentMaxScroll: 3200,
    }),
    3200,
    'offsetPx > currentMaxScroll must clamp to currentMaxScroll',
  );

  assert.equal(
    resolveTargetScrollOffset({
      dbOffsetPx: -250,
      dbUpdatedAt: 1000,
      mirror: null,
      currentMaxScroll: 3200,
    }),
    0,
    'Negative offsetPx must clamp to 0',
  );
}

function checkWriteGateZeroClobberGuard() {
  const persistedWrites: Array<{ chapterId: string; offsetPx: number }> = [];

  const gate: ReaderWriteGateState = {
    hasRestoredCurrentChapter: false,
    isSwitchingChapter: false,
    isEditing: false,
    activeChapterId: 'ch-1',
    activeChapterIndex: 0,
  };
  let lastValidScroll: ReaderScrollSnapshot | null = null;

  const onScrollEvent = (offsetPx: number, maxScroll: number) => {
    if (!canAcceptScrollWrite(gate, gate.activeChapterId)) return;
    lastValidScroll = {
      chapterId: gate.activeChapterId!,
      chapterIndex: gate.activeChapterIndex,
      offsetPx,
      maxScroll,
    };
    persistedWrites.push({ chapterId: lastValidScroll.chapterId, offsetPx });
  };

  const onFlush = (expectedChapterId?: string | null) => {
    if (!canFlushScrollSnapshot(lastValidScroll, gate, expectedChapterId)) return;
    persistedWrites.push({
      chapterId: lastValidScroll.chapterId,
      offsetPx: lastValidScroll.offsetPx,
    });
  };

  // 1. Scroll event at y = 0 BEFORE restore completes -> MUST NOT write 0
  onScrollEvent(0, 4000);
  onFlush('ch-1');
  assert.equal(
    persistedWrites.length,
    0,
    'Pre-restore scroll event at y = 0 must produce zero writes',
  );

  // 2. Restore completes at 1420px; user scrolls to 1800px
  lastValidScroll = { chapterId: 'ch-1', chapterIndex: 0, offsetPx: 1420, maxScroll: 4000 };
  gate.hasRestoredCurrentChapter = true;
  onScrollEvent(1800, 4000);
  assert.deepEqual(
    persistedWrites,
    [{ chapterId: 'ch-1', offsetPx: 1800 }],
    'Post-restore user scroll must persist',
  );

  // 3. Chapter switch begins: outgoing ch-1 flushed from lastValidScroll (1800), then gate locks
  onFlush('ch-1');
  gate.isSwitchingChapter = true;
  gate.hasRestoredCurrentChapter = false;
  lastValidScroll = null;

  // Spurious scroll at y = 0 and unmount before incoming ch-2 resolves -> ZERO writes of 0
  onScrollEvent(0, 4000);
  onFlush('ch-1');
  onFlush('ch-2');

  const zeroWritesToCh1 = persistedWrites.filter(
    (w) => w.chapterId === 'ch-1' && w.offsetPx === 0,
  );
  const zeroWritesToCh2 = persistedWrites.filter(
    (w) => w.chapterId === 'ch-2' && w.offsetPx === 0,
  );
  assert.equal(zeroWritesToCh1.length, 0, 'Outgoing chapter must never be clobbered with 0');
  assert.equal(zeroWritesToCh2.length, 0, 'Incoming chapter must never be clobbered with 0 before restore');
  assert.deepEqual(persistedWrites, [
    { chapterId: 'ch-1', offsetPx: 1800 },
    { chapterId: 'ch-1', offsetPx: 1800 },
  ]);

  // 4. Edit mode also blocks scroll writes
  gate.activeChapterId = 'ch-2';
  gate.activeChapterIndex = 1;
  gate.isSwitchingChapter = false;
  gate.hasRestoredCurrentChapter = true;
  gate.isEditing = true;
  onScrollEvent(0, 4000);
  assert.equal(persistedWrites.length, 2, 'Edit mode must block scroll writes');
}

function checkCorruptJsonAndStorageResilience() {
  const storage = createMemoryStorage({
    [readPosStorageKey('ch-corrupt')]: '{not-valid-json',
    [readPosStorageKey('ch-bad-shape')]: JSON.stringify({ offsetPx: '100', ratio: 0.5 }),
    [readPosStorageKey('ch-neg')]: JSON.stringify({
      offsetPx: -10,
      ratio: 0.2,
      maxScroll: 1000,
      updatedAt: 5000,
    }),
  });

  // Corrupt JSON returns null cleanly without throwing and resolves back to Dexie dbOffsetPx
  const corruptMirror = readLocalPositionMirror('ch-corrupt', storage);
  assert.equal(corruptMirror, null, 'Corrupt JSON in localStorage must return null');
  assert.equal(
    resolveTargetScrollOffset({
      dbOffsetPx: 1337,
      dbUpdatedAt: 1000,
      mirror: corruptMirror,
      currentMaxScroll: 4000,
    }),
    1337,
    'Corrupt mirror must fall back cleanly to Dexie dbOffsetPx',
  );

  assert.equal(readLocalPositionMirror('ch-bad-shape', storage), null);
  assert.equal(readLocalPositionMirror('ch-neg', storage), null);

  // Round-trip valid mirror write & read
  writeLocalPositionMirror(
    'ch-valid',
    { offsetPx: 1420.6, ratio: 1.4, maxScroll: 3000, updatedAt: 9999 },
    storage,
  );
  assert.deepEqual(readLocalPositionMirror('ch-valid', storage), {
    offsetPx: 1421,
    ratio: 1,
    maxScroll: 3000,
    updatedAt: 9999,
  });

  // Throwing storage (QuotaExceeded / SecurityError) must never throw
  const throwingStorage = {
    getItem(): string | null {
      throw new Error('SecurityError');
    },
    setItem(): void {
      throw new Error('QuotaExceededError');
    },
  };
  assert.equal(readLocalPositionMirror('ch-any', throwingStorage), null);
  assert.doesNotThrow(() =>
    writeLocalPositionMirror(
      'ch-any',
      { offsetPx: 500, ratio: 0.25, maxScroll: 2000, updatedAt: 1234 },
      throwingStorage,
    ),
  );

  // SSR-safe (no window in Node) must return null / no-op without throwing
  assert.equal(readLocalPositionMirror('ch-ssr'), null);
  assert.doesNotThrow(() =>
    writeLocalPositionMirror('ch-ssr', {
      offsetPx: 500,
      ratio: 0.25,
      maxScroll: 2000,
      updatedAt: 1234,
    }),
  );
}

checkMirrorVsDexieRecency();
checkHeightDriftProjection();
checkBoundsClamping();
checkWriteGateZeroClobberGuard();
checkCorruptJsonAndStorageResilience();
console.log(
  'self-check-reading-position: OK (recency + 15% height-drift projection + clamping + 0-clobber write-gate + corrupt-JSON resilience)',
);
