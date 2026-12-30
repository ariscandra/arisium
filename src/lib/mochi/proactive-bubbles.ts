import { db } from '@/lib/db/dexie';
import { isNotesStudioRoute } from '@/lib/library/route-predicates';
import type {
  MochiAnimState,
  MochiBubbleTriggerId,
} from '@/lib/mochi/events';
import {
  createDefaultMochiState,
  type LibraryItem,
  type MochiState,
  type Note,
  type PinnedSite,
  type Task,
} from '@/lib/types';

export const MOCHI_BUBBLE_LEDGER_KEY = 'arisium:mochi-bubble-ledger';
export const DAILIES_CELEBRATED_DATE_KEY = 'arisium:dailies-celebrated-date';
export const DAILIES_COMPLETE_BUBBLE_TEXT =
  'All dailies cleared for today. Proud of you, nya~';
export const BUBBLE_GLOBAL_COOLDOWN_MS = 5 * 60 * 1000; // 5 minutes
export const BUBBLE_EVENT_COOLDOWN_MS = 90 * 1000; // 90 seconds independent event lane
export const BUBBLE_TASK_COMPLETED_COOLDOWN_MS = 180 * 1000; // 3 minutes
export const BUBBLE_TYPING_GRACE_MS = 4000; // 4 seconds
export const BUBBLE_DEFAULT_DURATION_MS = 9_000; // 9 seconds
export const BUBBLE_MICRO_DURATION_MS = 2_800; // 2.8 seconds (unlogged)
export const BUBBLE_MICRO_COOLDOWN_MS = 30 * 1000; // 30 seconds
export const NOTE_COMPANION_PAUSE_MS = 15_000; // 15 seconds typing pause
export const NOTE_COMPANION_MIN_WORDS = 150;

const TWO_HOURS_MS = 2 * 60 * 60 * 1000;
const THREE_HOURS_MS = 3 * 60 * 60 * 1000;
const FOUR_HOURS_MS = 4 * 60 * 60 * 1000;
const FIVE_HOURS_MS = 5 * 60 * 60 * 1000;
const SIX_HOURS_MS = 6 * 60 * 60 * 1000;
const TWENTY_MINS_MS = 20 * 60 * 1000;
const TWENTY_TWO_MINS_MS = 22 * 60 * 1000;
const SIXTY_MINS_MS = 60 * 60 * 1000;
const NINETY_MINS_MS = 90 * 60 * 1000;
const DAY_MS = 86_400_000;
const ISO_DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

export const MOCHI_MICRO_BUBBLES = {
  pet: 'Purr~ right there, nya~',
  bowl_finish: 'Mrrp~ snack hit the spot.',
  wake: 'Big stretch. Ready when you are.',
} as const;

export type MochiMicroBubbleKind = keyof typeof MOCHI_MICRO_BUBBLES;

export type ProactiveBubbleKicker =
  | 'CALENDAR'
  | 'DAILY GAME'
  | 'DUE SOON'
  | 'READING'
  | 'BOWL'
  | 'MOCHI'
  | 'LIBRARY'
  | 'BOARD'
  | 'NOTE';

export interface ProactiveBubbleAction {
  label: string;
  actionType: 'navigate' | 'open_url' | 'refill_bowl' | 'open_chat';
  href?: string;
  url?: string;
  pinId?: string;
  prompt?: string;
  intent?: 'brainstorm' | 'tidy';
}

export interface ProactiveBubbleCandidate {
  id: string;
  triggerId: MochiBubbleTriggerId;
  kicker: ProactiveBubbleKicker;
  text: string;
  action: ProactiveBubbleAction | null;
  durationMs: number;
  entityKey?: string;
  markWaterToday?: boolean;
}

export interface BubbleTriggerRecord {
  lastShownAt: number;
  lastDismissedAt?: number;
  dateKey?: string;
  countToday?: number;
  sessionShown?: boolean;
  seenKeysToday?: string[];
  lastEntityKey?: string;
  waterDateKey?: string;
}

export interface BubbleLedger {
  lastShownAt: number;
  lastEventShownAt?: number;
  byTrigger: Partial<Record<MochiBubbleTriggerId, BubbleTriggerRecord>>;
}

export interface BubbleSuppressionContext {
  proactiveNudgesEnabled: boolean;
  mochiProactiveBubbles: boolean;
  chatOpen: boolean;
  isTypingElement: boolean;
  lastKeydownAtMs: number;
  hasOpenOverlay: boolean;
  mochiAnim: MochiAnimState;
  isDocumentHidden?: boolean;
  nowMs: number;
  ledger: BubbleLedger;
}

export interface BubbleEvaluationData {
  pins: readonly PinnedSite[];
  tasks: readonly Task[];
  documents: readonly LibraryItem[];
  mochiState: MochiState;
  calendarNeedsReconnect: boolean;
  sessionStartedAtMs: number;
  bowlJustRefilled?: boolean;
  activeRoute?: string;
  activeNote?: Pick<Note, 'id' | 'wordCount' | 'updatedAt' | 'deletedAt'> | null;
  lastKeydownAtMs?: number;
  nowMs: number;
}

export type BubbleEventInput =
  | {
      kind: 'new_chapters';
      documentId: string;
      title: string;
      addedCount: number;
      firstNewChapterIndex: number;
    }
  | {
      kind: 'doc_imported';
      documentId: string;
      title: string;
      isMessyPlaintext?: boolean;
    }
  | {
      kind: 'task_completed';
      taskId: string;
      title: string;
    };

export function isEventBubbleTrigger(triggerId: MochiBubbleTriggerId): boolean {
  return (
    triggerId === 'new_chapters' ||
    triggerId === 'doc_imported' ||
    triggerId === 'task_completed'
  );
}

export function createEmptyBubbleLedger(): BubbleLedger {
  return { lastShownAt: 0, lastEventShownAt: 0, byTrigger: {} };
}

export function formatLocalDateKey(nowMs: number): string {
  const d = new Date(nowMs);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function shouldCelebrateDailiesToday(
  todayIso: string,
  storage?: Pick<Storage, 'getItem' | 'setItem'> | null,
): boolean {
  if (!todayIso) return false;
  const store =
    storage !== undefined
      ? storage
      : typeof window !== 'undefined'
        ? window.localStorage
        : null;
  if (!store) return false;
  try {
    if (store.getItem(DAILIES_CELEBRATED_DATE_KEY) === todayIso) {
      return false;
    }
    store.setItem(DAILIES_CELEBRATED_DATE_KEY, todayIso);
    return true;
  } catch {
    return false;
  }
}

/**
 * Computes exact whole calendar days between two YYYY-MM-DD strings using UTC
 * midnight so daylight-saving transitions never cause off-by-one drift.
 */
export function computeCalendarDayGap(
  earlierDateKey: string,
  laterDateKey: string,
): number | null {
  const earlierMatch = ISO_DATE_RE.exec(earlierDateKey);
  const laterMatch = ISO_DATE_RE.exec(laterDateKey);
  if (!earlierMatch || !laterMatch) return null;

  const earlierUtc = Date.UTC(
    Number(earlierMatch[1]),
    Number(earlierMatch[2]) - 1,
    Number(earlierMatch[3]),
  );
  const laterUtc = Date.UTC(
    Number(laterMatch[1]),
    Number(laterMatch[2]) - 1,
    Number(laterMatch[3]),
  );
  return Math.max(0, Math.round((laterUtc - earlierUtc) / DAY_MS));
}

function parseStoredLedger(raw: string | null): BubbleLedger {
  if (!raw) return createEmptyBubbleLedger();
  try {
    const parsed = JSON.parse(raw) as Partial<BubbleLedger>;
    const lastShownAt =
      typeof parsed.lastShownAt === 'number' && Number.isFinite(parsed.lastShownAt)
        ? parsed.lastShownAt
        : 0;
    const lastEventShownAt =
      typeof parsed.lastEventShownAt === 'number' &&
      Number.isFinite(parsed.lastEventShownAt)
        ? parsed.lastEventShownAt
        : 0;
    const byTrigger: BubbleLedger['byTrigger'] = {};
    if (parsed.byTrigger && typeof parsed.byTrigger === 'object') {
      for (const [k, v] of Object.entries(parsed.byTrigger)) {
        if (!v || typeof v !== 'object') continue;
        const rec = v as Partial<BubbleTriggerRecord>;
        byTrigger[k as MochiBubbleTriggerId] = {
          lastShownAt:
            typeof rec.lastShownAt === 'number' && Number.isFinite(rec.lastShownAt)
              ? rec.lastShownAt
              : 0,
          ...(typeof rec.lastDismissedAt === 'number'
            ? { lastDismissedAt: rec.lastDismissedAt }
            : {}),
          ...(typeof rec.dateKey === 'string' ? { dateKey: rec.dateKey } : {}),
          ...(typeof rec.countToday === 'number'
            ? { countToday: rec.countToday }
            : {}),
          ...(typeof rec.sessionShown === 'boolean'
            ? { sessionShown: rec.sessionShown }
            : {}),
          ...(Array.isArray(rec.seenKeysToday)
            ? {
                seenKeysToday: rec.seenKeysToday
                  .filter((item): item is string => typeof item === 'string')
                  .slice(0, 32),
              }
            : {}),
          ...(typeof rec.lastEntityKey === 'string'
            ? { lastEntityKey: rec.lastEntityKey }
            : {}),
          ...(typeof rec.waterDateKey === 'string'
            ? { waterDateKey: rec.waterDateKey }
            : {}),
        };
      }
    }
    return { lastShownAt, lastEventShownAt, byTrigger };
  } catch {
    return createEmptyBubbleLedger();
  }
}

export function readBubbleLedger(): BubbleLedger {
  if (typeof window === 'undefined') {
    return createEmptyBubbleLedger();
  }

  let localLedger = createEmptyBubbleLedger();
  let sessionLedger = createEmptyBubbleLedger();

  try {
    localLedger = parseStoredLedger(
      window.localStorage.getItem(MOCHI_BUBBLE_LEDGER_KEY),
    );
  } catch {
    // Ignore storage privacy errors
  }

  try {
    sessionLedger = parseStoredLedger(
      window.sessionStorage.getItem(MOCHI_BUBBLE_LEDGER_KEY),
    );
  } catch {
    // Ignore storage privacy errors
  }

  const mergedTriggers: BubbleLedger['byTrigger'] = {};
  const allKeys = new Set<MochiBubbleTriggerId>([
    ...(Object.keys(localLedger.byTrigger) as MochiBubbleTriggerId[]),
    ...(Object.keys(sessionLedger.byTrigger) as MochiBubbleTriggerId[]),
  ]);

  for (const key of allKeys) {
    const loc = localLedger.byTrigger[key];
    const ses = sessionLedger.byTrigger[key];
    const lastShownAt = Math.max(loc?.lastShownAt ?? 0, ses?.lastShownAt ?? 0);
    const lastDismissedAt =
      loc?.lastDismissedAt !== undefined || ses?.lastDismissedAt !== undefined
        ? Math.max(loc?.lastDismissedAt ?? 0, ses?.lastDismissedAt ?? 0)
        : undefined;

    let dateKey = loc?.dateKey;
    let countToday = loc?.countToday ?? 0;
    let seenKeysToday = loc?.seenKeysToday ?? [];
    if (ses?.dateKey) {
      if (!dateKey || ses.dateKey > dateKey) {
        dateKey = ses.dateKey;
        countToday = ses.countToday ?? 0;
        seenKeysToday = ses.seenKeysToday ?? [];
      } else if (ses.dateKey === dateKey) {
        countToday = Math.max(countToday, ses.countToday ?? 0);
        seenKeysToday = Array.from(
          new Set([...seenKeysToday, ...(ses.seenKeysToday ?? [])]),
        ).slice(0, 32);
      }
    }

    const lastEntityKey =
      (ses?.lastShownAt ?? 0) >= (loc?.lastShownAt ?? 0)
        ? (ses?.lastEntityKey ?? loc?.lastEntityKey)
        : (loc?.lastEntityKey ?? ses?.lastEntityKey);
    const waterDateKey =
      loc?.waterDateKey && ses?.waterDateKey
        ? loc.waterDateKey >= ses.waterDateKey
          ? loc.waterDateKey
          : ses.waterDateKey
        : (loc?.waterDateKey ?? ses?.waterDateKey);

    mergedTriggers[key] = {
      lastShownAt,
      ...(lastDismissedAt !== undefined ? { lastDismissedAt } : {}),
      ...(dateKey !== undefined ? { dateKey } : {}),
      ...(countToday > 0 ? { countToday } : {}),
      ...(seenKeysToday.length > 0 ? { seenKeysToday } : {}),
      ...(lastEntityKey !== undefined ? { lastEntityKey } : {}),
      ...(waterDateKey !== undefined ? { waterDateKey } : {}),
      // Session-scoped flags come strictly from sessionStorage so new browser sessions reset cleanly
      sessionShown: Boolean(ses?.sessionShown),
    };
  }

  return {
    lastShownAt: Math.max(localLedger.lastShownAt, sessionLedger.lastShownAt),
    lastEventShownAt: Math.max(
      localLedger.lastEventShownAt ?? 0,
      sessionLedger.lastEventShownAt ?? 0,
    ),
    byTrigger: mergedTriggers,
  };
}

export function writeBubbleLedger(ledger: BubbleLedger): void {
  if (typeof window === 'undefined') return;

  try {
    window.sessionStorage.setItem(
      MOCHI_BUBBLE_LEDGER_KEY,
      JSON.stringify(ledger),
    );
  } catch {
    // Ignore quota or privacy errors
  }

  const persistentByTrigger: BubbleLedger['byTrigger'] = {};
  for (const [k, rec] of Object.entries(ledger.byTrigger)) {
    if (!rec) continue;
    const { sessionShown: _discardSession, ...rest } = rec;
    void _discardSession;
    persistentByTrigger[k as MochiBubbleTriggerId] = rest;
  }

  try {
    window.localStorage.setItem(
      MOCHI_BUBBLE_LEDGER_KEY,
      JSON.stringify({
        lastShownAt: ledger.lastShownAt,
        lastEventShownAt: ledger.lastEventShownAt ?? 0,
        byTrigger: persistentByTrigger,
      }),
    );
  } catch {
    // Ignore quota or privacy errors
  }
}

export function recordBubbleShown(
  ledger: BubbleLedger,
  triggerId: MochiBubbleTriggerId,
  nowMs = Date.now(),
  options?: { entityKey?: string; markWaterToday?: boolean },
): BubbleLedger {
  const dateKey = formatLocalDateKey(nowMs);
  const prev = ledger.byTrigger[triggerId];
  const sameDay = prev?.dateKey === dateKey;
  const prevCount = sameDay ? (prev?.countToday ?? 0) : 0;
  const prevKeys = sameDay ? (prev?.seenKeysToday ?? []) : [];
  const nextKeys =
    options?.entityKey && !prevKeys.includes(options.entityKey)
      ? [...prevKeys, options.entityKey].slice(-32)
      : prevKeys;
  const isEvent = isEventBubbleTrigger(triggerId);

  return {
    lastShownAt: isEvent ? ledger.lastShownAt : nowMs,
    lastEventShownAt: isEvent ? nowMs : (ledger.lastEventShownAt ?? 0),
    byTrigger: {
      ...ledger.byTrigger,
      [triggerId]: {
        ...prev,
        lastShownAt: nowMs,
        dateKey,
        countToday: prevCount + 1,
        sessionShown: true,
        ...(nextKeys.length > 0 ? { seenKeysToday: nextKeys } : {}),
        ...(options?.entityKey ? { lastEntityKey: options.entityKey } : {}),
        ...(options?.markWaterToday ? { waterDateKey: dateKey } : {}),
      },
    },
  };
}

export function recordBubbleDismissed(
  ledger: BubbleLedger,
  triggerId: MochiBubbleTriggerId,
  nowMs = Date.now(),
): BubbleLedger {
  const prev = ledger.byTrigger[triggerId];
  return {
    ...ledger,
    byTrigger: {
      ...ledger.byTrigger,
      [triggerId]: {
        lastShownAt: prev?.lastShownAt ?? nowMs,
        ...prev,
        lastDismissedAt: nowMs,
      },
    },
  };
}

export function isDomTypingActive(): boolean {
  if (typeof document === 'undefined') return false;
  const active = document.activeElement;
  if (!active) return false;

  const tag = active.tagName?.toUpperCase();
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') {
    return true;
  }
  if (active.getAttribute?.('contenteditable') === 'true') {
    return true;
  }
  if (
    typeof HTMLElement !== 'undefined' &&
    active instanceof HTMLElement &&
    active.isContentEditable
  ) {
    return true;
  }
  if (
    typeof active.closest === 'function' &&
    active.closest('[contenteditable="true"], .ProseMirror') !== null
  ) {
    return true;
  }
  return false;
}

export function isDomOverlayOpen(): boolean {
  if (typeof document === 'undefined') return false;
  return (
    document.querySelector('[role="dialog"], [role="menu"], [cmdk-dialog]') !==
    null
  );
}

function getCommonSuppressionReason(ctx: BubbleSuppressionContext): string | null {
  if (!ctx.proactiveNudgesEnabled) return 'quiet_study_mode';
  if (!ctx.mochiProactiveBubbles) return 'bubbles_disabled';
  if (ctx.chatOpen) return 'chat_open';
  if (
    ctx.isTypingElement ||
    (ctx.lastKeydownAtMs > 0 &&
      ctx.nowMs - ctx.lastKeydownAtMs < BUBBLE_TYPING_GRACE_MS)
  ) {
    return 'active_typing';
  }
  if (ctx.hasOpenOverlay) return 'overlay_open';
  if (
    ctx.mochiAnim === 'CURL_SLEEP' ||
    ctx.mochiAnim === 'HELD' ||
    ctx.mochiAnim === 'FALL'
  ) {
    return 'mochi_busy';
  }
  if (ctx.isDocumentHidden) return 'tab_hidden';
  return null;
}

export function getBubbleSuppressionReason(
  ctx: BubbleSuppressionContext,
): string | null {
  if (!ctx.proactiveNudgesEnabled) return 'quiet_study_mode';
  if (!ctx.mochiProactiveBubbles) return 'bubbles_disabled';
  if (ctx.chatOpen) return 'chat_open';
  if (
    ctx.isTypingElement ||
    (ctx.lastKeydownAtMs > 0 &&
      ctx.nowMs - ctx.lastKeydownAtMs < BUBBLE_TYPING_GRACE_MS)
  ) {
    return 'active_typing';
  }
  if (ctx.hasOpenOverlay) return 'overlay_open';
  if (
    ctx.ledger.lastShownAt > 0 &&
    ctx.nowMs - ctx.ledger.lastShownAt < BUBBLE_GLOBAL_COOLDOWN_MS
  ) {
    return 'global_cooldown';
  }
  if (
    ctx.mochiAnim === 'CURL_SLEEP' ||
    ctx.mochiAnim === 'HELD' ||
    ctx.mochiAnim === 'FALL'
  ) {
    return 'mochi_busy';
  }
  if (ctx.isDocumentHidden) return 'tab_hidden';
  return null;
}

export function getEventBubbleSuppressionReason(
  ctx: BubbleSuppressionContext,
): string | null {
  const common = getCommonSuppressionReason(ctx);
  if (common !== null) return common;

  const lastEventAt = ctx.ledger.lastEventShownAt ?? 0;
  if (lastEventAt > 0 && ctx.nowMs - lastEventAt < BUBBLE_EVENT_COOLDOWN_MS) {
    return 'event_cooldown';
  }
  return null;
}

function truncateTitle(title: string, maxChars = 32): string {
  const clean = title.trim();
  if (clean.length <= maxChars) return clean;
  return `${clean.slice(0, maxChars - 1).trimEnd()}…`;
}

function getEndOfLocalDayMs(nowMs: number): number {
  const d = new Date(nowMs);
  return new Date(
    d.getFullYear(),
    d.getMonth(),
    d.getDate(),
    23,
    59,
    59,
    999,
  ).getTime();
}

/**
 * Evaluates an immediate event-lane reaction bubble (`new_chapters`,
 * `doc_imported`, `task_completed`). Runs on an independent 90s event lane
 * so an earlier scheduled or ambient bubble never silences real actions.
 */
export function evaluateEventBubble(
  event: BubbleEventInput,
  suppression: BubbleSuppressionContext,
): ProactiveBubbleCandidate | null {
  if (getEventBubbleSuppressionReason(suppression) !== null) {
    return null;
  }

  const nowMs = suppression.nowMs;
  const today = formatLocalDateKey(nowMs);
  const byTrigger = suppression.ledger.byTrigger;

  if (event.kind === 'new_chapters') {
    if (event.addedCount <= 0) return null;
    const rec = byTrigger.new_chapters;
    if (
      rec?.lastEntityKey === event.documentId &&
      nowMs - rec.lastShownAt < BUBBLE_EVENT_COOLDOWN_MS
    ) {
      return null;
    }
    const shortTitle = truncateTitle(event.title, 32);
    const firstNew = Math.max(1, event.firstNewChapterIndex + 1);
    const noun = event.addedCount === 1 ? 'chapter' : 'chapters';
    return {
      id: `new_chapters:${event.documentId}:${nowMs}`,
      triggerId: 'new_chapters',
      kicker: 'LIBRARY',
      text: `New ${noun} dropped for ${shortTitle}. (+${event.addedCount}, nya~)`,
      action: {
        label: `Read ch. ${firstNew}`,
        actionType: 'navigate',
        href: `/library/${event.documentId}/read?chapter=${firstNew}`,
      },
      durationMs: BUBBLE_DEFAULT_DURATION_MS,
      entityKey: event.documentId,
    };
  }

  if (event.kind === 'doc_imported') {
    const shortTitle = truncateTitle(event.title, 32);
    return {
      id: `doc_imported:${event.documentId}:${nowMs}`,
      triggerId: 'doc_imported',
      kicker: 'LIBRARY',
      text: `Fresh read on the shelf: ${shortTitle}. Saved nice and tidy.`,
      action: event.isMessyPlaintext
        ? {
            label: 'Tidy',
            actionType: 'navigate',
            href: `/library/${event.documentId}/read?tidy=1`,
          }
        : {
            label: 'View index',
            actionType: 'navigate',
            href: `/library/${event.documentId}`,
          },
      durationMs: BUBBLE_DEFAULT_DURATION_MS,
      entityKey: event.documentId,
    };
  }

  if (event.kind === 'task_completed') {
    const rec = byTrigger.task_completed;
    const countToday = rec?.dateKey === today ? (rec.countToday ?? 0) : 0;
    const cooledDown =
      !rec?.lastShownAt ||
      nowMs - rec.lastShownAt >= BUBBLE_TASK_COMPLETED_COOLDOWN_MS;
    if (countToday >= 8 || !cooledDown) {
      return null;
    }
    return {
      id: `task_completed:${event.taskId}:${nowMs}`,
      triggerId: 'task_completed',
      kicker: 'BOARD',
      text: 'Nice work checking that off. Happy little hop!',
      action: null,
      durationMs: BUBBLE_DEFAULT_DURATION_MS,
      entityKey: event.taskId,
    };
  }

  return null;
}

export function evaluateProactiveBubble(
  data: BubbleEvaluationData,
  suppression: BubbleSuppressionContext,
): ProactiveBubbleCandidate | null {
  if (getBubbleSuppressionReason(suppression) !== null) {
    return null;
  }

  const nowMs = data.nowMs;
  const today = formatLocalDateKey(nowMs);
  const byTrigger = suppression.ledger.byTrigger;

  // Priority 1: Calendar reconnect_needed (1x per session)
  {
    const rec = byTrigger.calendar_reconnect;
    const hasReconnectTask = data.tasks.some(
      (t) => t.deletedAt === null && t.gcalSyncStatus === 'reconnect_needed',
    );
    if (!rec?.sessionShown && (data.calendarNeedsReconnect || hasReconnectTask)) {
      return {
        id: `calendar_reconnect:${nowMs}`,
        triggerId: 'calendar_reconnect',
        kicker: 'CALENDAR',
        text: 'Google Calendar needs a quick reconnect so your tasks stay synced.',
        action: {
          label: 'Open settings',
          actionType: 'navigate',
          href: '/settings#calendar',
        },
        durationMs: BUBBLE_DEFAULT_DURATION_MS,
      };
    }
  }

  // Priority 5 (scheduled #2): Kanban tasks due today / overdue (4h cooldown, max 2x/day)
  {
    const rec = byTrigger.tasks_due;
    const countToday = rec?.dateKey === today ? (rec.countToday ?? 0) : 0;
    const cooledDown =
      !rec?.lastShownAt || nowMs - rec.lastShownAt >= FOUR_HOURS_MS;

    if (countToday < 2 && cooledDown) {
      const endOfTodayMs = getEndOfLocalDayMs(nowMs);
      const dueTasks = data.tasks.filter(
        (t) =>
          t.deletedAt === null &&
          t.columnId !== 'done' &&
          t.dueAt !== null &&
          t.dueAt <= endOfTodayMs,
      );

      if (dueTasks.length > 0) {
        const overdueCount = dueTasks.filter(
          (t) => (t.dueAt as number) < nowMs,
        ).length;
        const dueTodayCount = dueTasks.length - overdueCount;
        const text =
          overdueCount > 0
            ? `${overdueCount} overdue ${overdueCount === 1 ? 'task' : 'tasks'} sitting on the board. Want to peek together?`
            : `${dueTodayCount} ${dueTodayCount === 1 ? 'task' : 'tasks'} due today, meow. We can knock one out whenever you are ready.`;

        return {
          id: `tasks_due:${nowMs}`,
          triggerId: 'tasks_due',
          kicker: 'DUE SOON',
          text,
          action: {
            label: 'Open board',
            actionType: 'navigate',
            href: '/board',
          },
          durationMs: BUBBLE_DEFAULT_DURATION_MS,
        };
      }
    }
  }

  // Priority 6 (scheduled #3): Daily "dles" reminder (5h cooldown, up to 2x/day)
  {
    const rec = byTrigger.daily_dles;
    const countToday = rec?.dateKey === today ? (rec.countToday ?? 0) : 0;
    const cooledDown =
      !rec?.lastShownAt || nowMs - rec.lastShownAt >= FIVE_HOURS_MS;

    if (countToday < 2 && cooledDown) {
      const dlePins = data.pins
        .filter((p) => p.deletedAt === null && p.category === 'dle')
        .sort((a, b) => a.sortOrder - b.sortOrder);
      const unplayed = dlePins.filter((p) => p.playedDate !== today);

      if (unplayed.length > 0) {
        let maxPlayedDate: string | null = null;
        for (const pin of dlePins) {
          if (pin.playedDate && ISO_DATE_RE.test(pin.playedDate)) {
            if (!maxPlayedDate || pin.playedDate > maxPlayedDate) {
              maxPlayedDate = pin.playedDate;
            }
          }
        }

        const daysSinceLastPlayed = maxPlayedDate
          ? computeCalendarDayGap(maxPlayedDate, today)
          : null;
        const nextPin = unplayed[0];
        const topNames = unplayed
          .slice(0, 2)
          .map((p) => p.title)
          .join(' and ');

        let text: string;
        if (daysSinceLastPlayed !== null && daysSinceLastPlayed >= 2) {
          text = `It has been ${daysSinceLastPlayed} days since ${topNames}. Ready for a warm-up run?`;
        } else if (unplayed.length >= 2) {
          text = `${unplayed.length} daily games waiting for you, nya~ Start with ${nextPin.title}?`;
        } else {
          text = `Just ${nextPin.title} left to wrap up today's dailies.`;
        }

        return {
          id: `daily_dles:${today}:${countToday + 1}`,
          triggerId: 'daily_dles',
          kicker: 'DAILY GAME',
          text,
          action: {
            label: `Play ${nextPin.title}`,
            actionType: 'open_url',
            url: nextPin.url,
            pinId: nextPin.id,
          },
          durationMs: BUBBLE_DEFAULT_DURATION_MS,
        };
      }
    }
  }

  // Priority 7 (scheduled #4): Unfinished Library book (idle >= 3h, 6h cooldown, max 2x/day)
  {
    const rec = byTrigger.unfinished_reading;
    const countToday = rec?.dateKey === today ? (rec.countToday ?? 0) : 0;
    const cooledDown =
      !rec?.lastShownAt || nowMs - rec.lastShownAt >= SIX_HOURS_MS;

    if (countToday < 2 && cooledDown) {
      const unfinished = data.documents
        .filter(
          (doc) =>
            doc.deletedAt === null &&
            doc.scrollProgress > 0 &&
            doc.scrollProgress < 0.95 &&
            doc.lastReadAt !== null &&
            nowMs - doc.lastReadAt >= THREE_HOURS_MS,
        )
        .sort((a, b) => (b.lastReadAt ?? 0) - (a.lastReadAt ?? 0));

      const doc = unfinished[0];
      if (doc) {
        const shortTitle = truncateTitle(doc.title, 32);
        return {
          id: `unfinished_reading:${doc.id}:${today}:${countToday + 1}`,
          triggerId: 'unfinished_reading',
          kicker: 'READING',
          text: `Chapter ${doc.currentChapterIndex + 1} of ${shortTitle} is still bookmarked for you. Curl up and read a bit?`,
          action: {
            label: 'Continue reading',
            actionType: 'navigate',
            href: `/library/${doc.id}/read`,
          },
          durationMs: BUBBLE_DEFAULT_DURATION_MS,
        };
      }
    }
  }

  // Priority 8 (scheduled #5): Bowl care (2h cooldown, max 4x/day)
  {
    const rec = byTrigger.bowl_care;
    const countToday = rec?.dateKey === today ? (rec.countToday ?? 0) : 0;
    const cooledDown =
      !rec?.lastShownAt || nowMs - rec.lastShownAt >= TWO_HOURS_MS;

    if (countToday < 4 && cooledDown) {
      if (data.bowlJustRefilled) {
        return {
          id: `bowl_care:refill:${nowMs}`,
          triggerId: 'bowl_care',
          kicker: 'BOWL',
          text: 'Ooh, fresh snacks in the bowl, nya~',
          action: null,
          durationMs: BUBBLE_DEFAULT_DURATION_MS,
        };
      }
      if (
        data.mochiState.bowlFoodLevel <= 0 &&
        data.mochiState.energy <= 45
      ) {
        return {
          id: `bowl_care:empty:${nowMs}`,
          triggerId: 'bowl_care',
          kicker: 'BOWL',
          text: 'Meow. The snack bowl is looking a little empty down here.',
          action: {
            label: 'Feed Mochi',
            actionType: 'refill_bowl',
          },
          durationMs: BUBBLE_DEFAULT_DURATION_MS,
        };
      }
    }
  }

  // Priority 9 (scheduled #6): Note companion (/notes/[id], >=150 words, >=15s pause, 20m, 1x/note/day, 3/day)
  {
    const cleanRoute = (data.activeRoute ?? '').split('?')[0];
    const activeNote = data.activeNote;
    if (
      cleanRoute &&
      isNotesStudioRoute(cleanRoute) &&
      activeNote &&
      activeNote.deletedAt === null &&
      activeNote.wordCount >= NOTE_COMPANION_MIN_WORDS
    ) {
      const rec = byTrigger.note_companion;
      const sameDay = rec?.dateKey === today;
      const countToday = sameDay ? (rec?.countToday ?? 0) : 0;
      const seenToday = sameDay ? (rec?.seenKeysToday ?? []) : [];
      const cooledDown =
        !rec?.lastShownAt || nowMs - rec.lastShownAt >= TWENTY_MINS_MS;
      const lastKeydown = data.lastKeydownAtMs ?? suppression.lastKeydownAtMs;
      const typingPausedLongEnough =
        lastKeydown === 0 || nowMs - lastKeydown >= NOTE_COMPANION_PAUSE_MS;

      if (
        countToday < 3 &&
        cooledDown &&
        typingPausedLongEnough &&
        !seenToday.includes(activeNote.id)
      ) {
        return {
          id: `note_companion:${activeNote.id}:${nowMs}`,
          triggerId: 'note_companion',
          kicker: 'NOTE',
          text: 'Want a brainstorm prompt for this note, or a quick tidy pass?',
          action: {
            label: 'Brainstorm',
            actionType: 'open_chat',
            intent: 'brainstorm',
          },
          durationMs: BUBBLE_DEFAULT_DURATION_MS,
          entityKey: activeNote.id,
        };
      }
    }
  }

  // Priority 10 (scheduled #7): Continuous focus (>= 60m) or late-night (01:00-04:30) check-in (max 4/day)
  {
    const rec = byTrigger.focus_late_night;
    const countToday = rec?.dateKey === today ? (rec.countToday ?? 0) : 0;
    const sessionElapsedMs = Math.max(0, nowMs - data.sessionStartedAtMs);
    const localDate = new Date(nowMs);
    const minutesOfDay = localDate.getHours() * 60 + localDate.getMinutes();
    const isLateNightWindow = minutesOfDay >= 60 && minutesOfDay <= 270;

    if (countToday < 4) {
      if (
        sessionElapsedMs >= SIXTY_MINS_MS &&
        (!rec?.lastShownAt || nowMs - rec.lastShownAt >= NINETY_MINS_MS)
      ) {
        return {
          id: `focus_late_night:stretch:${nowMs}`,
          triggerId: 'focus_late_night',
          kicker: 'MOCHI',
          text: 'An hour at the desk already. Stretch your paws with me for a minute.',
          action: {
            label: 'Ask Mochi',
            actionType: 'open_chat',
            prompt:
              'I have been studying for an hour. Give me a quick 2-minute stretch break suggestion.',
          },
          durationMs: BUBBLE_DEFAULT_DURATION_MS,
        };
      }

      if (isLateNightWindow && rec?.waterDateKey !== today) {
        return {
          id: `focus_late_night:water:${today}`,
          triggerId: 'focus_late_night',
          kicker: 'MOCHI',
          text: 'Quiet late session. Grab a sip of water when you pause, meow.',
          action: null,
          durationMs: BUBBLE_DEFAULT_DURATION_MS,
          markWaterToday: true,
        };
      }
    }
  }

  // Priority 11 (scheduled #8): Time-of-day ambient chatter fallback on /, /library, /board (22m, max 6/day)
  {
    const cleanRoute = (data.activeRoute ?? '').split('?')[0];
    const isAmbientRoute =
      cleanRoute === '/' || cleanRoute === '/library' || cleanRoute === '/board';
    if (isAmbientRoute) {
      const rec = byTrigger.ambient_chatter;
      const countToday = rec?.dateKey === today ? (rec.countToday ?? 0) : 0;
      const cooledDown =
        !rec?.lastShownAt || nowMs - rec.lastShownAt >= TWENTY_TWO_MINS_MS;

      if (countToday < 6 && cooledDown) {
        const hour = new Date(nowMs).getHours();
        if (hour >= 5 && hour < 12) {
          return {
            id: `ambient_chatter:morning:${nowMs}`,
            triggerId: 'ambient_chatter',
            kicker: 'MOCHI',
            text: 'Morning, Aris. Ready to ease into the desk?',
            action: {
              label: 'Chat with Mochi',
              actionType: 'open_chat',
            },
            durationMs: BUBBLE_DEFAULT_DURATION_MS,
          };
        }
        if (hour >= 12 && hour < 18) {
          return {
            id: `ambient_chatter:afternoon:${nowMs}`,
            triggerId: 'ambient_chatter',
            kicker: 'MOCHI',
            text: 'Just loafing on the ledge while you work, purr~',
            action: null,
            durationMs: BUBBLE_DEFAULT_DURATION_MS,
          };
        }
        if (hour >= 18 && hour < 23) {
          return {
            id: `ambient_chatter:evening:${nowMs}`,
            triggerId: 'ambient_chatter',
            kicker: 'MOCHI',
            text: 'Warm lamp, quiet desk. Good time for a chapter or a note.',
            action: null,
            durationMs: BUBBLE_DEFAULT_DURATION_MS,
          };
        }
        return {
          id: `ambient_chatter:night:${nowMs}`,
          triggerId: 'ambient_chatter',
          kicker: 'MOCHI',
          text: 'Night owl hours, nya~ I will keep watch on the ledge.',
          action: null,
          durationMs: BUBBLE_DEFAULT_DURATION_MS,
        };
      }
    }
  }

  return null;
}

/**
 * Queries Dexie locally (zero LLM calls) and evaluates the highest-priority
 * proactive bubble without mutating the ledger.
 */
export async function collectAndEvaluateProactiveBubble(params: {
  sessionStartedAtMs: number;
  chatOpen: boolean;
  mochiAnim: MochiAnimState;
  lastKeydownAtMs: number;
  activeRoute?: string;
  bowlJustRefilled?: boolean;
  calendarNeedsReconnect?: boolean;
  nowMs?: number;
}): Promise<ProactiveBubbleCandidate | null> {
  const nowMs = params.nowMs ?? Date.now();
  const cleanRoute = (params.activeRoute ?? '').split('?')[0];
  let activeNoteId: string | null = null;
  if (cleanRoute && isNotesStudioRoute(cleanRoute)) {
    const raw = cleanRoute.slice('/notes/'.length).split('/')[0]?.trim() ?? '';
    if (raw) {
      try {
        activeNoteId = decodeURIComponent(raw);
      } catch {
        activeNoteId = raw;
      }
    }
  }

  const [pins, tasks, documents, mochiStateRow, calendarStatus, activeNote] =
    await Promise.all([
      db.pins.toArray(),
      db.tasks.toArray(),
      db.documents.toArray(),
      db.mochiState.get('singleton'),
      db._syncMeta.get('calendarStatus'),
      activeNoteId ? db.notes.get(activeNoteId) : Promise.resolve(undefined),
    ]);

  const mochiState = mochiStateRow ?? createDefaultMochiState(nowMs);
  const ledger = readBubbleLedger();
  const calendarNeedsReconnect =
    Boolean(params.calendarNeedsReconnect) ||
    calendarStatus?.value === 'reconnect_needed';

  const suppression: BubbleSuppressionContext = {
    proactiveNudgesEnabled: mochiState.proactiveNudgesEnabled,
    mochiProactiveBubbles: mochiState.mochiProactiveBubbles,
    chatOpen: params.chatOpen,
    isTypingElement: isDomTypingActive(),
    lastKeydownAtMs: params.lastKeydownAtMs,
    hasOpenOverlay: isDomOverlayOpen(),
    mochiAnim: params.mochiAnim,
    isDocumentHidden: typeof document !== 'undefined' && document.hidden,
    nowMs,
    ledger,
  };

  return evaluateProactiveBubble(
    {
      pins,
      tasks,
      documents,
      mochiState,
      calendarNeedsReconnect,
      sessionStartedAtMs: params.sessionStartedAtMs,
      bowlJustRefilled: params.bowlJustRefilled,
      activeRoute: params.activeRoute,
      activeNote: activeNote ?? null,
      lastKeydownAtMs: params.lastKeydownAtMs,
      nowMs,
    },
    suppression,
  );
}

/**
 * Evaluates an immediate event-lane bubble using live Dexie Mochi prefs & DOM suppression checks.
 */
export async function collectAndEvaluateEventBubble(params: {
  event: BubbleEventInput;
  chatOpen: boolean;
  mochiAnim: MochiAnimState;
  lastKeydownAtMs: number;
  nowMs?: number;
}): Promise<ProactiveBubbleCandidate | null> {
  const nowMs = params.nowMs ?? Date.now();
  const mochiStateRow = await db.mochiState.get('singleton');
  const mochiState = mochiStateRow ?? createDefaultMochiState(nowMs);
  const ledger = readBubbleLedger();

  const suppression: BubbleSuppressionContext = {
    proactiveNudgesEnabled: mochiState.proactiveNudgesEnabled,
    mochiProactiveBubbles: mochiState.mochiProactiveBubbles,
    chatOpen: params.chatOpen,
    isTypingElement: isDomTypingActive(),
    lastKeydownAtMs: params.lastKeydownAtMs,
    hasOpenOverlay: isDomOverlayOpen(),
    mochiAnim: params.mochiAnim,
    isDocumentHidden: typeof document !== 'undefined' && document.hidden,
    nowMs,
    ledger,
  };

  return evaluateEventBubble(params.event, suppression);
}
