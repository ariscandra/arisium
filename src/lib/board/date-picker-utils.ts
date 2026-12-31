export interface CalendarDayCell {
  dateStr: string;
  dayOfMonth: number;
  inCurrentMonth: boolean;
  isToday: boolean;
}

export const HALF_HOUR_TIME_SLOTS: readonly string[] = Array.from(
  { length: 48 },
  (_, index) => {
    const hour = Math.floor(index / 2);
    const minute = index % 2 === 0 ? 0 : 30;
    return `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`;
  },
);

const ISO_DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const TIME_24_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

const TRIGGER_SAME_YEAR_FMT = new Intl.DateTimeFormat('en-US', {
  weekday: 'short',
  month: 'short',
  day: 'numeric',
});

const TRIGGER_OTHER_YEAR_FMT = new Intl.DateTimeFormat('en-US', {
  weekday: 'short',
  month: 'short',
  day: 'numeric',
  year: 'numeric',
});

const MONTH_HEADER_FMT = new Intl.DateTimeFormat('en-US', {
  month: 'long',
  year: 'numeric',
});

export function formatLocalIsoDate(date: Date): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function parseLocalIsoDate(dateStr: string): Date | null {
  const match = ISO_DATE_RE.exec(dateStr.trim());
  if (!match) return null;
  const year = Number(match[1]);
  const monthIndex = Number(match[2]) - 1;
  const day = Number(match[3]);
  // Local noon prevents DST midnight gaps and UTC date rollbacks.
  const date = new Date(year, monthIndex, day, 12, 0, 0, 0);
  if (
    Number.isNaN(date.getTime()) ||
    date.getFullYear() !== year ||
    date.getMonth() !== monthIndex ||
    date.getDate() !== day
  ) {
    return null;
  }
  return date;
}

export function buildCalendarMonthGrid(
  year: number,
  monthIndex: number,
  todayStr: string,
): CalendarDayCell[] {
  const firstOfMonth = new Date(year, monthIndex, 1, 12, 0, 0, 0);
  const normalizedYear = firstOfMonth.getFullYear();
  const normalizedMonth = firstOfMonth.getMonth();
  const leadingDays = firstOfMonth.getDay();

  const cells: CalendarDayCell[] = [];
  for (let i = 0; i < 42; i += 1) {
    const cellDate = new Date(
      normalizedYear,
      normalizedMonth,
      1 - leadingDays + i,
      12,
      0,
      0,
      0,
    );
    const dateStr = formatLocalIsoDate(cellDate);
    cells.push({
      dateStr,
      dayOfMonth: cellDate.getDate(),
      inCurrentMonth: cellDate.getMonth() === normalizedMonth,
      isToday: dateStr === todayStr,
    });
  }
  return cells;
}

export function formatCalendarMonthHeader(
  year: number,
  monthIndex: number,
): string {
  return MONTH_HEADER_FMT.format(new Date(year, monthIndex, 1, 12, 0, 0, 0));
}

export function moveCalendarDate(dateStr: string, deltaDays: number): string {
  const parsed = parseLocalIsoDate(dateStr);
  if (!parsed) return dateStr;
  const moved = new Date(
    parsed.getFullYear(),
    parsed.getMonth(),
    parsed.getDate() + deltaDays,
    12,
    0,
    0,
    0,
  );
  return formatLocalIsoDate(moved);
}

export function shiftCalendarMonth(
  year: number,
  monthIndex: number,
  deltaMonths: number,
): { year: number; monthIndex: number } {
  const shifted = new Date(year, monthIndex + deltaMonths, 1, 12, 0, 0, 0);
  return {
    year: shifted.getFullYear(),
    monthIndex: shifted.getMonth(),
  };
}

/** Shifts an ISO date by `deltaMonths`, clamping day to the target month's length. */
export function moveCalendarDateByMonths(
  dateStr: string,
  deltaMonths: number,
): string {
  const parsed = parseLocalIsoDate(dateStr);
  if (!parsed) return dateStr;
  const target = shiftCalendarMonth(
    parsed.getFullYear(),
    parsed.getMonth(),
    deltaMonths,
  );
  const lastDayOfTarget = new Date(
    target.year,
    target.monthIndex + 1,
    0,
    12,
    0,
    0,
    0,
  ).getDate();
  const clampedDay = Math.min(parsed.getDate(), lastDayOfTarget);
  return formatLocalIsoDate(
    new Date(target.year, target.monthIndex, clampedDay, 12, 0, 0, 0),
  );
}

export function formatDateTriggerLabel(
  dateStr: string,
  todayStr: string,
): string {
  const parsed = parseLocalIsoDate(dateStr);
  if (!parsed) return '';
  if (dateStr === todayStr) return 'Today';
  if (todayStr && dateStr === moveCalendarDate(todayStr, 1)) {
    return 'Tomorrow';
  }
  const todayParsed = parseLocalIsoDate(todayStr);
  const sameYear =
    !todayParsed || parsed.getFullYear() === todayParsed.getFullYear();
  return sameYear
    ? TRIGGER_SAME_YEAR_FMT.format(parsed)
    : TRIGGER_OTHER_YEAR_FMT.format(parsed);
}

export function getQuickPickDates(today: Date): {
  today: string;
  tomorrow: string;
  nextWeek: string;
} {
  const todayStr = formatLocalIsoDate(today);
  return {
    today: todayStr,
    tomorrow: moveCalendarDate(todayStr, 1),
    nextWeek: moveCalendarDate(todayStr, 7),
  };
}

export function isValidTime24(value: string): boolean {
  return TIME_24_RE.test(value.trim());
}
