export interface ReadPosMirror {
  offsetPx: number;
  ratio: number;
  maxScroll: number;
  updatedAt: number;
}

export interface ReaderScrollSnapshot {
  chapterId: string;
  chapterIndex: number;
  offsetPx: number;
  maxScroll: number;
}

export interface ReaderWriteGateState {
  hasRestoredCurrentChapter: boolean;
  isSwitchingChapter: boolean;
  isEditing: boolean;
  activeChapterId: string | null;
  activeChapterIndex: number;
}

export const READ_POS_STORAGE_PREFIX = 'arisium:read-pos:';
export const HEIGHT_DRIFT_RATIO_THRESHOLD = 0.15;

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.max(min, Math.min(max, value));
}

function getBrowserLocalStorage(): Storage | null {
  if (typeof window === 'undefined') return null;
  try {
    return window.localStorage ?? null;
  } catch {
    return null;
  }
}

export function readPosStorageKey(chapterId: string): string {
  return `${READ_POS_STORAGE_PREFIX}${chapterId}`;
}

export function readLocalPositionMirror(
  chapterId: string,
  storage?: Pick<Storage, 'getItem'> | null,
): ReadPosMirror | null {
  const target = storage === undefined ? getBrowserLocalStorage() : storage;
  if (!target) return null;

  try {
    const raw = target.getItem(readPosStorageKey(chapterId));
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return null;
    }

    const record = parsed as Record<string, unknown>;
    const offsetPx = record.offsetPx;
    const ratio = record.ratio;
    const maxScroll = record.maxScroll;
    const updatedAt = record.updatedAt;

    if (
      typeof offsetPx !== 'number' ||
      !Number.isFinite(offsetPx) ||
      offsetPx < 0 ||
      typeof ratio !== 'number' ||
      !Number.isFinite(ratio) ||
      typeof maxScroll !== 'number' ||
      !Number.isFinite(maxScroll) ||
      maxScroll < 0 ||
      typeof updatedAt !== 'number' ||
      !Number.isFinite(updatedAt) ||
      updatedAt < 0
    ) {
      return null;
    }

    return {
      offsetPx: Math.max(0, Math.round(offsetPx)),
      ratio: clamp(ratio, 0, 1),
      maxScroll: Math.max(0, Math.round(maxScroll)),
      updatedAt,
    };
  } catch {
    return null;
  }
}

export function writeLocalPositionMirror(
  chapterId: string,
  payload: ReadPosMirror,
  storage?: Pick<Storage, 'setItem'> | null,
): void {
  const target = storage === undefined ? getBrowserLocalStorage() : storage;
  if (!target) return;

  const normalized: ReadPosMirror = {
    offsetPx: Math.max(0, Math.round(Number.isFinite(payload.offsetPx) ? payload.offsetPx : 0)),
    ratio: clamp(payload.ratio, 0, 1),
    maxScroll: Math.max(0, Math.round(Number.isFinite(payload.maxScroll) ? payload.maxScroll : 0)),
    updatedAt: Number.isFinite(payload.updatedAt) ? Math.max(0, payload.updatedAt) : Date.now(),
  };

  try {
    target.setItem(readPosStorageKey(chapterId), JSON.stringify(normalized));
  } catch {
    // Ignore storage quota or private-mode security errors
  }
}

/**
 * Reconciles Dexie `DocumentChapter.scrollOffsetPx` + `updatedAt` with the synchronous
 * `localStorage` mirror and computes the exact target `scrollY` for `currentMaxScroll`.
 */
export function resolveTargetScrollOffset(params: {
  dbOffsetPx: number;
  dbUpdatedAt: number;
  mirror: ReadPosMirror | null;
  currentMaxScroll: number;
}): number {
  const safeMaxScroll = Number.isFinite(params.currentMaxScroll)
    ? Math.max(0, Math.round(params.currentMaxScroll))
    : 0;
  if (safeMaxScroll === 0) return 0;

  const safeDbOffset = Number.isFinite(params.dbOffsetPx)
    ? Math.max(0, params.dbOffsetPx)
    : 0;
  const safeDbUpdatedAt = Number.isFinite(params.dbUpdatedAt)
    ? params.dbUpdatedAt
    : 0;

  const { mirror } = params;
  const mirrorIsNewer =
    mirror !== null &&
    Number.isFinite(mirror.updatedAt) &&
    mirror.updatedAt > safeDbUpdatedAt;

  // Reuse mirror layout metadata when Dexie committed the same offset right after the sync mirror write.
  const mirrorMatchesDbOffset =
    mirror !== null &&
    !mirrorIsNewer &&
    Number.isFinite(mirror.offsetPx) &&
    Math.round(Math.max(0, mirror.offsetPx)) === Math.round(safeDbOffset);

  const rawOffset = mirrorIsNewer
    ? Math.max(0, Number.isFinite(mirror.offsetPx) ? mirror.offsetPx : 0)
    : safeDbOffset;

  const storedMaxScroll =
    mirror && (mirrorIsNewer || mirrorMatchesDbOffset) && Number.isFinite(mirror.maxScroll)
      ? Math.max(0, mirror.maxScroll)
      : 0;

  if (storedMaxScroll > 0) {
    const heightDriftRatio =
      Math.abs(safeMaxScroll - storedMaxScroll) / storedMaxScroll;
    // Guard against stale/poisoned mirrors saved on a transiently tiny viewport/route height
    // (e.g. ratio ~1 at 400px before returning to a 6000px chapter — never a real font-size resize).
    const looksLikeShrunkRoutePoison =
      storedMaxScroll < safeMaxScroll * 0.4 &&
      mirror !== null &&
      Number.isFinite(mirror.ratio) &&
      mirror.ratio >= 0.98;
    if (heightDriftRatio > HEIGHT_DRIFT_RATIO_THRESHOLD && !looksLikeShrunkRoutePoison) {
      const effectiveRatio = clamp(
        mirror && Number.isFinite(mirror.ratio)
          ? mirror.ratio
          : rawOffset / storedMaxScroll,
        0,
        1,
      );
      return clamp(Math.round(effectiveRatio * safeMaxScroll), 0, safeMaxScroll);
    }
  }

  return clamp(Math.round(rawOffset), 0, safeMaxScroll);
}

/**
 * Pure write-gate guard for scroll events: prevents pre-restore, chapter-switch,
 * or edit-mode scroll events from clobbering saved chapter offsets with 0.
 */
export function canAcceptScrollWrite(
  gate: ReaderWriteGateState,
  expectedChapterId?: string | null,
): boolean {
  if (
    !gate.hasRestoredCurrentChapter ||
    gate.isSwitchingChapter ||
    gate.isEditing ||
    !gate.activeChapterId
  ) {
    return false;
  }
  if (
    expectedChapterId !== undefined &&
    expectedChapterId !== gate.activeChapterId
  ) {
    return false;
  }
  return true;
}

/**
 * Pure guard for visibilitychange / pagehide / unmount / chapter-switch flushes:
 * guarantees only a verified, post-restore snapshot is ever persisted.
 */
export function canFlushScrollSnapshot(
  snapshot: ReaderScrollSnapshot | null,
  gate: Pick<ReaderWriteGateState, 'hasRestoredCurrentChapter' | 'isSwitchingChapter'>,
  expectedChapterId?: string | null,
): snapshot is ReaderScrollSnapshot {
  if (!snapshot) return false;
  if (!gate.hasRestoredCurrentChapter || gate.isSwitchingChapter) {
    return false;
  }
  if (
    expectedChapterId !== undefined &&
    expectedChapterId !== null &&
    snapshot.chapterId !== expectedChapterId
  ) {
    return false;
  }
  return true;
}
