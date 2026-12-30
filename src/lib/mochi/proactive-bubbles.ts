import { db } from '@/lib/db/dexie';
import type {
  MochiAnimState,
  MochiBubbleTriggerId,
} from '@/lib/mochi/events';
import {
  createDefaultMochiState,
  type LibraryItem,
  type MochiState,
  type PinnedSite,
  type Task,
} from '@/lib/types';

export const MOCHI_BUBBLE_LEDGER_KEY = 'arisium:mochi-bubble-ledger';
export const BUBBLE_GLOBAL_COOLDOWN_MS = 15 * 60 * 1000; // 15 minutes
export const BUBBLE_TYPING_GRACE_MS = 4000; // 4 seconds
export const BUBBLE_DEFAULT_DURATION_MS = 10_000; // 10 seconds

const FOUR_HOURS_MS = 4 * 60 * 60 * 1000;
const TWO_HOURS_MS = 2 * 60 * 60 * 1000;
const TWELVE_HOURS_MS = 12 * 60 * 60 * 1000;
const SIXTY_MINS_MS = 60 * 60 * 1000;
const NINETY_MINS_MS = 90 * 60 * 1000;
const DAY_MS = 86_400_000;
const ISO_DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

export type ProactiveBubbleKicker =
  | 'CALENDAR'
  | 'DAILY GAME'
  | 'DUE SOON'
  | 'READING'
  | 'BOWL'
  | 'MOCHI';

export interface ProactiveBubbleAction {
  label: string;
  actionType: 'navigate' | 'open_url' | 'refill_bowl' | 'open_chat';
  href?: string;
  url?: string;
  pinId?: string;
  prompt?: string;
}

export interface ProactiveBubbleCandidate {
  id: string;
  triggerId: MochiBubbleTriggerId;
  kicker: ProactiveBubbleKicker;
  text: string;
  action: ProactiveBubbleAction | null;
  durationMs: number;
}

export interface BubbleTriggerRecord {
  lastShownAt: number;
  lastDismissedAt?: number;
  dateKey?: string;
  countToday?: number;
  sessionShown?: boolean;
}

export interface BubbleLedger {
  lastShownAt: number;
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
  nowMs: number;
}

export function createEmptyBubbleLedger(): BubbleLedger {
  return { lastShownAt: 0, byTrigger: {} };
}

export function formatLocalDateKey(nowMs: number): string {
  const d = new Date(nowMs);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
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
        };
      }
    }
    return { lastShownAt, byTrigger };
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
    if (ses?.dateKey) {
      if (!dateKey || ses.dateKey > dateKey) {
        dateKey = ses.dateKey;
        countToday = ses.countToday ?? 0;
      } else if (ses.dateKey === dateKey) {
        countToday = Math.max(countToday, ses.countToday ?? 0);
      }
    }

    mergedTriggers[key] = {
      lastShownAt,
      ...(lastDismissedAt !== undefined ? { lastDismissedAt } : {}),
      ...(dateKey !== undefined ? { dateKey } : {}),
      ...(countToday > 0 ? { countToday } : {}),
      // Session-scoped flags come strictly from sessionStorage so new browser sessions reset cleanly
      sessionShown: Boolean(ses?.sessionShown),
    };
  }

  return {
    lastShownAt: Math.max(localLedger.lastShownAt, sessionLedger.lastShownAt),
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
): BubbleLedger {
  const dateKey = formatLocalDateKey(nowMs);
  const prev = ledger.byTrigger[triggerId];
  const prevCount = prev?.dateKey === dateKey ? (prev.countToday ?? 0) : 0;
  return {
    lastShownAt: nowMs,
    byTrigger: {
      ...ledger.byTrigger,
      [triggerId]: {
        ...prev,
        lastShownAt: nowMs,
        dateKey,
        countToday: prevCount + 1,
        sessionShown: true,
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
        text: 'Google Calendar needs a quick reconnect to keep tasks synced.',
        action: {
          label: 'Open settings',
          actionType: 'navigate',
          href: '/settings#calendar',
        },
        durationMs: BUBBLE_DEFAULT_DURATION_MS,
      };
    }
  }

  // Priority 2: Daily "dles" reminder (1x per calendar day)
  {
    const rec = byTrigger.daily_dles;
    if (rec?.dateKey !== today) {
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
          text = `Haven't played ${topNames} in ${daysSinceLastPlayed} days. Ready for today's run?`;
        } else if (unplayed.length >= 2) {
          text = `${unplayed.length} daily games left for today. Want to start with ${nextPin.title}?`;
        } else {
          text = `Only ${nextPin.title} left for today's dailies.`;
        }

        return {
          id: `daily_dles:${today}`,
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

  // Priority 3: Kanban tasks due today / overdue (1x per 4 hours, max 2x/day)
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
            ? `You have ${overdueCount} overdue ${overdueCount === 1 ? 'task' : 'tasks'} waiting on the board.`
            : `You have ${dueTodayCount} ${dueTodayCount === 1 ? 'task' : 'tasks'} due today on the board.`;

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

  // Priority 4: Unfinished Library book (1x per calendar day)
  {
    const rec = byTrigger.unfinished_reading;
    if (rec?.dateKey !== today) {
      const unfinished = data.documents
        .filter(
          (doc) =>
            doc.deletedAt === null &&
            doc.scrollProgress > 0 &&
            doc.scrollProgress < 0.95 &&
            doc.lastReadAt !== null &&
            nowMs - doc.lastReadAt >= TWELVE_HOURS_MS,
        )
        .sort((a, b) => (b.lastReadAt ?? 0) - (a.lastReadAt ?? 0));

      const doc = unfinished[0];
      if (doc) {
        const shortTitle = truncateTitle(doc.title, 32);
        return {
          id: `unfinished_reading:${doc.id}:${today}`,
          triggerId: 'unfinished_reading',
          kicker: 'READING',
          text: `Left off at Chapter ${doc.currentChapterIndex + 1} of ${shortTitle}. Pick back up?`,
          action: {
            label: 'Continue reading',
            actionType: 'navigate',
            href: `/library/${doc.id}`,
          },
          durationMs: BUBBLE_DEFAULT_DURATION_MS,
        };
      }
    }
  }

  // Priority 5: Bowl auto-refill notice or empty+hungry gentle care cue (1x per 2 hours)
  {
    const rec = byTrigger.bowl_care;
    const cooledDown =
      !rec?.lastShownAt || nowMs - rec.lastShownAt >= TWO_HOURS_MS;

    if (cooledDown) {
      if (data.bowlJustRefilled) {
        return {
          id: `bowl_care:refill:${nowMs}`,
          triggerId: 'bowl_care',
          kicker: 'BOWL',
          text: 'Fresh snacks in the bowl.',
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
          text: 'Bowl is empty. Tap it if you want to drop a snack.',
          action: {
            label: 'Feed Mochi',
            actionType: 'refill_bowl',
          },
          durationMs: BUBBLE_DEFAULT_DURATION_MS,
        };
      }
    }
  }

  // Priority 6: Continuous focus (>= 60m) or late-night (01:00-04:30) check-in
  {
    const rec = byTrigger.focus_late_night;
    const sessionElapsedMs = Math.max(0, nowMs - data.sessionStartedAtMs);
    const localDate = new Date(nowMs);
    const minutesOfDay = localDate.getHours() * 60 + localDate.getMinutes();
    const isLateNightWindow = minutesOfDay >= 60 && minutesOfDay <= 270;

    if (
      sessionElapsedMs >= SIXTY_MINS_MS &&
      (!rec?.lastShownAt || nowMs - rec.lastShownAt >= NINETY_MINS_MS)
    ) {
      return {
        id: `focus_late_night:stretch:${nowMs}`,
        triggerId: 'focus_late_night',
        kicker: 'MOCHI',
        text: 'Stretch break? You have been at the desk for an hour.',
        action: {
          label: 'Ask Mochi',
          actionType: 'open_chat',
          prompt:
            'I have been studying for an hour. Give me a quick 2-minute stretch break suggestion.',
        },
        durationMs: BUBBLE_DEFAULT_DURATION_MS,
      };
    }

    if (isLateNightWindow && rec?.dateKey !== today) {
      return {
        id: `focus_late_night:water:${today}`,
        triggerId: 'focus_late_night',
        kicker: 'MOCHI',
        text: 'Quiet late session. Grab a sip of water when you pause.',
        action: null,
        durationMs: BUBBLE_DEFAULT_DURATION_MS,
      };
    }
  }

  return null;
}

/**
 * Queries Dexie locally (zero LLM calls) and evaluates the highest-priority
 * proactive bubble without mutating the ledger. The caller should call
 * `writeBubbleLedger(recordBubbleShown(readBubbleLedger(), candidate.triggerId, nowMs))`
 * when actually displaying the returned bubble.
 */
export async function collectAndEvaluateProactiveBubble(params: {
  sessionStartedAtMs: number;
  chatOpen: boolean;
  mochiAnim: MochiAnimState;
  lastKeydownAtMs: number;
  bowlJustRefilled?: boolean;
  calendarNeedsReconnect?: boolean;
  nowMs?: number;
}): Promise<ProactiveBubbleCandidate | null> {
  const nowMs = params.nowMs ?? Date.now();
  const [pins, tasks, documents, mochiStateRow, calendarStatus] =
    await Promise.all([
      db.pins.toArray(),
      db.tasks.toArray(),
      db.documents.toArray(),
      db.mochiState.get('singleton'),
      db._syncMeta.get('calendarStatus'),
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
      nowMs,
    },
    suppression,
  );
}
