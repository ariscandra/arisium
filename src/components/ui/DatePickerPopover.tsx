'use client';

import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type Ref,
} from 'react';
import { Popover } from '@base-ui/react/popover';
import {
  Calendar,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Clock,
  X,
} from 'lucide-react';
import {
  HALF_HOUR_TIME_SLOTS,
  buildCalendarMonthGrid,
  formatCalendarMonthHeader,
  formatDateTriggerLabel,
  formatLocalIsoDate,
  getQuickPickDates,
  isValidTime24,
  moveCalendarDate,
  moveCalendarDateByMonths,
  parseLocalIsoDate,
  shiftCalendarMonth,
} from '@/lib/board/date-picker-utils';

export interface DatePickerPopoverProps {
  value: string;
  onChange: (nextDate: string) => void;
  placeholder?: string;
  triggerRef?: Ref<HTMLButtonElement>;
  id?: string;
  ariaLabel?: string;
}

export interface TimePickerPopoverProps {
  value: string;
  onChange: (nextTime: string) => void;
  disabled?: boolean;
  ariaLabel?: string;
}

const WEEKDAY_LABELS = ['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'] as const;

const POPOVER_COLLISION_PADDING = {
  top: 8,
  right: 8,
  bottom: 56,
  left: 8,
};

function resolveMonthFromIso(dateStr: string): {
  year: number;
  monthIndex: number;
} {
  const parsed = parseLocalIsoDate(dateStr) ?? new Date();
  return {
    year: parsed.getFullYear(),
    monthIndex: parsed.getMonth(),
  };
}

export function DatePickerPopover({
  value,
  onChange,
  placeholder = 'Set due date',
  triggerRef,
  id,
  ariaLabel = 'Due date',
}: DatePickerPopoverProps) {
  const [open, setOpen] = useState(false);
  const todayStr = formatLocalIsoDate(new Date());
  const quickPicks = getQuickPickDates(new Date());

  const [viewMonth, setViewMonth] = useState(() =>
    resolveMonthFromIso(value || todayStr),
  );
  const [focusedDate, setFocusedDate] = useState(() => value || todayStr);

  const dayButtonRefs = useRef<Map<string, HTMLButtonElement>>(new Map());
  const pendingFocusDateRef = useRef<string | null>(null);

  const gridCells = useMemo(
    () => buildCalendarMonthGrid(viewMonth.year, viewMonth.monthIndex, todayStr),
    [viewMonth.year, viewMonth.monthIndex, todayStr],
  );

  const monthLabel = useMemo(
    () => formatCalendarMonthHeader(viewMonth.year, viewMonth.monthIndex),
    [viewMonth.year, viewMonth.monthIndex],
  );

  const triggerLabel = value ? formatDateTriggerLabel(value, todayStr) : '';

  useEffect(() => {
    if (!open || !pendingFocusDateRef.current) return;
    const target = pendingFocusDateRef.current;
    pendingFocusDateRef.current = null;
    const rafId = requestAnimationFrame(() => {
      dayButtonRefs.current.get(target)?.focus();
    });
    return () => cancelAnimationFrame(rafId);
  }, [open, viewMonth.year, viewMonth.monthIndex, focusedDate]);

  const handleOpenChange = (nextOpen: boolean) => {
    if (nextOpen) {
      const anchor = value || todayStr;
      setViewMonth(resolveMonthFromIso(anchor));
      setFocusedDate(anchor);
      pendingFocusDateRef.current = anchor;
    }
    setOpen(nextOpen);
  };

  const selectDate = (nextDate: string) => {
    onChange(nextDate);
    setOpen(false);
  };

  const moveFocusToDate = (nextDate: string) => {
    setFocusedDate(nextDate);
    setViewMonth(resolveMonthFromIso(nextDate));
    pendingFocusDateRef.current = nextDate;
  };

  const handleGridKeyDown = (
    event: KeyboardEvent<HTMLButtonElement>,
    cellDate: string,
  ) => {
    if (event.key === 'ArrowLeft') {
      event.preventDefault();
      moveFocusToDate(moveCalendarDate(cellDate, -1));
    } else if (event.key === 'ArrowRight') {
      event.preventDefault();
      moveFocusToDate(moveCalendarDate(cellDate, 1));
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      moveFocusToDate(moveCalendarDate(cellDate, -7));
    } else if (event.key === 'ArrowDown') {
      event.preventDefault();
      moveFocusToDate(moveCalendarDate(cellDate, 7));
    } else if (event.key === 'Home') {
      event.preventDefault();
      const parsed = parseLocalIsoDate(cellDate);
      if (parsed) {
        moveFocusToDate(moveCalendarDate(cellDate, -parsed.getDay()));
      }
    } else if (event.key === 'End') {
      event.preventDefault();
      const parsed = parseLocalIsoDate(cellDate);
      if (parsed) {
        moveFocusToDate(moveCalendarDate(cellDate, 6 - parsed.getDay()));
      }
    } else if (event.key === 'PageUp') {
      event.preventDefault();
      moveFocusToDate(moveCalendarDateByMonths(cellDate, -1));
    } else if (event.key === 'PageDown') {
      event.preventDefault();
      moveFocusToDate(moveCalendarDateByMonths(cellDate, 1));
    } else if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      selectDate(cellDate);
    }
  };

  return (
    <Popover.Root open={open} onOpenChange={handleOpenChange}>
      <div className="relative min-w-0 flex-1">
        <Popover.Trigger
          ref={triggerRef}
          id={id}
          type="button"
          aria-label={
            triggerLabel ? `${ariaLabel}: ${triggerLabel}` : ariaLabel
          }
          className={`flex h-8 w-full cursor-pointer items-center gap-2 rounded-[7px] border border-[var(--border-default)] bg-[var(--bg-inset)] pl-2.5 text-left transition-colors duration-150 hover:border-[var(--border-warm)]/60 focus-visible:border-[var(--border-focus)] ${
            value ? 'pr-7' : 'pr-2.5'
          }`}
        >
          <Calendar
            size={13}
            strokeWidth={1.75}
            className={
              value
                ? 'shrink-0 text-[var(--accent-lamp)]'
                : 'shrink-0 text-[var(--ink-muted)]'
            }
            aria-hidden="true"
          />
          {triggerLabel ? (
            <span className="tnum truncate font-mono text-[12.5px] text-[var(--ink-primary)]">
              {triggerLabel}
            </span>
          ) : (
            <span className="truncate text-[12.5px] text-[var(--ink-muted)]">
              {placeholder}
            </span>
          )}
        </Popover.Trigger>

        {value ? (
          <button
            type="button"
            aria-label="Clear due date"
            onClick={(event) => {
              event.stopPropagation();
              onChange('');
            }}
            className="absolute top-1/2 right-1.5 inline-flex h-5 w-5 -translate-y-1/2 cursor-pointer items-center justify-center rounded text-[var(--ink-muted)] transition-colors duration-120 hover:bg-[rgba(255,255,255,0.09)] hover:text-[var(--ink-primary)]"
          >
            <X size={12} strokeWidth={2} aria-hidden="true" />
          </button>
        ) : null}
      </div>

      <Popover.Portal>
        <Popover.Positioner
          side="bottom"
          align="start"
          sideOffset={6}
          collisionPadding={POPOVER_COLLISION_PADDING}
          className="z-[var(--z-popover)] outline-none"
        >
          <Popover.Popup
            data-date-picker-popup="true"
            aria-label="Choose due date"
            onKeyDown={(event) => {
              if (event.key === 'Escape') {
                event.preventDefault();
                event.stopPropagation();
                event.nativeEvent.stopPropagation();
                setOpen(false);
              }
            }}
            className="popover w-[264px] rounded-[10px] border border-[var(--border-default)] bg-[var(--bg-glass-elevated)] p-2.5 text-[var(--ink-primary)] shadow-[0_16px_36px_rgba(0,0,0,0.80)] backdrop-blur-xl outline-none origin-[var(--transform-origin)] transition-[opacity,transform] duration-[130ms] ease-[var(--ease-out-snappy)] data-[starting-style]:scale-[0.96] data-[starting-style]:opacity-0 data-[ending-style]:scale-[0.96] data-[ending-style]:opacity-0"
          >
            {/* Quick-pick strip */}
            <div className="mb-2.5 grid grid-cols-3 gap-1">
              {(
                [
                  { label: 'Today', date: quickPicks.today },
                  { label: 'Tomorrow', date: quickPicks.tomorrow },
                  { label: 'Next week', date: quickPicks.nextWeek },
                ] as const
              ).map((pick) => {
                const isSelected = value === pick.date;
                return (
                  <button
                    key={pick.label}
                    type="button"
                    onClick={() => selectDate(pick.date)}
                    className={`h-7 cursor-pointer rounded-[5px] border px-1.5 text-[11.5px] font-medium transition-colors duration-120 active:scale-[0.97] ${
                      isSelected
                        ? 'border-[var(--border-warm)] bg-[var(--accent-lamp-soft)] text-[var(--accent-lamp)]'
                        : 'border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--ink-secondary)] hover:border-[var(--border-warm)] hover:text-[var(--accent-lamp)]'
                    }`}
                  >
                    {pick.label}
                  </button>
                );
              })}
            </div>

            {/* Month navigation header */}
            <div className="mb-2 flex items-center justify-between px-0.5">
              <span className="text-[12.5px] font-semibold text-[var(--ink-primary)]">
                {monthLabel}
              </span>
              <div className="flex items-center gap-0.5">
                <button
                  type="button"
                  aria-label="Previous month"
                  onClick={() =>
                    setViewMonth((prev) =>
                      shiftCalendarMonth(prev.year, prev.monthIndex, -1),
                    )
                  }
                  className="inline-flex h-6 w-6 cursor-pointer items-center justify-center rounded-[5px] text-[var(--ink-secondary)] transition-colors duration-120 hover:bg-[rgba(255,255,255,0.09)] hover:text-[var(--ink-primary)] active:scale-[0.97]"
                >
                  <ChevronLeft size={14} strokeWidth={1.75} aria-hidden="true" />
                </button>
                <button
                  type="button"
                  aria-label="Next month"
                  onClick={() =>
                    setViewMonth((prev) =>
                      shiftCalendarMonth(prev.year, prev.monthIndex, 1),
                    )
                  }
                  className="inline-flex h-6 w-6 cursor-pointer items-center justify-center rounded-[5px] text-[var(--ink-secondary)] transition-colors duration-120 hover:bg-[rgba(255,255,255,0.09)] hover:text-[var(--ink-primary)] active:scale-[0.97]"
                >
                  <ChevronRight size={14} strokeWidth={1.75} aria-hidden="true" />
                </button>
              </div>
            </div>

            {/* 7-column calendar grid */}
            <div role="grid" aria-label={monthLabel}>
              <div role="row" className="mb-1 grid grid-cols-7 text-center">
                {WEEKDAY_LABELS.map((day) => (
                  <span
                    key={day}
                    role="columnheader"
                    className="font-mono text-[10.5px] text-[var(--ink-muted)]"
                  >
                    {day}
                  </span>
                ))}
              </div>

              <div className="grid grid-cols-7 gap-y-0.5">
                {gridCells.map((cell) => {
                  const isSelected = value === cell.dateStr;
                  const isFocused = focusedDate === cell.dateStr;

                  return (
                    <button
                      key={cell.dateStr}
                      ref={(node) => {
                        if (node) {
                          dayButtonRefs.current.set(cell.dateStr, node);
                        } else {
                          dayButtonRefs.current.delete(cell.dateStr);
                        }
                      }}
                      type="button"
                      role="gridcell"
                      aria-selected={isSelected}
                      aria-current={cell.isToday ? 'date' : undefined}
                      aria-label={cell.dateStr}
                      tabIndex={isFocused ? 0 : -1}
                      onFocus={() => setFocusedDate(cell.dateStr)}
                      onClick={() => selectDate(cell.dateStr)}
                      onKeyDown={(event) => handleGridKeyDown(event, cell.dateStr)}
                      className={`tnum mx-auto flex h-7 w-7 cursor-pointer items-center justify-center rounded-[6px] border font-mono text-[12px] transition-[background-color,border-color,color,opacity] duration-120 active:scale-[0.94] ${
                        isSelected
                          ? 'border-[var(--accent-lamp)] bg-[var(--accent-lamp)] font-semibold text-[var(--ink-on-lamp)] hover:border-[var(--accent-lamp-hover)] hover:bg-[var(--accent-lamp-hover)]'
                          : cell.isToday
                            ? 'border-[var(--border-warm)] text-[var(--accent-lamp)] hover:border-[var(--accent-lamp)] hover:bg-[rgba(242,184,102,0.22)]'
                            : cell.inCurrentMonth
                              ? 'border-transparent text-[var(--ink-primary)] hover:border-[var(--border-warm)]/60 hover:bg-[rgba(242,184,102,0.14)] hover:text-[var(--accent-lamp)]'
                              : 'border-transparent text-[var(--ink-muted)] opacity-50 hover:border-[var(--border-default)] hover:bg-[rgba(255,255,255,0.08)] hover:text-[var(--ink-primary)] hover:opacity-100'
                      }`}
                    >
                      {cell.dayOfMonth}
                    </button>
                  );
                })}
              </div>
            </div>
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  );
}

export function TimePickerPopover({
  value,
  onChange,
  disabled = false,
  ariaLabel = 'Due time',
}: TimePickerPopoverProps) {
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState(value);
  const [invalid, setInvalid] = useState(false);

  const inputRef = useRef<HTMLInputElement>(null);
  const slotRefs = useRef<Map<string, HTMLButtonElement>>(new Map());

  const normalizedValue = isValidTime24(value) ? value : '09:00';

  useEffect(() => {
    if (!open) return;
    const rafId = requestAnimationFrame(() => {
      const exactBtn = slotRefs.current.get(normalizedValue);
      if (exactBtn) {
        exactBtn.scrollIntoView({ block: 'center' });
      } else {
        const hourPrefix = normalizedValue.slice(0, 2);
        const fallbackBtn = slotRefs.current.get(`${hourPrefix}:00`);
        fallbackBtn?.scrollIntoView({ block: 'center' });
      }
    });
    return () => cancelAnimationFrame(rafId);
  }, [open, normalizedValue]);

  const handleOpenChange = (nextOpen: boolean) => {
    if (nextOpen) {
      setDraft(normalizedValue);
      setInvalid(false);
    }
    setOpen(nextOpen);
  };

  const commitDraft = (closeAfter: boolean) => {
    const trimmed = draft.trim();
    if (isValidTime24(trimmed)) {
      setInvalid(false);
      if (trimmed !== value) {
        onChange(trimmed);
      }
      if (closeAfter) {
        setOpen(false);
      }
      return;
    }
    if (closeAfter) {
      setInvalid(true);
    } else {
      setDraft(normalizedValue);
      setInvalid(false);
    }
  };

  return (
    <Popover.Root open={open} onOpenChange={handleOpenChange}>
      <Popover.Trigger
        type="button"
        disabled={disabled}
        aria-label={`${ariaLabel}: ${normalizedValue}`}
        className="inline-flex h-8 w-[104px] shrink-0 cursor-pointer items-center justify-between gap-1.5 rounded-[7px] border border-[var(--border-default)] bg-[var(--bg-inset)] px-2.5 text-[var(--ink-primary)] transition-colors duration-150 hover:border-[var(--border-warm)]/60 focus-visible:border-[var(--border-focus)] disabled:cursor-not-allowed disabled:opacity-45"
      >
        <span className="inline-flex items-center gap-1.5">
          <Clock
            size={12}
            strokeWidth={1.75}
            className="shrink-0 text-[var(--ink-muted)]"
            aria-hidden="true"
          />
          <span className="tnum font-mono text-[12px]">{normalizedValue}</span>
        </span>
        <ChevronDown
          size={12}
          strokeWidth={1.75}
          className="shrink-0 text-[var(--ink-muted)]"
          aria-hidden="true"
        />
      </Popover.Trigger>

      <Popover.Portal>
        <Popover.Positioner
          side="bottom"
          align="end"
          sideOffset={6}
          collisionPadding={POPOVER_COLLISION_PADDING}
          className="z-[var(--z-popover)] outline-none"
        >
          <Popover.Popup
            data-date-picker-popup="true"
            aria-label="Choose due time"
            onKeyDown={(event) => {
              if (event.key === 'Escape') {
                event.preventDefault();
                event.stopPropagation();
                event.nativeEvent.stopPropagation();
                setOpen(false);
              }
            }}
            className="popover w-[152px] overflow-hidden rounded-[9px] border border-[var(--border-default)] bg-[var(--bg-glass-elevated)] text-[var(--ink-primary)] shadow-[0_16px_36px_rgba(0,0,0,0.80)] backdrop-blur-xl outline-none origin-[var(--transform-origin)] transition-[opacity,transform] duration-[130ms] ease-[var(--ease-out-snappy)] data-[starting-style]:scale-[0.96] data-[starting-style]:opacity-0 data-[ending-style]:scale-[0.96] data-[ending-style]:opacity-0"
          >
            <div className="border-b border-[var(--border-subtle)] p-2">
              <input
                ref={inputRef}
                type="text"
                inputMode="numeric"
                maxLength={5}
                value={draft}
                aria-label="Time in 24-hour HH:MM format"
                placeholder="09:00"
                onChange={(event) => {
                  setDraft(event.target.value);
                  if (invalid) setInvalid(false);
                }}
                onBlur={() => commitDraft(false)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') {
                    event.preventDefault();
                    commitDraft(true);
                  }
                }}
                className={`tnum h-7 w-full rounded-[5px] border bg-[var(--bg-inset)] px-2 font-mono text-[12px] text-[var(--ink-primary)] placeholder:text-[var(--ink-muted)] outline-none transition-colors duration-120 ${
                  invalid
                    ? 'border-[var(--state-danger)]'
                    : 'border-[var(--border-subtle)] focus:border-[var(--border-focus)]'
                }`}
              />
              {invalid ? (
                <p className="mt-1 text-[10.5px] text-[var(--state-danger)]">
                  Use HH:MM (00:00 to 23:59)
                </p>
              ) : null}
            </div>

            <div
              data-lenis-prevent
              role="listbox"
              aria-label="Time slots"
              className="max-h-[192px] overflow-y-auto p-1"
            >
              {HALF_HOUR_TIME_SLOTS.map((slot) => {
                const isSelected = slot === normalizedValue;
                return (
                  <button
                    key={slot}
                    ref={(node) => {
                      if (node) {
                        slotRefs.current.set(slot, node);
                      } else {
                        slotRefs.current.delete(slot);
                      }
                    }}
                    type="button"
                    role="option"
                    aria-selected={isSelected}
                    onClick={() => {
                      onChange(slot);
                      setOpen(false);
                    }}
                    className={`tnum flex h-7 w-full cursor-pointer items-center justify-between rounded-[5px] px-2 font-mono text-[12px] transition-colors duration-100 ${
                      isSelected
                        ? 'bg-[var(--accent-lamp-soft)] font-semibold text-[var(--accent-lamp)]'
                        : 'text-[var(--ink-secondary)] hover:bg-[rgba(255,255,255,0.08)] hover:text-[var(--ink-primary)]'
                    }`}
                  >
                    <span>{slot}</span>
                  </button>
                );
              })}
            </div>
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  );
}
