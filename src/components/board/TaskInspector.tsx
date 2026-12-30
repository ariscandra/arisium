'use client';

import {
  CalendarCheck,
  ExternalLink,
  Plus,
  Trash2,
  X,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import {
  BOARD_COLUMNS,
  PRIORITY_OPTIONS,
  buildDueTimestamp,
  toLocalDateInputValue,
  toLocalTimeInputValue,
} from '@/components/board/board-utils';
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

export function TaskInspector({
  task,
  focusDueDate,
  onClose,
  onUpdate,
  onPushCalendar,
  onOpenGoogleCalendar,
  onDelete,
}: TaskInspectorProps) {
  const dueDateInputRef = useRef<HTMLInputElement | null>(null);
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

  useEffect(() => {
    if (!task) return;
    if (focusDueDate) {
      const id = requestAnimationFrame(() => {
        dueDateInputRef.current?.focus();
      });
      return () => cancelAnimationFrame(id);
    }
    return undefined;
  }, [task, focusDueDate]);

  if (!task) return null;

  const commitTitle = () => {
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
  };

  const commitDescription = () => {
    const next = descDraft.trim() ? descDraft : null;
    if (next !== task.description) {
      onUpdate(
        task,
        { description: next },
        { syncCalendar: task.syncToCalendar && task.dueAt !== null },
      );
    }
  };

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

  const handleAddTag = () => {
    const clean = tagDraft.trim().replace(/^#+/, '').toLowerCase();
    if (!clean) return;
    if (!task.tags.includes(clean)) {
      onUpdate(task, { tags: [...task.tags, clean].slice(0, 12) });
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

  const syncStatusLabel = (() => {
    if (task.dueAt === null) {
      return 'Add a due date to push this task to Google Calendar.';
    }
    if (task.gcalSyncStatus === 'synced' && task.gcalEventId) {
      return 'In Google Calendar';
    }
    if (task.gcalSyncStatus === 'pending') {
      return 'Syncing to Google Calendar';
    }
    if (task.gcalSyncStatus === 'reconnect_needed') {
      return 'Calendar needs reconnect';
    }
    if (task.gcalSyncStatus === 'error') {
      return task.gcalLastError || 'Could not reach Google Calendar.';
    }
    return task.syncToCalendar ? 'Ready to push' : 'Local only';
  })();

  return (
    <aside
      role="dialog"
      aria-label="Task details"
      aria-modal="false"
      data-lenis-prevent
      className="task-inspector fixed top-[calc(var(--utility-height)+8px)] right-2 bottom-[8px] z-[var(--z-chat-drawer)] flex w-[min(360px,calc(100vw-16px))] flex-col overflow-hidden rounded-[12px] border border-[var(--border-default)] bg-[var(--bg-glass-elevated)] shadow-[0_18px_44px_rgba(0,0,0,0.72)] backdrop-blur-[20px] transition-[opacity,transform] duration-[220ms] ease-[var(--ease-drawer)]"
    >
      <div className="flex h-11 shrink-0 items-center justify-between border-b border-[var(--border-subtle)] px-4">
        <span className="text-[11px] font-semibold tracking-[0.07em] text-[var(--ink-muted)] uppercase">
          Task details
        </span>
        <button
          type="button"
          aria-label="Close task details"
          onClick={onClose}
          className="flex h-7 w-7 cursor-pointer items-center justify-center rounded-[6px] text-[var(--ink-secondary)] transition-colors duration-150 hover:bg-[rgba(255,255,255,0.06)] hover:text-[var(--ink-primary)] active:scale-[0.97]"
        >
          <X size={15} strokeWidth={1.75} aria-hidden="true" />
        </button>
      </div>

      <div
        data-lenis-prevent
        className="flex-1 space-y-5 overflow-y-auto px-4 pt-4 pb-[var(--bottom-safe-area)]"
      >
        {/* Title */}
        <div className="space-y-1.5">
          <label
            htmlFor="inspector-task-title"
            className="text-[11px] font-semibold tracking-[0.07em] text-[var(--ink-muted)] uppercase"
          >
            Title
          </label>
          <input
            id="inspector-task-title"
            type="text"
            value={titleDraft}
            onChange={(event) => setTitleDraft(event.target.value)}
            onBlur={commitTitle}
            onKeyDown={(event) => {
              if (event.key === 'Enter') {
                event.currentTarget.blur();
              }
            }}
            className="w-full rounded-[7px] border border-[var(--border-default)] bg-[var(--bg-inset)] px-3 py-2 text-[14.5px] font-medium text-[var(--ink-primary)] outline-none transition-colors duration-150 focus:border-[var(--border-focus)]"
          />
        </div>

        {/* Column & Priority */}
        <div className="grid grid-cols-2 gap-3">
          <div className="space-y-1.5">
            <label
              htmlFor="inspector-task-column"
              className="text-[11px] font-semibold tracking-[0.07em] text-[var(--ink-muted)] uppercase"
            >
              Column
            </label>
            <select
              id="inspector-task-column"
              value={task.columnId}
              onChange={(event) => {
                const nextCol = event.target.value as TaskColumnId;
                onUpdate(
                  task,
                  { columnId: nextCol },
                  { syncCalendar: task.syncToCalendar && task.dueAt !== null },
                );
              }}
              className="h-9 w-full cursor-pointer rounded-[7px] border border-[var(--border-default)] bg-[var(--bg-inset)] px-2.5 text-[13px] font-medium text-[var(--ink-primary)] outline-none transition-colors duration-150 focus:border-[var(--border-focus)]"
            >
              {BOARD_COLUMNS.map((col) => (
                <option key={col.id} value={col.id}>
                  {col.titleCase}
                </option>
              ))}
            </select>
          </div>

          <div className="space-y-1.5">
            <label
              htmlFor="inspector-task-priority"
              className="text-[11px] font-semibold tracking-[0.07em] text-[var(--ink-muted)] uppercase"
            >
              Priority
            </label>
            <select
              id="inspector-task-priority"
              value={task.priority}
              onChange={(event) =>
                onUpdate(task, {
                  priority: event.target.value as TaskPriority,
                })
              }
              className="h-9 w-full cursor-pointer rounded-[7px] border border-[var(--border-default)] bg-[var(--bg-inset)] px-2.5 text-[13px] font-medium text-[var(--ink-primary)] outline-none transition-colors duration-150 focus:border-[var(--border-focus)]"
            >
              {PRIORITY_OPTIONS.map((opt) => (
                <option key={opt.id} value={opt.id}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>
        </div>

        {/* Due Date & Time */}
        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <label
              htmlFor="inspector-task-due"
              className="text-[11px] font-semibold tracking-[0.07em] text-[var(--ink-muted)] uppercase"
            >
              Due date
            </label>
            {dateStr ? (
              <button
                type="button"
                onClick={() => handleDateChange('')}
                className="cursor-pointer text-[11.5px] font-medium text-[var(--ink-muted)] hover:text-[var(--ink-primary)]"
              >
                Clear date
              </button>
            ) : null}
          </div>

          <input
            ref={dueDateInputRef}
            id="inspector-task-due"
            type="date"
            value={dateStr}
            onChange={(event) => handleDateChange(event.target.value)}
            className="tnum h-9 w-full rounded-[7px] border border-[var(--border-default)] bg-[var(--bg-inset)] px-3 font-mono text-[12.5px] text-[var(--ink-primary)] outline-none transition-colors duration-150 focus:border-[var(--border-focus)]"
          />

          <div className="flex items-center justify-between gap-3">
            <label className="flex cursor-pointer items-center gap-2 text-[13px] text-[var(--ink-secondary)]">
              <input
                type="checkbox"
                checked={task.isAllDay}
                onChange={(event) => handleAllDayToggle(event.target.checked)}
                className="h-3.5 w-3.5 accent-[var(--accent-lamp)]"
              />
              <span>All day</span>
            </label>

            {!task.isAllDay ? (
              <input
                type="time"
                aria-label="Due time"
                value={timeStr}
                onChange={(event) => handleTimeChange(event.target.value)}
                className="tnum h-8 rounded-[6px] border border-[var(--border-default)] bg-[var(--bg-inset)] px-2 font-mono text-[12px] text-[var(--ink-primary)] outline-none focus:border-[var(--border-focus)]"
              />
            ) : null}
          </div>
        </div>

        {/* Google Calendar Sync */}
        <div className="space-y-2.5 rounded-[8px] border border-[var(--border-subtle)] bg-[var(--bg-inset)] p-3">
          <div className="flex items-center justify-between gap-2">
            <label className="flex cursor-pointer items-center gap-2 text-[13px] font-medium text-[var(--ink-primary)]">
              <input
                type="checkbox"
                checked={task.syncToCalendar}
                onChange={(event) => handleCalendarToggle(event.target.checked)}
                className="h-3.5 w-3.5 accent-[var(--accent-lamp)]"
              />
              <span>Push to Google Calendar</span>
            </label>
          </div>

          <p className="text-[12px] leading-[1.4] text-[var(--ink-secondary)]">
            {syncStatusLabel}
          </p>

          <div className="flex flex-wrap items-center gap-2">
            {task.dueAt !== null &&
            task.gcalSyncStatus === 'synced' &&
            task.gcalEventId ? (
              <button
                type="button"
                onClick={onOpenGoogleCalendar}
                className="inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-[6px] border border-[var(--border-default)] bg-[var(--bg-surface)] px-2.5 text-[12px] font-medium text-[var(--state-info)] transition-colors duration-150 hover:border-[var(--state-info)] active:scale-[0.97]"
              >
                <CalendarCheck size={13} strokeWidth={1.75} aria-hidden="true" />
                <span>Open in Google Calendar</span>
                <ExternalLink size={11} strokeWidth={1.75} aria-hidden="true" />
              </button>
            ) : null}

            {task.dueAt !== null && task.gcalSyncStatus !== 'synced' ? (
              <button
                type="button"
                onClick={() => onPushCalendar(task)}
                className="inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-[6px] border border-[var(--border-default)] bg-[var(--bg-surface)] px-2.5 text-[12px] font-medium text-[var(--ink-primary)] transition-colors duration-150 hover:border-[var(--border-warm)] active:scale-[0.97]"
              >
                <span>
                  {task.gcalSyncStatus === 'error' ||
                  task.gcalSyncStatus === 'reconnect_needed'
                    ? 'Retry calendar sync'
                    : 'Push to calendar'}
                </span>
              </button>
            ) : null}
          </div>
        </div>

        {/* Description */}
        <div className="space-y-1.5">
          <label
            htmlFor="inspector-task-desc"
            className="text-[11px] font-semibold tracking-[0.07em] text-[var(--ink-muted)] uppercase"
          >
            Notes
          </label>
          <textarea
            id="inspector-task-desc"
            rows={4}
            placeholder="Add context, links, or checklist notes."
            value={descDraft}
            onChange={(event) => setDescDraft(event.target.value)}
            onBlur={commitDescription}
            data-lenis-prevent
            className="w-full resize-y rounded-[7px] border border-[var(--border-default)] bg-[var(--bg-inset)] px-3 py-2 text-[13.5px] leading-[1.5] text-[var(--ink-primary)] placeholder:text-[var(--ink-muted)] outline-none transition-colors duration-150 focus:border-[var(--border-focus)]"
          />
        </div>

        {/* Tags */}
        <div className="space-y-2">
          <span className="block text-[11px] font-semibold tracking-[0.07em] text-[var(--ink-muted)] uppercase">
            Tags
          </span>

          {task.tags.length > 0 ? (
            <div className="flex flex-wrap gap-1.5">
              {task.tags.map((tag) => (
                <button
                  key={tag}
                  type="button"
                  title={`Remove #${tag}`}
                  onClick={() => handleRemoveTag(tag)}
                  className="inline-flex cursor-pointer items-center gap-1 rounded-[4px] bg-[var(--accent-collar)] px-2 py-0.5 text-[11.5px] font-medium text-[var(--ink-primary)] transition-colors duration-150 hover:bg-[var(--accent-collar-hover)]"
                >
                  <span>#{tag}</span>
                  <X size={11} strokeWidth={2} aria-hidden="true" />
                </button>
              ))}
            </div>
          ) : null}

          <form
            className="flex items-center gap-1.5"
            onSubmit={(event) => {
              event.preventDefault();
              handleAddTag();
            }}
          >
            <input
              type="text"
              placeholder="Add tag"
              value={tagDraft}
              onChange={(event) => setTagDraft(event.target.value)}
              className="h-8 flex-1 rounded-[6px] border border-[var(--border-default)] bg-[var(--bg-inset)] px-2.5 text-[12.5px] text-[var(--ink-primary)] placeholder:text-[var(--ink-muted)] outline-none focus:border-[var(--border-focus)]"
            />
            <button
              type="submit"
              className="inline-flex h-8 cursor-pointer items-center gap-1 rounded-[6px] border border-[var(--border-default)] bg-[var(--bg-elevated)] px-2.5 text-[12px] font-medium text-[var(--ink-primary)] transition-colors duration-150 hover:border-[var(--border-warm)] active:scale-[0.97]"
            >
              <Plus size={13} strokeWidth={2} aria-hidden="true" />
              <span>Add</span>
            </button>
          </form>
        </div>

        {/* Delete */}
        <div className="border-t border-[var(--border-subtle)] pt-4">
          <button
            type="button"
            onClick={() => onDelete(task)}
            className="inline-flex h-8 w-full cursor-pointer items-center justify-center gap-1.5 rounded-[7px] border border-[var(--border-subtle)] bg-transparent text-[13px] font-medium text-[var(--state-danger)] transition-colors duration-150 hover:bg-[var(--state-danger-bg)] active:scale-[0.97]"
          >
            <Trash2 size={14} strokeWidth={1.75} aria-hidden="true" />
            <span>Delete task</span>
          </button>
        </div>
      </div>
    </aside>
  );
}
