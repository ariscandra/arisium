'use client';

import { Trash2, X } from 'lucide-react';
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type KeyboardEvent,
} from 'react';
import {
  BOARD_COLUMNS,
  PRIORITY_OPTIONS,
  buildDueTimestamp,
  toLocalDateInputValue,
  toLocalTimeInputValue,
} from '@/components/board/board-utils';
import { SettingSwitch } from '@/components/settings/SettingSwitch';
import {
  DatePickerPopover,
  TimePickerPopover,
} from '@/components/ui/DatePickerPopover';
import { AppTooltip, TooltipGroup } from '@/components/ui/Tooltip';
import type { Task, TaskColumnId, TaskPriority } from '@/lib/types';

export interface TaskInspectorProps {
  task: Task | null;
  focusDueDate: boolean;
  onClose: () => void;
  onUpdate: (
    task: Task,
    patch: Partial<
      Pick<
        Task,
        | 'title'
        | 'description'
        | 'columnId'
        | 'priority'
        | 'dueAt'
        | 'isAllDay'
        | 'tags'
        | 'syncToCalendar'
      >
    >,
    options?: { syncCalendar?: boolean; unsyncCalendar?: boolean },
  ) => void;
  onPushCalendar: (task: Task) => void;
  onOpenGoogleCalendar: () => void;
  onDelete: (task: Task) => void;
}

const STATUS_DOT_COLOR: Record<TaskColumnId, string> = {
  todo: '#8E95A8',
  in_progress: '#F2B866',
  done: '#74C992',
};

const PRIORITY_DOT_COLOR: Record<TaskPriority, string> = {
  low: '#8E95A8',
  medium: '#F2B866',
  high: '#EE7B7B',
};

const PRIORITY_ACTIVE_CLASS: Record<TaskPriority, string> = {
  low: 'border-[var(--border-default)] bg-[var(--bg-surface)] text-[var(--ink-primary)]',
  medium:
    'border-[var(--border-warm)] bg-[var(--accent-lamp-soft)] text-[var(--accent-lamp)]',
  high: 'border-[rgba(238,123,123,0.48)] bg-[var(--state-danger-bg)] text-[var(--state-danger)]',
};

export function TaskInspector({
  task,
  focusDueDate,
  onClose,
  onUpdate,
  onPushCalendar,
  onOpenGoogleCalendar,
  onDelete,
}: TaskInspectorProps) {
  const dueDateTriggerRef = useRef<HTMLButtonElement | null>(null);
  const notesRef = useRef<HTMLTextAreaElement | null>(null);
  const tagInputRef = useRef<HTMLInputElement | null>(null);
  const statusRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const priorityRefs = useRef<Array<HTMLButtonElement | null>>([]);

  const [titleDraft, setTitleDraft] = useState(task?.title ?? '');
  const [descDraft, setDescDraft] = useState(task?.description ?? '');
  const [tagDraft, setTagDraft] = useState('');
  const [dateStr, setDateStr] = useState(
    task?.dueAt !== null && task?.dueAt !== undefined
      ? toLocalDateInputValue(task.dueAt)
      : '',
  );
  const [timeStr, setTimeStr] = useState(
    task?.dueAt !== null && task?.dueAt !== undefined && !task.isAllDay
      ? toLocalTimeInputValue(task.dueAt)
      : '09:00',
  );

  // Focus due date trigger when opened via "Set due date"
  useEffect(() => {
    if (!task || !focusDueDate) return;
    const id = requestAnimationFrame(() => {
      dueDateTriggerRef.current?.focus();
    });
    return () => cancelAnimationFrame(id);
  }, [task, focusDueDate]);

  // Fallback auto-grow sizing for engines without CSS `field-sizing: content`
  useEffect(() => {
    const el = notesRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(180, Math.max(68, el.scrollHeight))}px`;
  }, [descDraft]);

  const commitTitle = useCallback(() => {
    if (!task) return;
    const trimmed = titleDraft.trim();
    if (!trimmed) {
      setTitleDraft(task.title);
      return;
    }
    if (trimmed !== task.title) {
      onUpdate(
        task,
        { title: trimmed },
        { syncCalendar: task.syncToCalendar && task.dueAt !== null },
      );
    }
  }, [task, titleDraft, onUpdate]);

  const commitDescription = useCallback(() => {
    if (!task) return;
    const next = descDraft.trim() ? descDraft : null;
    if (next !== task.description) {
      onUpdate(
        task,
        { description: next },
        { syncCalendar: task.syncToCalendar && task.dueAt !== null },
      );
    }
  }, [task, descDraft, onUpdate]);

  // Layered Escape: ignore events already handled by DatePickerPopover / TimePickerPopover
  useEffect(() => {
    if (!task) return;
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      if (event.defaultPrevented) return;
      if (
        event.target instanceof Element &&
        event.target.closest('[data-date-picker-popup="true"]')
      ) {
        return;
      }
      commitTitle();
      commitDescription();
      event.preventDefault();
      onClose();
    };
    document.addEventListener('keydown', onKeyDown, false);
    return () => document.removeEventListener('keydown', onKeyDown, false);
  }, [task, commitTitle, commitDescription, onClose]);

  if (!task) return null;

  const handleDateChange = (nextDate: string) => {
    setDateStr(nextDate);
    if (!nextDate) {
      onUpdate(
        task,
        { dueAt: null },
        { unsyncCalendar: Boolean(task.gcalEventId) },
      );
      return;
    }
    const nextDueAt = buildDueTimestamp(nextDate, task.isAllDay, timeStr);
    if (nextDueAt !== null) {
      onUpdate(
        task,
        { dueAt: nextDueAt },
        { syncCalendar: task.syncToCalendar },
      );
    }
  };

  const handleAllDayToggle = (nextIsAllDay: boolean) => {
    if (!dateStr) {
      onUpdate(task, { isAllDay: nextIsAllDay });
      return;
    }
    const nextDueAt = buildDueTimestamp(dateStr, nextIsAllDay, timeStr);
    if (nextDueAt !== null) {
      onUpdate(
        task,
        { isAllDay: nextIsAllDay, dueAt: nextDueAt },
        { syncCalendar: task.syncToCalendar },
      );
    }
  };

  const handleTimeChange = (nextTime: string) => {
    setTimeStr(nextTime);
    if (!dateStr || task.isAllDay) return;
    const nextDueAt = buildDueTimestamp(dateStr, false, nextTime);
    if (nextDueAt !== null) {
      onUpdate(
        task,
        { dueAt: nextDueAt },
        { syncCalendar: task.syncToCalendar },
      );
    }
  };

  const commitTags = (rawItems: readonly string[]) => {
    const nextTags = [...task.tags];
    let changed = false;
    for (const raw of rawItems) {
      if (nextTags.length >= 12) break;
      const clean = raw.trim().replace(/^#+/, '').toLowerCase();
      if (clean && !nextTags.includes(clean)) {
        nextTags.push(clean);
        changed = true;
      }
    }
    if (changed) {
      onUpdate(task, { tags: nextTags });
    }
    setTagDraft('');
  };

  const handleRemoveTag = (target: string) => {
    onUpdate(task, { tags: task.tags.filter((tag) => tag !== target) });
  };

  const handleCalendarToggle = (checked: boolean) => {
    onUpdate(
      task,
      { syncToCalendar: checked },
      {
        syncCalendar: checked && task.dueAt !== null,
        unsyncCalendar: !checked && Boolean(task.gcalEventId),
      },
    );
  };

  const handleStatusKeyDown = (
    event: KeyboardEvent<HTMLButtonElement>,
    index: number,
  ) => {
    let nextIndex = -1;
    if (event.key === 'ArrowRight') {
      nextIndex = (index + 1) % BOARD_COLUMNS.length;
    } else if (event.key === 'ArrowLeft') {
      nextIndex = (index - 1 + BOARD_COLUMNS.length) % BOARD_COLUMNS.length;
    } else if (event.key === 'Home') {
      nextIndex = 0;
    } else if (event.key === 'End') {
      nextIndex = BOARD_COLUMNS.length - 1;
    }
    if (nextIndex === -1) return;
    event.preventDefault();
    const nextCol = BOARD_COLUMNS[nextIndex].id;
    onUpdate(
      task,
      { columnId: nextCol },
      { syncCalendar: task.syncToCalendar && task.dueAt !== null },
    );
    statusRefs.current[nextIndex]?.focus();
  };

  const handlePriorityKeyDown = (
    event: KeyboardEvent<HTMLButtonElement>,
    index: number,
  ) => {
    let nextIndex = -1;
    if (event.key === 'ArrowRight') {
      nextIndex = (index + 1) % PRIORITY_OPTIONS.length;
    } else if (event.key === 'ArrowLeft') {
      nextIndex = (index - 1 + PRIORITY_OPTIONS.length) % PRIORITY_OPTIONS.length;
    } else if (event.key === 'Home') {
      nextIndex = 0;
    } else if (event.key === 'End') {
      nextIndex = PRIORITY_OPTIONS.length - 1;
    }
    if (nextIndex === -1) return;
    event.preventDefault();
    onUpdate(task, { priority: PRIORITY_OPTIONS[nextIndex].id });
    priorityRefs.current[nextIndex]?.focus();
  };

  const gcalAdornment = (() => {
    if (task.dueAt === null) {
      return (
        <span className="font-mono text-[11px] text-[var(--ink-muted)]">
          Needs due date
        </span>
      );
    }
    if (task.gcalSyncStatus === 'synced' && task.gcalEventId) {
      return (
        <button
          type="button"
          onClick={onOpenGoogleCalendar}
          className="cursor-pointer text-[11.5px] font-medium text-[var(--state-info)] hover:underline"
        >
          Synced -&gt;
        </button>
      );
    }
    if (task.gcalSyncStatus === 'pending') {
      return (
        <span className="inline-flex items-center gap-1 font-mono text-[11px] text-[var(--accent-lamp)]">
          <span
            className="h-1.5 w-1.5 animate-pulse rounded-full bg-[var(--accent-lamp)]"
            aria-hidden="true"
          />
          <span>Syncing</span>
        </span>
      );
    }
    if (task.gcalSyncStatus === 'reconnect_needed') {
      return (
        <button
          type="button"
          onClick={() => onPushCalendar(task)}
          className="cursor-pointer text-[11.5px] font-medium text-[var(--accent-lamp)] hover:underline"
        >
          Reconnect
        </button>
      );
    }
    if (task.gcalSyncStatus === 'error') {
      return (
        <TooltipGroup>
          <AppTooltip
            content={task.gcalLastError || 'Could not reach Google Calendar.'}
            side="top"
          >
            <button
              type="button"
              onClick={() => onPushCalendar(task)}
              className="cursor-pointer text-[11.5px] font-medium text-[var(--state-danger)] hover:underline"
            >
              Retry
            </button>
          </AppTooltip>
        </TooltipGroup>
      );
    }
    return (
      <button
        type="button"
        onClick={() => onPushCalendar(task)}
        className="cursor-pointer text-[11.5px] font-medium text-[var(--ink-secondary)] transition-colors duration-120 hover:text-[var(--accent-lamp)]"
      >
        Push
      </button>
    );
  })();

  return (
    <aside
      role="dialog"
      aria-label="Task details"
      aria-modal="false"
      data-lenis-prevent
      className="task-inspector fixed top-[calc(var(--utility-height)+12px)] right-3 z-[var(--z-chat-drawer)] flex max-h-[calc(100dvh-var(--utility-height)-var(--ledge-height)-84px)] w-[min(352px,calc(100vw-24px))] flex-col overflow-hidden rounded-[12px] border border-[var(--border-default)] bg-[var(--bg-glass-elevated)] shadow-[0_18px_44px_rgba(0,0,0,0.72)] backdrop-blur-[20px] transition-[opacity,transform] duration-[160ms] ease-[var(--ease-out-snappy)] max-sm:right-2 max-sm:left-2 max-sm:mx-auto max-sm:w-[min(352px,calc(100vw-16px))]"
    >
      {/* Compact Header (h-10) */}
      <div className="flex h-10 shrink-0 items-center justify-between border-b border-[var(--border-subtle)] px-4">
        <span className="font-pixel text-[10px] leading-[1.2] font-normal tracking-[0.06em] text-[var(--ink-muted)] uppercase">
          TASK DETAILS
        </span>
        <button
          type="button"
          aria-label="Close task details"
          onClick={() => {
            commitTitle();
            commitDescription();
            onClose();
          }}
          className="flex h-7 w-7 cursor-pointer items-center justify-center rounded-[6px] text-[var(--ink-secondary)] transition-colors duration-150 hover:bg-[rgba(255,255,255,0.06)] hover:text-[var(--ink-primary)] active:scale-[0.97]"
        >
          <X size={15} strokeWidth={1.75} aria-hidden="true" />
        </button>
      </div>

      {/* Compact Auto-Hugging Body */}
      <div data-lenis-prevent className="flex-1 space-y-3 overflow-y-auto px-4 py-3">
        {/* Borderless-until-focus inline title */}
        <input
          id="inspector-task-title"
          type="text"
          aria-label="Task title"
          value={titleDraft}
          onChange={(event) => setTitleDraft(event.target.value)}
          onBlur={commitTitle}
          onKeyDown={(event) => {
            if (event.key === 'Enter') {
              event.currentTarget.blur();
            }
          }}
          className="-mx-2 w-[calc(100%+16px)] rounded-[6px] border border-transparent bg-transparent px-2 py-1 text-[15.5px] leading-[1.32] font-semibold text-[var(--ink-primary)] outline-none transition-colors duration-150 hover:border-[var(--border-subtle)] focus:border-[var(--border-focus)] focus:bg-[var(--bg-inset)]"
        />

        {/* Status 3-Segment OLED Pill Bar */}
        <div className="space-y-1">
          <span className="block font-pixel text-[10px] leading-[1.2] tracking-[0.06em] text-[var(--ink-muted)] uppercase">
            STATUS
          </span>
          <div
            role="radiogroup"
            aria-label="Task status"
            className="grid h-8 grid-cols-3 gap-0.5 rounded-[7px] border border-[var(--border-subtle)] bg-[var(--bg-inset)] p-0.5"
          >
            {BOARD_COLUMNS.map((col, index) => {
              const active = task.columnId === col.id;
              return (
                <button
                  key={col.id}
                  ref={(node) => {
                    statusRefs.current[index] = node;
                  }}
                  type="button"
                  role="radio"
                  aria-checked={active}
                  tabIndex={active ? 0 : -1}
                  onClick={() =>
                    onUpdate(
                      task,
                      { columnId: col.id },
                      {
                        syncCalendar:
                          task.syncToCalendar && task.dueAt !== null,
                      },
                    )
                  }
                  onKeyDown={(event) => handleStatusKeyDown(event, index)}
                  className={`inline-flex h-[26px] cursor-pointer items-center justify-center gap-1.5 rounded-[5px] border px-1.5 text-[12px] font-medium whitespace-nowrap transition-colors duration-120 ${
                    active
                      ? 'border-[var(--border-default)] bg-[var(--bg-surface)] text-[var(--ink-primary)] shadow-[inset_0_1px_0_rgba(255,255,255,0.04)]'
                      : 'border-transparent text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]'
                  }`}
                >
                  <span
                    aria-hidden="true"
                    style={{ backgroundColor: STATUS_DOT_COLOR[col.id] }}
                    className={`h-1.5 w-1.5 shrink-0 rounded-full ${
                      active ? 'opacity-100' : 'opacity-60'
                    }`}
                  />
                  <span className="truncate">{col.titleCase}</span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Priority 3-Segment OLED Pill Bar */}
        <div className="space-y-1">
          <span className="block font-pixel text-[10px] leading-[1.2] tracking-[0.06em] text-[var(--ink-muted)] uppercase">
            PRIORITY
          </span>
          <div
            role="radiogroup"
            aria-label="Task priority"
            className="grid h-8 grid-cols-3 gap-0.5 rounded-[7px] border border-[var(--border-subtle)] bg-[var(--bg-inset)] p-0.5"
          >
            {PRIORITY_OPTIONS.map((opt, index) => {
              const active = task.priority === opt.id;
              return (
                <button
                  key={opt.id}
                  ref={(node) => {
                    priorityRefs.current[index] = node;
                  }}
                  type="button"
                  role="radio"
                  aria-checked={active}
                  tabIndex={active ? 0 : -1}
                  onClick={() => onUpdate(task, { priority: opt.id })}
                  onKeyDown={(event) => handlePriorityKeyDown(event, index)}
                  className={`inline-flex h-[26px] cursor-pointer items-center justify-center gap-1.5 rounded-[5px] border px-2 text-[12px] font-medium whitespace-nowrap transition-colors duration-120 ${
                    active
                      ? PRIORITY_ACTIVE_CLASS[opt.id]
                      : 'border-transparent text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]'
                  }`}
                >
                  <span
                    aria-hidden="true"
                    style={{ backgroundColor: PRIORITY_DOT_COLOR[opt.id] }}
                    className={`h-1.5 w-1.5 shrink-0 rounded-full ${
                      active ? 'opacity-100' : 'opacity-60'
                    }`}
                  />
                  <span>{opt.label}</span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Schedule Block */}
        <div className="space-y-2">
          <span className="block font-pixel text-[10px] leading-[1.2] tracking-[0.06em] text-[var(--ink-muted)] uppercase">
            SCHEDULE
          </span>

          <div className="flex items-center gap-1.5">
            <DatePickerPopover
              id="inspector-task-due"
              value={dateStr}
              onChange={handleDateChange}
              triggerRef={dueDateTriggerRef}
              ariaLabel="Due date"
            />
            {dateStr && !task.isAllDay ? (
              <TimePickerPopover
                value={timeStr}
                onChange={handleTimeChange}
                ariaLabel="Due time"
              />
            ) : null}
          </div>

          <div className="divide-y divide-[var(--border-subtle)] rounded-[8px] border border-[var(--border-subtle)] bg-[var(--bg-inset)]/70 px-3 py-0.5">
            <div className={!dateStr ? 'opacity-55' : undefined}>
              <SettingSwitch
                id="inspector-all-day"
                label="All day"
                checked={task.isAllDay}
                disabled={!dateStr}
                onChange={handleAllDayToggle}
              />
            </div>

            <SettingSwitch
              id="inspector-gcal-sync"
              label="Google Calendar"
              labelAdornment={gcalAdornment}
              checked={task.syncToCalendar}
              onChange={handleCalendarToggle}
            />
          </div>
        </div>

        {/* Auto-Growing Notes */}
        <div className="space-y-1">
          <label
            htmlFor="inspector-task-desc"
            className="block font-pixel text-[10px] leading-[1.2] tracking-[0.06em] text-[var(--ink-muted)] uppercase"
          >
            NOTES
          </label>
          <textarea
            ref={notesRef}
            id="inspector-task-desc"
            rows={2}
            placeholder="Add context, links, or checklist notes."
            value={descDraft}
            onChange={(event) => setDescDraft(event.target.value)}
            onBlur={commitDescription}
            data-lenis-prevent
            className="max-h-[180px] min-h-[68px] w-full resize-none overflow-y-auto rounded-[7px] border border-[var(--border-subtle)] bg-[var(--bg-inset)] px-2.5 py-2 text-[13px] leading-[1.5] text-[var(--ink-primary)] placeholder:text-[var(--ink-muted)] outline-none transition-colors duration-150 [field-sizing:content] focus:border-[var(--border-focus)]"
          />
        </div>

        {/* Unified Inline Tag Chip-Input */}
        <div className="space-y-1">
          <label
            htmlFor="inspector-task-tags"
            className="block font-pixel text-[10px] leading-[1.2] tracking-[0.06em] text-[var(--ink-muted)] uppercase"
          >
            TAGS
          </label>
          <div
            onClick={() => tagInputRef.current?.focus()}
            className="flex min-h-8 cursor-text flex-wrap items-center gap-1 rounded-[7px] border border-[var(--border-subtle)] bg-[var(--bg-inset)] px-2 py-1 transition-colors duration-150 focus-within:border-[var(--border-focus)]"
          >
            {task.tags.map((tag) => (
              <button
                key={tag}
                type="button"
                aria-label={`Remove tag ${tag}`}
                title={`Remove #${tag}`}
                onClick={(event) => {
                  event.stopPropagation();
                  handleRemoveTag(tag);
                }}
                className="inline-flex h-[22px] cursor-pointer items-center gap-1 rounded-[4px] bg-[var(--accent-collar)] px-1.5 text-[11.5px] font-medium text-[var(--ink-primary)] transition-colors duration-120 hover:bg-[var(--accent-collar-hover)]"
              >
                <span>#{tag}</span>
                <X size={10} strokeWidth={2.2} aria-hidden="true" />
              </button>
            ))}

            {task.tags.length < 12 ? (
              <input
                ref={tagInputRef}
                id="inspector-task-tags"
                type="text"
                placeholder="Add tag"
                value={tagDraft}
                onChange={(event) => {
                  const raw = event.target.value;
                  if (raw.includes(',')) {
                    const parts = raw.split(',');
                    const last = parts.pop() ?? '';
                    commitTags(parts);
                    setTagDraft(last);
                  } else {
                    setTagDraft(raw);
                  }
                }}
                onBlur={() => {
                  if (tagDraft.trim()) {
                    commitTags([tagDraft]);
                  }
                }}
                onKeyDown={(event) => {
                  if (event.key === 'Enter' || event.key === ',') {
                    event.preventDefault();
                    commitTags([tagDraft]);
                  } else if (
                    event.key === 'Backspace' &&
                    tagDraft.length === 0 &&
                    task.tags.length > 0
                  ) {
                    event.preventDefault();
                    handleRemoveTag(task.tags[task.tags.length - 1]);
                  }
                }}
                className="h-[22px] min-w-[72px] flex-1 bg-transparent text-[12.5px] text-[var(--ink-primary)] placeholder:text-[var(--ink-muted)] outline-none"
              />
            ) : null}
          </div>
        </div>
      </div>

      {/* Pinned Footer (h-10) */}
      <div className="flex h-10 shrink-0 items-center justify-between border-t border-[var(--border-subtle)] px-4">
        <button
          type="button"
          onClick={() => onDelete(task)}
          className="-ml-2 inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-[6px] px-2 text-[12.5px] font-medium text-[var(--ink-muted)] transition-colors duration-150 hover:bg-[var(--state-danger-bg)] hover:text-[var(--state-danger)] active:scale-[0.97]"
        >
          <Trash2 size={13} strokeWidth={1.75} aria-hidden="true" />
          <span>Delete task</span>
        </button>
        <span className="font-mono text-[10.5px] text-[var(--ink-muted)]">
          Esc to close
        </span>
      </div>
    </aside>
  );
}
