'use client';

import { useEffect, useRef, useState } from 'react';
import { X } from 'lucide-react';
import { db } from '@/lib/db/dexie';
import { mutateLocal } from '@/lib/db/mutations';
import { SORT_ORDER_GAP } from '@/components/desk/pin-utils';
import { useToast } from '@/lib/hooks/use-toast';
import type { TaskColumnId } from '@/lib/types';

export interface CreateTaskPopoverProps {
  open: boolean;
  initialTitle: string;
  onClose: () => void;
}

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
  const [dueDate, setDueDate] = useState('');
  const [error, setError] = useState<string | null>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      inputRef.current?.focus();
      inputRef.current?.select();
    }, 0);
    const onPointerDown = (event: MouseEvent) => {
      if (
        panelRef.current &&
        event.target instanceof Node &&
        !panelRef.current.contains(event.target)
      ) {
        onClose();
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.stopPropagation();
        onClose();
      }
    };
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('keydown', onKeyDown, true);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown, true);
    };
  }, [onClose]);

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

    let dueAt: number | null = null;
    if (dueDate) {
      const parsed = new Date(`${dueDate}T00:00:00`);
      if (!Number.isNaN(parsed.getTime())) {
        dueAt = parsed.getTime();
      }
    }

    const id = crypto.randomUUID();
    await mutateLocal('tasks', id, (_prev, now) => ({
      id,
      title: cleanTitle,
      description: null,
      columnId: columnId as TaskColumnId,
      sortOrder: maxSort + SORT_ORDER_GAP,
      priority: 'medium',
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
      className="popover fixed top-1/2 left-1/2 z-[var(--z-popover)] w-[min(360px,calc(100vw-32px))] -translate-x-1/2 -translate-y-1/2 rounded-[10px] border border-[var(--border-default)] bg-[var(--bg-elevated)] p-4 shadow-[0_16px_40px_rgba(4,7,13,0.62)]"
    >
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-[14px] font-semibold text-[var(--ink-primary)]">
          Create task
        </h2>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close create task popover"
          className="inline-flex h-6 w-6 items-center justify-center rounded text-[var(--ink-secondary)] hover:bg-[var(--bg-surface)] hover:text-[var(--ink-primary)]"
        >
          <X size={14} strokeWidth={1.75} aria-hidden="true" />
        </button>
      </div>

      <form onSubmit={(e) => void handleSubmit(e)} className="mt-3 space-y-3">
        <div>
          <label className="mb-1 block text-[11px] font-semibold tracking-[0.05em] text-[var(--ink-muted)] uppercase">
            Title
          </label>
          <input
            ref={inputRef}
            type="text"
            value={title}
            onChange={(e) => {
              setTitle(e.target.value);
              if (error) setError(null);
            }}
            placeholder="Task title"
            className="h-8 w-full rounded-[6px] border border-[var(--border-default)] bg-[var(--bg-inset)] px-2.5 text-[13px] text-[var(--ink-primary)] placeholder:text-[var(--ink-muted)] focus:border-[var(--border-focus)] focus:outline-none"
          />
          {error ? (
            <p className="mt-1 text-[11.5px] text-[var(--state-danger)]">{error}</p>
          ) : null}
        </div>

        <div className="grid grid-cols-2 gap-2.5">
          <div>
            <label className="mb-1 block text-[11px] font-semibold tracking-[0.05em] text-[var(--ink-muted)] uppercase">
              Column
            </label>
            <select
              value={columnId}
              onChange={(e) => setColumnId(e.target.value as 'todo' | 'in_progress')}
              className="h-8 w-full rounded-[6px] border border-[var(--border-default)] bg-[var(--bg-inset)] px-2 text-[12.5px] text-[var(--ink-primary)] focus:border-[var(--border-focus)] focus:outline-none"
            >
              <option value="todo" className="bg-[var(--bg-elevated)]">
                To do
              </option>
              <option value="in_progress" className="bg-[var(--bg-elevated)]">
                In progress
              </option>
            </select>
          </div>
          <div>
            <label className="mb-1 block text-[11px] font-semibold tracking-[0.05em] text-[var(--ink-muted)] uppercase">
              Due date
            </label>
            <input
              type="date"
              value={dueDate}
              onChange={(e) => setDueDate(e.target.value)}
              className="tnum h-8 w-full rounded-[6px] border border-[var(--border-default)] bg-[var(--bg-inset)] px-2 font-mono text-[12px] text-[var(--ink-primary)] focus:border-[var(--border-focus)] focus:outline-none"
            />
          </div>
        </div>

        <div className="flex items-center justify-end gap-2 pt-1">
          <button
            type="button"
            onClick={onClose}
            className="h-8 rounded-[6px] border border-[var(--border-subtle)] px-3 text-[12.5px] font-medium text-[var(--ink-secondary)] hover:border-[var(--border-default)] hover:text-[var(--ink-primary)]"
          >
            Cancel
          </button>
          <button
            type="submit"
            className="h-8 rounded-[6px] bg-[var(--accent-lamp)] px-3 text-[12.5px] font-semibold text-[var(--ink-on-lamp)] hover:bg-[var(--accent-lamp-hover)]"
          >
            Create task
          </button>
        </div>
      </form>
    </div>
  );
}
