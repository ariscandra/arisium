import assert from 'node:assert/strict';
import {
  buildDueTimestamp,
  toLocalDateInputValue,
  toLocalTimeInputValue,
} from '@/components/board/board-utils';
import {
  HALF_HOUR_TIME_SLOTS,
  buildCalendarMonthGrid,
  formatDateTriggerLabel,
  formatLocalIsoDate,
  getQuickPickDates,
  isValidTime24,
  moveCalendarDate,
  moveCalendarDateByMonths,
  parseLocalIsoDate,
  shiftCalendarMonth,
} from '@/lib/board/date-picker-utils';

function checkCalendarMonthGrids() {
  // Leap February 2028
  const feb2028 = buildCalendarMonthGrid(2028, 1, '2028-02-29');
  assert.equal(feb2028.length, 42);
  const leapDay = feb2028.find((c) => c.dateStr === '2028-02-29');
  assert.ok(leapDay, 'Expected 2028-02-29 in leap February grid');
  assert.equal(leapDay.inCurrentMonth, true);
  assert.equal(leapDay.isToday, true);
  assert.equal(feb2028.filter((c) => c.inCurrentMonth).length, 29);

  // Non-leap February 2026
  const feb2026 = buildCalendarMonthGrid(2026, 1, '2026-02-14');
  assert.equal(feb2026.length, 42);
  assert.equal(
    feb2026.find((c) => c.dateStr === '2026-02-29'),
    undefined,
    'Non-leap February 2026 must not contain Feb 29',
  );
  assert.equal(feb2026.filter((c) => c.inCurrentMonth).length, 28);
  assert.equal(feb2026[0]?.dateStr, '2026-02-01'); // Feb 1, 2026 is Sunday
  assert.equal(feb2026[28]?.dateStr, '2026-03-01');
  assert.equal(feb2026[28]?.inCurrentMonth, false);

  // Year rollover: December 2026 -> January 2027 trailing days
  const dec2026 = buildCalendarMonthGrid(2026, 11, '2026-12-31');
  assert.equal(dec2026.length, 42);
  assert.equal(dec2026.filter((c) => c.inCurrentMonth).length, 31);
  assert.ok(
    dec2026.some((c) => c.dateStr === '2027-01-01' && !c.inCurrentMonth),
    'December 2026 grid must include January 2027 trailing cells',
  );

  // Year rollover: January 2026 -> December 2025 leading days
  const jan2026 = buildCalendarMonthGrid(2026, 0, '2026-01-01');
  assert.equal(jan2026.length, 42);
  assert.ok(
    jan2026.some((c) => c.dateStr === '2025-12-31' && !c.inCurrentMonth),
    'January 2026 grid must include December 2025 leading cells',
  );
}

function checkDateMovementAndMonthShifts() {
  // Day stepping across month/year boundaries and DST windows
  assert.equal(moveCalendarDate('2026-12-31', 1), '2027-01-01');
  assert.equal(moveCalendarDate('2027-01-01', -1), '2026-12-31');
  assert.equal(moveCalendarDate('2028-02-28', 1), '2028-02-29');
  assert.equal(moveCalendarDate('2028-02-29', 1), '2028-03-01');

  // US/EU spring-forward & fall-back DST windows (zero off-by-one drift)
  assert.equal(moveCalendarDate('2026-03-07', 1), '2026-03-08');
  assert.equal(moveCalendarDate('2026-03-08', 1), '2026-03-09');
  assert.equal(moveCalendarDate('2026-03-07', 7), '2026-03-14');
  assert.equal(moveCalendarDate('2026-10-31', 1), '2026-11-01');
  assert.equal(moveCalendarDate('2026-11-01', 1), '2026-11-02');

  // Month shifts & year rollover
  assert.deepEqual(shiftCalendarMonth(2026, 11, 1), {
    year: 2027,
    monthIndex: 0,
  });
  assert.deepEqual(shiftCalendarMonth(2026, 0, -1), {
    year: 2025,
    monthIndex: 11,
  });

  // Month-end clamping on PageUp/PageDown
  assert.equal(moveCalendarDateByMonths('2026-01-31', 1), '2026-02-28');
  assert.equal(moveCalendarDateByMonths('2028-01-31', 1), '2028-02-29');
  assert.equal(moveCalendarDateByMonths('2026-03-31', 1), '2026-04-30');

  // Invalid date rejection
  assert.equal(parseLocalIsoDate('2026-02-30'), null);
  assert.equal(parseLocalIsoDate('not-a-date'), null);
}

function checkTriggerLabelsAndQuickPicks() {
  const todayStr = '2026-04-14';
  assert.equal(formatDateTriggerLabel('2026-04-14', todayStr), 'Today');
  assert.equal(formatDateTriggerLabel('2026-04-15', todayStr), 'Tomorrow');
  assert.equal(formatDateTriggerLabel('2026-04-16', todayStr), 'Thu, Apr 16');
  assert.equal(
    formatDateTriggerLabel('2027-04-16', todayStr),
    'Fri, Apr 16, 2027',
  );
  assert.equal(formatDateTriggerLabel('', todayStr), '');

  const anchor = parseLocalIsoDate(todayStr);
  assert.ok(anchor);
  assert.deepEqual(getQuickPickDates(anchor), {
    today: '2026-04-14',
    tomorrow: '2026-04-15',
    nextWeek: '2026-04-21',
  });
}

function checkTimeValidation() {
  assert.equal(HALF_HOUR_TIME_SLOTS.length, 48);
  assert.equal(HALF_HOUR_TIME_SLOTS[0], '00:00');
  assert.equal(HALF_HOUR_TIME_SLOTS[47], '23:30');
  for (const slot of HALF_HOUR_TIME_SLOTS) {
    assert.equal(isValidTime24(slot), true, `Expected valid slot ${slot}`);
  }

  assert.equal(isValidTime24('00:00'), true);
  assert.equal(isValidTime24('09:30'), true);
  assert.equal(isValidTime24('23:59'), true);

  assert.equal(isValidTime24('24:00'), false);
  assert.equal(isValidTime24('9:30'), false);
  assert.equal(isValidTime24('12:60'), false);
  assert.equal(isValidTime24('abc'), false);
  assert.equal(isValidTime24(''), false);
}

function checkBuildDueTimestampRoundTrip() {
  const allDayDates = ['2026-01-01', '2026-03-08', '2026-11-01', '2028-02-29'];
  for (const iso of allDayDates) {
    const ts = buildDueTimestamp(iso, true, '09:00');
    assert.ok(ts !== null, `Expected timestamp for ${iso}`);
    assert.equal(toLocalDateInputValue(ts), iso);
    assert.equal(formatLocalIsoDate(new Date(ts)), iso);
  }

  const timedCases = [
    { date: '2026-04-16', time: '00:30' },
    { date: '2026-04-16', time: '09:00' },
    { date: '2026-04-16', time: '18:45' },
    { date: '2026-12-31', time: '23:30' },
  ];
  for (const { date, time } of timedCases) {
    const ts = buildDueTimestamp(date, false, time);
    assert.ok(ts !== null, `Expected timed timestamp for ${date} ${time}`);
    assert.equal(toLocalDateInputValue(ts), date);
    assert.equal(toLocalTimeInputValue(ts), time);
  }
}

checkCalendarMonthGrids();
checkDateMovementAndMonthShifts();
checkTriggerLabelsAndQuickPicks();
checkTimeValidation();
checkBuildDueTimestampRoundTrip();

console.log(
  'self-check-date-picker: OK (42-cell grids, DST-safe shifts, trigger labels, time validation, and buildDueTimestamp round-trip passed)',
);
