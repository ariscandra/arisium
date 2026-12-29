'use client';

import { useDroppable } from '@dnd-kit/core';
import {
  SortableContext,
  verticalListSortingStrategy,
} from '@dnd-kit/sortable';
import {
  Archive,
  ArrowUpDown,
  CalendarSync,
  Plus,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  type ColumnSortMode,
} from '@/components/board/board-utils';
import { TaskCard } from '@/components/board/TaskCard';
import {
  AppContextMenu,
  type ContextMenuEntry,
} from '@/components/ui/ContextMenu';
import type { Task, TaskColumnId } from '@/lib/types';

export interface KanbanColumnProps {
  columnId: TaskColumnId;
  label: string;
  tasks: Task[];
  isDropTarget: boolean;
  isQuickAddOpen: boolean;
  focusedTaskId: string | null;
  pulsingTaskId: string | null;
  onOpenQuickAdd: (columnId: TaskColumnId) => void;
  onCloseQuickAdd: () => void;
  onCommitQuickAdd: (columnId: TaskColumnId, title: string) => void;
  onSortColumn: (columnId: TaskColumnId, mode: ColumnSortMode) => void;
  onSyncDatedInColumn: (columnId: TaskColumnId) => void;
  onClearDone: () => void;
  onFocusTask: (taskId: string) => void;
  onOpenDetails: (task: Task, focusDueDate?: boolean) => void;
  onMoveTask: (task: Task, targetColumn: TaskColumnId) => void;
  onPushCalendar: (task: Task) => void;
  onOpenGoogleCalendar: () => void;
  onDuplicateTask: (task: Task) => void;
  onDeleteTask: (task: Task) => void;
}

export function KanbanColumn({
  columnId,
  label,
  tasks,
  isDropTarget,
  isQuickAddOpen,
  focusedTaskId,
  pulsingTaskId,
  onOpenQuickAdd,
  onCloseQuickAdd,
  onCommitQuickAdd,
  onSortColumn,
  onSyncDatedInColumn,
  onClearDone,
  onFocusTask,
  onOpenDetails,
  onMoveTask,
  onPushCalendar,
  onOpenGoogleCalendar,
  onDuplicateTask,
  onDeleteTask,
}: KanbanColumnProps) {
  const { setNodeRef } = useDroppable({
    id: columnId,
    data: {
      type: 'column',
      columnId,
    },
  });

  const [quickTitle, setQuickTitle] = useState('');
  const quickInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (isQuickAddOpen) {
      const id = requestAnimationFrame(() => {
        quickInputRef.current?.focus();
      });
      return () => cancelAnimationFrame(id);
    }
    return undefined;
  }, [isQuickAddOpen]);

  const menuEntries: ContextMenuEntry[] = useMemo(() => {
    const entries: ContextMenuEntry[] = [
      {
        kind: 'item',
        id: 'add-here',
        label: 'Add task here',
        icon: Plus,
        shortcut: 'N',
        onSelect: () => onOpenQuickAdd(columnId),
      },
      {
        kind: 'submenu',
        id: 'sort-column',
        label: 'Sort column',
        icon: ArrowUpDown,
        items: [
          {
            kind: 'item',
            id: 'sort-due',
            label: 'By due date',
            onSelect: () => onSortColumn(columnId, 'due'),
          },
          {
            kind: 'item',
            id: 'sort-priority',
            label: 'By priority',
            onSelect: () => onSortColumn(columnId, 'priority'),
          },
          {
            kind: 'item',
            id: 'sort-manual',
            label: 'Manual order',
            onSelect: () => onSortColumn(columnId, 'manual'),
          },
        ],
      },
      { kind: 'separator', id: 'sep-col-1' },
      {
        kind: 'item',
        id: 'sync-dated',
        label: 'Sync dated tasks',
        icon: CalendarSync,
        onSelect: () => onSyncDatedInColumn(columnId),
      },
    ];

    if (columnId === 'done' && tasks.length > 0) {
      entries.push({
        kind: 'item',
        id: 'archive-done',
        label: 'Archive completed',
        icon: Archive,
        onSelect: onClearDone,
      });
    }

    return entries;
  }, [
    columnId,
    tasks.length,
    onOpenQuickAdd,
    onSortColumn,
    onSyncDatedInColumn,
    onClearDone,
  ]);

  const handleQuickSubmit = () => {
    const trimmed = quickTitle.trim();
    if (!trimmed) return;
    onCommitQuickAdd(columnId, trimmed);
    setQuickTitle('');
    quickInputRef.current?.focus();
  };

  return (
    <AppContextMenu ignoreEditableAndProse entries={menuEntries} className="flex min-w-[82vw] flex-1 snap-start sm:min-w-[300px] lg:min-w-[280px] lg:max-w-[360px]">
      <section
        ref={setNodeRef}
        aria-label={label}
        data-column-id={columnId}
        className={`relative flex max-h-[calc(100dvh-160px)] w-full flex-col overflow-hidden rounded-[10px] border bg-[var(--bg-inset)] transition-colors duration-150 ${
          isDropTarget
            ? 'border-[var(--border-warm)]'
            : 'border-[var(--border-subtle)]'
        }`}
      >
        {/* Subtle 2.5% linen micro-grain matching DESIGN.md §3.3.E */}
        <span
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 opacity-[0.025] mix-blend-overlay"
          style={{ backgroundImage: 'var(--grain-overlay)' }}
        />

        {/* Column Header */}
        <div className="relative z-10 flex h-10 shrink-0 items-center justify-between border-b border-[var(--border-subtle)] px-3.5">
          <div className="flex items-center gap-2">
            <h2 className="text-[11px] leading-[1.2] font-semibold tracking-[0.07em] text-[var(--ink-muted)] uppercase">
              {label}
            </h2>
            <span className="tnum rounded-[4px] bg-[var(--bg-surface)] px-1.5 py-0.5 font-mono text-[11px] leading-[1.15] font-medium text-[var(--ink-secondary)]">
              {tasks.length}
            </span>
          </div>

          <button
            type="button"
            aria-label={`Add task to ${label.toLowerCase()}`}
            title="Add task here"
            onClick={() => onOpenQuickAdd(columnId)}
            className="flex h-6 w-6 cursor-pointer items-center justify-center rounded-[5px] text-[var(--ink-muted)] transition-colors duration-150 hover:bg-[var(--bg-surface)] hover:text-[var(--ink-primary)] active:scale-[0.95]"
          >
            <Plus size={14} strokeWidth={1.85} aria-hidden="true" />
          </button>
        </div>

        {/* Scrollable Task Track */}
        <div
          data-lenis-prevent
          className="relative z-10 flex-1 space-y-2.5 overflow-y-auto px-3 pt-3 pb-[var(--bottom-safe-area)]"
        >
          {isDropTarget && tasks.length > 0 ? (
            <div
              aria-hidden="true"
              className="h-[2px] w-full rounded-full bg-[var(--accent-lamp)]"
            />
          ) : null}

          <SortableContext
            items={tasks.map((task) => task.id)}
            strategy={verticalListSortingStrategy}
          >
            {tasks.map((task) => (
              <TaskCard
                key={task.id}
                task={task}
                isFocused={focusedTaskId === task.id}
                isPulsing={pulsingTaskId === task.id}
                onFocus={onFocusTask}
                onOpenDetails={onOpenDetails}
                onMoveTo={onMoveTask}
                onPushCalendar={onPushCalendar}
                onOpenGoogleCalendar={onOpenGoogleCalendar}
                onDuplicate={onDuplicateTask}
                onDelete={onDeleteTask}
              />
            ))}
          </SortableContext>

          {tasks.length === 0 && !isQuickAddOpen ? (
            <p className="rounded-[7px] border border-dashed border-[var(--border-subtle)] px-3 py-5 text-center text-[13px] text-[var(--ink-muted)]">
              No tasks in this column.
            </p>
          ) : null}

          {isQuickAddOpen ? (
            <form
              onSubmit={(event) => {
                event.preventDefault();
                handleQuickSubmit();
              }}
              className="rounded-[7px] border border-[var(--border-warm)] bg-[var(--bg-surface)] p-2.5"
            >
              <input
                ref={quickInputRef}
                type="text"
                placeholder="Task title. Press Enter to add."
                value={quickTitle}
                onChange={(event) => setQuickTitle(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === 'Escape') {
                    event.preventDefault();
                    setQuickTitle('');
                    onCloseQuickAdd();
                  }
                }}
                onBlur={() => {
                  if (!quickTitle.trim()) {
                    onCloseQuickAdd();
                  }
                }}
                className="w-full bg-transparent text-[14px] text-[var(--ink-primary)] placeholder:text-[var(--ink-muted)] outline-none"
              />
              <div className="mt-2 flex items-center justify-between">
                <span className="font-mono text-[11px] text-[var(--ink-muted)]">
                  Enter to add · Esc to close
                </span>
                <button
                  type="submit"
                  className="h-6 cursor-pointer rounded-[5px] bg-[var(--accent-lamp)] px-2 text-[11.5px] font-semibold text-[var(--ink-on-lamp)] hover:bg-[var(--accent-lamp-hover)] active:scale-[0.97]"
                >
                  Add
                </button>
              </div>
            </form>
          ) : (
            <div className="flex items-center justify-between pt-0.5">
              <button
                type="button"
                onClick={() => onOpenQuickAdd(columnId)}
                className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-[6px] px-2 text-[12.5px] font-medium text-[var(--ink-muted)] transition-colors duration-150 hover:bg-[var(--bg-surface)] hover:text-[var(--ink-primary)] active:scale-[0.97]"
              >
                <Plus size={13.5} strokeWidth={1.85} aria-hidden="true" />
                <span>Add task</span>
              </button>

              {columnId === 'done' && tasks.length > 0 ? (
                <button
                  type="button"
                  onClick={onClearDone}
                  className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-[6px] px-2 text-[12.5px] font-medium text-[var(--ink-secondary)] transition-colors duration-150 hover:bg-[var(--bg-surface)] hover:text-[var(--ink-primary)] active:scale-[0.97]"
                >
                  <span>Clear done</span>
                </button>
              ) : null}
            </div>
          )}
        </div>
      </section>
    </AppContextMenu>
  );
}
