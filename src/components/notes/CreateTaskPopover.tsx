'use client';

import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { X } from 'lucide-react';
import {
  PRIORITY_OPTIONS,
  buildDueTimestamp,
} from '@/components/board/board-utils';
import { SORT_ORDER_GAP } from '@/components/desk/pin-utils';
import { DatePickerPopover } from '@/components/ui/DatePickerPopover';
import { db } from '@/lib/db/dexie';
import { mutateLocal } from '@/lib/db/mutations';
import { useToast } from '@/lib/hooks/use-toast';
import type { TaskColumnId, TaskPriority } from '@/lib/types';

export interface CreateTaskPopoverProps {
  open: boolean;
  initialTitle: string;
  onClose: () => void;
}

const COLUMN_OPTIONS: ReadonlyArray<{
  id: 'todo' | 'in_progress';
  label: string;
  dot: string;
}> = [
  { id: 'todo', label: 'To do', dot: '#8E95A8' },
  { id: 'in_progress', label: 'In progress', dot: '#F2B866' },
];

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

export function CreateTaskPopover(props: CreateTaskPopoverProps) {
  if (!props.open) return null;
  return <CreateTaskPopoverInner key={props.initialTitle} {...props} />;
}

function CreateTaskPopoverInner({
  initialTitle,
  onClose,
}: CreateTaskPopoverProps) {
  const { toast } = useToast();
  const [title, setTitle] = useState(() => initialTitle.trim().slice(0, 140));
  const [columnId, setColumnId] = useState<'todo' | 'in_progress'>('todo');
  const [priority, setPriority] = useState<TaskPriority>('medium');
  const [dueDate, setDueDate] = useState('');
  const [error, setError] = useState<string | null>(null);

  const panelRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const columnRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const priorityRefs = useRef<Array<HTMLButtonElement | null>>([]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      inputRef.current?.focus();
      inputRef.current?.select();
    }, 0);
    const onPointerDown = (event: MouseEvent) => {
      if (
        event.target instanceof Element &&
        event.target.closest('[data-date-picker-popup="true"]')
      ) {
        return;
      }
      if (
        panelRef.current &&
        event.target instanceof Node &&
        !panelRef.current.contains(event.target)
      ) {
        onClose();
      }
    };
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      if (event.defaultPrevented) return;
      if (
        event.target instanceof Element &&
        event.target.closest('[data-date-picker-popup="true"]')
      ) {
        return;
      }
      event.stopPropagation();
      onClose();
    };
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('keydown', onKeyDown, false);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown, false);
    };
  }, [onClose]);

  const handleColumnKeyDown = (
    event: KeyboardEvent<HTMLButtonElement>,
    index: number,
  ) => {
    let nextIndex = -1;
    if (event.key === 'ArrowRight' || event.key === 'ArrowLeft') {
      nextIndex = (index + 1) % COLUMN_OPTIONS.length;
    } else if (event.key === 'Home') {
      nextIndex = 0;
    } else if (event.key === 'End') {
      nextIndex = COLUMN_OPTIONS.length - 1;
    }
    if (nextIndex === -1) return;
    event.preventDefault();
    setColumnId(COLUMN_OPTIONS[nextIndex].id);
    columnRefs.current[nextIndex]?.focus();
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
    setPriority(PRIORITY_OPTIONS[nextIndex].id);
    priorityRefs.current[nextIndex]?.focus();
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanTitle = title.trim();
    if (!cleanTitle) {
      setError('Enter a task title.');
      return;
    }

    const colTasks = await db.tasks
      .where('[columnId+sortOrder]')
      .between([columnId, -Infinity], [columnId, Infinity])
      .filter((t) => t.deletedAt === null)
      .toArray();
    const maxSort = colTasks.reduce((acc, t) => Math.max(acc, t.sortOrder), 0);

    const dueAt = dueDate ? buildDueTimestamp(dueDate, true, '09:00') : null;

    const id = crypto.randomUUID();
    await mutateLocal('tasks', id, (_prev, now) => ({
      id,
      title: cleanTitle,
      description: null,
      columnId: columnId as TaskColumnId,
      sortOrder: maxSort + SORT_ORDER_GAP,
      priority,
      tags: [],
      dueAt,
      isAllDay: true,
      syncToCalendar: false,
      gcalEventId: null,
      gcalSyncStatus: 'none',
      gcalLastError: null,
      completedAt: null,
      createdAt: now,
      updatedAt: now,
      deletedAt: null,
    }));

    onClose();
    toast({
      message: `Added task "${cleanTitle}".`,
      tone: 'default',
      actionLabel: 'Open board',
      actionHref: `/board?focus=${encodeURIComponent(id)}`,
      durationMs: 5000,
    });
  };

  return (
    <div
      ref={panelRef}
      role="dialog"
      aria-label="Create task from note"
      className="popover fixed top-1/2 left-1/2 z-[var(--z-popover)] w-[min(360px,calc(100vw-32px))] -translate-x-1/2 -translate-y-1/2 rounded-[10px] border border-[var(--border-default)] bg-[var(--bg-glass-elevated)] p-4 shadow-[0_16px_40px_rgba(0,0,0,0.72)] backdrop-blur-xl"
    >
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-[14px] font-semibold text-[var(--ink-primary)]">
          Create task
        </h2>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close create task popover"
          className="inline-flex h-6 w-6 cursor-pointer items-center justify-center rounded text-[var(--ink-secondary)] hover:bg-[var(--bg-surface)] hover:text-[var(--ink-primary)]"
        >
          <X size={14} strokeWidth={1.75} aria-hidden="true" />
        </button>
      </div>

      <form onSubmit={(e) => void handleSubmit(e)} className="mt-3 space-y-3">
        <div>
          <label
            htmlFor="create-task-title"
            className="mb-1 block font-pixel text-[10px] tracking-[0.06em] text-[var(--ink-muted)] uppercase"
          >
            Title
          </label>
          <input
            ref={inputRef}
            id="create-task-title"
            type="text"
            value={title}
            onChange={(e) => {
              setTitle(e.target.value);
              if (error) setError(null);
            }}
            placeholder="Task title"
            className="h-8 w-full rounded-[7px] border border-[var(--border-default)] bg-[var(--bg-inset)] px-2.5 text-[13px] text-[var(--ink-primary)] placeholder:text-[var(--ink-muted)] focus:border-[var(--border-focus)] focus:outline-none"
          />
          {error ? (
            <p className="mt-1 text-[11.5px] text-[var(--state-danger)]">
              {error}
            </p>
          ) : null}
        </div>

        <div>
          <span className="mb-1 block font-pixel text-[10px] tracking-[0.06em] text-[var(--ink-muted)] uppercase">
            Column
          </span>
          <div
            role="radiogroup"
            aria-label="Task column"
            className="grid h-8 grid-cols-2 gap-0.5 rounded-[7px] border border-[var(--border-subtle)] bg-[var(--bg-inset)] p-0.5"
          >
            {COLUMN_OPTIONS.map((col, index) => {
              const active = columnId === col.id;
              return (
                <button
                  key={col.id}
                  ref={(node) => {
                    columnRefs.current[index] = node;
                  }}
                  type="button"
                  role="radio"
                  aria-checked={active}
                  tabIndex={active ? 0 : -1}
                  onClick={() => setColumnId(col.id)}
                  onKeyDown={(event) => handleColumnKeyDown(event, index)}
                  className={`inline-flex h-[26px] cursor-pointer items-center justify-center gap-1.5 rounded-[5px] border px-2 text-[12px] font-medium transition-colors duration-120 ${
                    active
                      ? 'border-[var(--border-default)] bg-[var(--bg-surface)] text-[var(--ink-primary)]'
                      : 'border-transparent text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]'
                  }`}
                >
                  <span
                    aria-hidden="true"
                    style={{ backgroundColor: col.dot }}
                    className={`h-1.5 w-1.5 shrink-0 rounded-full ${
                      active ? 'opacity-100' : 'opacity-60'
                    }`}
                  />
                  <span>{col.label}</span>
                </button>
              );
            })}
          </div>
        </div>

        <div>
          <span className="mb-1 block font-pixel text-[10px] tracking-[0.06em] text-[var(--ink-muted)] uppercase">
            Priority
          </span>
          <div
            role="radiogroup"
            aria-label="Task priority"
            className="grid h-8 grid-cols-3 gap-0.5 rounded-[7px] border border-[var(--border-subtle)] bg-[var(--bg-inset)] p-0.5"
          >
            {PRIORITY_OPTIONS.map((opt, index) => {
              const active = priority === opt.id;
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
                  onClick={() => setPriority(opt.id)}
                  onKeyDown={(event) => handlePriorityKeyDown(event, index)}
                  className={`inline-flex h-[26px] cursor-pointer items-center justify-center gap-1.5 rounded-[5px] border px-2 text-[12px] font-medium transition-colors duration-120 ${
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

        <div>
          <span className="mb-1 block font-pixel text-[10px] tracking-[0.06em] text-[var(--ink-muted)] uppercase">
            Due date
          </span>
          <div className="flex">
            <DatePickerPopover
              id="create-task-due"
              value={dueDate}
              onChange={setDueDate}
              ariaLabel="Due date"
            />
          </div>
        </div>

        <div className="flex items-center justify-end gap-2 pt-1">
          <button
            type="button"
            onClick={onClose}
            className="h-8 cursor-pointer rounded-[6px] border border-[var(--border-subtle)] px-3 text-[12.5px] font-medium text-[var(--ink-secondary)] hover:border-[var(--border-default)] hover:text-[var(--ink-primary)] active:scale-[0.97]"
          >
            Cancel
          </button>
          <button
            type="submit"
            className="h-8 cursor-pointer rounded-[6px] bg-[var(--accent-lamp)] px-3 text-[12.5px] font-semibold text-[var(--ink-on-lamp)] hover:bg-[var(--accent-lamp-hover)] active:scale-[0.97]"
          >
            Create task
          </button>
        </div>
      </form>
    </div>
  );
}
