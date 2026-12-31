'use client';

import { useSortable } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import {
  ArrowRightLeft,
  Calendar,
  CalendarCheck,
  CalendarPlus,
  CalendarX2,
  CopyPlus,
  SlidersHorizontal,
  Trash2,
} from 'lucide-react';
import { useMemo, type CSSProperties } from 'react';
import {
  BOARD_COLUMNS,
  formatDueBadge,
} from '@/components/board/board-utils';
import {
  AppContextMenu,
  type ContextMenuEntry,
} from '@/components/ui/ContextMenu';
import type { Task, TaskColumnId } from '@/lib/types';

export interface TaskCardProps {
  task: Task;
  isFocused: boolean;
  isPulsing: boolean;
  isOverlay?: boolean;
  isBoardDragging?: boolean;
  onFocus: (taskId: string) => void;
  onOpenDetails: (task: Task, focusDueDate?: boolean) => void;
  onMoveTo: (task: Task, targetColumn: TaskColumnId) => void;
  onPushCalendar: (task: Task) => void;
  onOpenGoogleCalendar: () => void;
  onDuplicate: (task: Task) => void;
  onDelete: (task: Task) => void;
}

function CalendarStatusGlyph({
  task,
  onPushCalendar,
  onOpenGoogleCalendar,
}: {
  task: Task;
  onPushCalendar: (task: Task) => void;
  onOpenGoogleCalendar: () => void;
}) {
  if (task.dueAt === null) return null;

  if (task.gcalSyncStatus === 'synced' && task.gcalEventId) {
    return (
      <button
        type="button"
        title="In Google Calendar · Click to open"
        aria-label="In Google Calendar, open calendar"
        onClick={(event) => {
          event.stopPropagation();
          onOpenGoogleCalendar();
        }}
        className="flex h-6 w-6 cursor-pointer items-center justify-center rounded-[5px] text-[var(--state-info)] transition-colors duration-150 hover:bg-[var(--state-info-bg)] active:scale-[0.95]"
      >
        <CalendarCheck size={13.5} strokeWidth={1.75} aria-hidden="true" />
      </button>
    );
  }

  if (task.gcalSyncStatus === 'pending') {
    return (
      <span
        title="Syncing to Google Calendar"
        aria-label="Syncing to Google Calendar"
        className="relative flex h-6 w-6 items-center justify-center rounded-[5px] text-[var(--ink-muted)]"
      >
        <Calendar size={13.5} strokeWidth={1.75} aria-hidden="true" />
        <span
          aria-hidden="true"
          className="absolute top-1 right-1 h-1.5 w-1.5 rounded-full bg-[var(--state-warn)]"
        />
      </span>
    );
  }

  if (task.gcalSyncStatus === 'reconnect_needed') {
    return (
      <button
        type="button"
        title="Calendar needs reconnect"
        aria-label="Calendar needs reconnect, retry sync"
        onClick={(event) => {
          event.stopPropagation();
          onPushCalendar(task);
        }}
        className="flex h-6 w-6 cursor-pointer items-center justify-center rounded-[5px] text-[var(--state-warn)] transition-colors duration-150 hover:bg-[var(--state-warn-bg)] active:scale-[0.95]"
      >
        <CalendarX2 size={13.5} strokeWidth={1.75} aria-hidden="true" />
      </button>
    );
  }

  if (task.gcalSyncStatus === 'error') {
    return (
      <button
        type="button"
        title={task.gcalLastError || 'Sync failed · Click to retry'}
        aria-label="Calendar sync failed, click to retry"
        onClick={(event) => {
          event.stopPropagation();
          onPushCalendar(task);
        }}
        className="flex h-6 w-6 cursor-pointer items-center justify-center rounded-[5px] text-[var(--state-danger)] transition-colors duration-150 hover:bg-[var(--state-danger-bg)] active:scale-[0.95]"
      >
        <CalendarX2 size={13.5} strokeWidth={1.75} aria-hidden="true" />
      </button>
    );
  }

  return (
    <button
      type="button"
      title="Push to calendar"
      aria-label="Push task to Google Calendar"
      onClick={(event) => {
        event.stopPropagation();
        onPushCalendar(task);
      }}
      className="flex h-6 w-6 cursor-pointer items-center justify-center rounded-[5px] text-[var(--ink-muted)] transition-colors duration-150 hover:bg-[rgba(255,255,255,0.06)] hover:text-[var(--ink-primary)] active:scale-[0.95]"
    >
      <CalendarPlus size={13.5} strokeWidth={1.75} aria-hidden="true" />
    </button>
  );
}

const PRIORITY_META: Readonly<
  Record<
    Task['priority'],
    {
      label: string;
      railClass: string;
      washClass: string;
      pillClass: string;
      dotClass: string;
    }
  >
> = {
  high: {
    label: 'High',
    railClass: 'border-l-[3px] border-l-[var(--state-danger)]',
    washClass:
      'bg-[linear-gradient(90deg,rgba(238,123,123,0.09)_0%,transparent_34%),var(--bg-desk)]',
    pillClass:
      'border-[rgba(238,123,123,0.42)] bg-[var(--state-danger-bg)] text-[var(--state-danger)]',
    dotClass: 'bg-[var(--state-danger)]',
  },
  medium: {
    label: 'Medium',
    railClass: 'border-l-[3px] border-l-[var(--accent-lamp)]',
    washClass:
      'bg-[linear-gradient(90deg,rgba(242,184,102,0.06)_0%,transparent_30%),var(--bg-desk)]',
    pillClass:
      'border-[rgba(242,184,102,0.34)] bg-[var(--accent-lamp-soft)] text-[var(--accent-lamp)]',
    dotClass: 'bg-[var(--accent-lamp)]',
  },
  low: {
    label: 'Low',
    railClass: 'border-l-[3px] border-l-[rgba(142,149,168,0.46)]',
    washClass: 'bg-[var(--bg-desk)]',
    pillClass:
      'border-[var(--border-subtle)] bg-[var(--bg-inset)] text-[var(--ink-muted)]',
    dotClass: 'bg-[#8E95A8]',
  },
};

function TaskCardBody({
  task,
  isFocused,
  isPulsing,
  isOverlay,
  onPushCalendar,
  onOpenGoogleCalendar,
}: {
  task: Task;
  isFocused: boolean;
  isPulsing: boolean;
  isOverlay?: boolean;
  onPushCalendar: (task: Task) => void;
  onOpenGoogleCalendar: () => void;
}) {
  const isDone = task.columnId === 'done';
  const priorityMeta = PRIORITY_META[task.priority] ?? PRIORITY_META.medium;
  const dueBadge =
    task.dueAt !== null ? formatDueBadge(task.dueAt, task.isAllDay) : null;

  const dueColorClass =
    dueBadge?.tone === 'overdue' && !isDone
      ? 'text-[var(--state-danger)]'
      : dueBadge?.tone === 'soon' && !isDone
        ? 'text-[var(--state-warn)]'
        : 'text-[var(--ink-secondary)]';

  const displayTitle = isDone
    ? task.title.startsWith('✓ ')
      ? task.title
      : `✓ ${task.title}`
    : task.title;

  return (
    <div
      className={`kanban-card-surface relative rounded-[7px] border px-[14px] pt-[15px] pb-[12px] ${
        isDone
          ? 'border-l-[3px] border-l-[rgba(116,201,146,0.38)] bg-[var(--bg-desk)]'
          : `${priorityMeta.railClass} ${priorityMeta.washClass}`
      } ${
        isOverlay
          ? ''
          : isPulsing
            ? 'border-[var(--border-warm)] ring-2 ring-[rgba(242,184,102,0.35)]'
            : isFocused
              ? 'border-[var(--border-warm)]'
              : ''
      }`}
    >
      <div className="kanban-card-content">
        {/* Brushed brass pin dot centered 4px from top edge */}
        <span
          aria-hidden="true"
          className="pointer-events-none absolute top-[4px] left-1/2 h-[6px] w-[6px] -translate-x-1/2 rounded-full bg-[var(--accent-lamp-deep)] shadow-[inset_0_1px_0_rgba(255,248,240,0.45),0_1px_2px_rgba(0,0,0,0.45)]"
        />

        <p
          title={task.title}
          className={`line-clamp-3 text-[14.5px] leading-[1.45] font-medium ${
            isDone
              ? 'text-[var(--ink-muted)] line-through decoration-[var(--ink-muted)]'
              : 'text-[var(--ink-primary)]'
          }`}
        >
          {displayTitle}
        </p>

        <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2">
          <div className="flex min-w-0 flex-wrap items-center gap-1.5">
            <span
              className={`inline-flex items-center gap-1.5 rounded-[4px] border px-1.5 py-0.5 font-mono text-[10.5px] leading-[1.2] font-medium ${
                isDone
                  ? 'border-[var(--border-subtle)] bg-[var(--bg-inset)] text-[var(--ink-muted)] opacity-75'
                  : priorityMeta.pillClass
              }`}
            >
              <span
                aria-hidden="true"
                className={`h-[5px] w-[5px] shrink-0 rounded-full ${
                  isDone ? 'bg-[var(--ink-muted)]' : priorityMeta.dotClass
                }`}
              />
              <span>{priorityMeta.label}</span>
            </span>

            {task.tags.slice(0, 3).map((tag) => (
              <span
                key={tag}
                className="max-w-[120px] truncate rounded-[4px] bg-[var(--accent-collar)] px-1.5 py-0.5 text-[11px] leading-[1.2] font-medium text-[var(--ink-primary)]"
              >
                #{tag}
              </span>
            ))}
          </div>

          {dueBadge ? (
            <div className="ml-auto flex shrink-0 items-center gap-1">
              <span
                className={`tnum font-mono text-[11.5px] leading-[1.25] ${dueColorClass}`}
              >
                {dueBadge.label}
              </span>
              <CalendarStatusGlyph
                task={task}
                onPushCalendar={onPushCalendar}
                onOpenGoogleCalendar={onOpenGoogleCalendar}
              />
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
}

export function TaskCardOverlay({
  task,
  width,
}: {
  task: Task;
  width?: number | null;
}) {
  return (
    <div
      data-column-tone={task.columnId}
      style={width ? { width: `${Math.round(width)}px` } : undefined}
      className={`kanban-card kanban-card-overlay pointer-events-none select-none ${
        width ? '' : 'w-[280px] sm:w-[300px]'
      }`}
    >
      <TaskCardBody
        task={task}
        isFocused
        isPulsing={false}
        isOverlay
        onPushCalendar={() => {}}
        onOpenGoogleCalendar={() => {}}
      />
    </div>
  );
}

export function TaskCard({
  task,
  isFocused,
  isPulsing,
  isBoardDragging = false,
  onFocus,
  onOpenDetails,
  onMoveTo,
  onPushCalendar,
  onOpenGoogleCalendar,
  onDuplicate,
  onDelete,
}: TaskCardProps) {
  const {
    attributes,
    listeners,
    setNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({
    id: task.id,
    data: {
      type: 'task',
      columnId: task.columnId,
    },
    transition: {
      duration: 200,
      easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
    },
  });

  const style = {
    transform: CSS.Transform.toString(transform),
    transition,
    '--reveal-radius': '7px',
  } as CSSProperties;

  const menuEntries: ContextMenuEntry[] = useMemo(() => {
    const calendarItem: ContextMenuEntry =
      task.gcalSyncStatus === 'synced' && task.gcalEventId
        ? {
            kind: 'item',
            id: 'open-gcal',
            label: 'Open in Google Calendar',
            icon: CalendarCheck,
            onSelect: () => onOpenGoogleCalendar(),
          }
        : task.gcalSyncStatus === 'error' ||
            task.gcalSyncStatus === 'reconnect_needed'
          ? {
              kind: 'item',
              id: 'retry-gcal',
              label: 'Retry calendar sync',
              icon: CalendarX2,
              onSelect: () => onPushCalendar(task),
            }
          : {
              kind: 'item',
              id: 'push-gcal',
              label: 'Push to calendar',
              icon: CalendarPlus,
              onSelect: () => {
                if (task.dueAt === null) {
                  onOpenDetails(task, true);
                } else {
                  onPushCalendar(task);
                }
              },
            };

    return [
      {
        kind: 'item',
        id: 'open-details',
        label: 'Open details',
        icon: SlidersHorizontal,
        shortcut: 'Enter',
        onSelect: () => onOpenDetails(task, false),
      },
      {
        kind: 'submenu',
        id: 'move-to',
        label: 'Move to',
        icon: ArrowRightLeft,
        items: BOARD_COLUMNS.map((col) => ({
          kind: 'item' as const,
          id: `move-${col.id}`,
          label: col.titleCase,
          checked: task.columnId === col.id,
          onSelect: () => onMoveTo(task, col.id),
        })),
      },
      { kind: 'separator', id: 'sep-1' },
      {
        kind: 'item',
        id: 'set-due',
        label: 'Set due date',
        icon: Calendar,
        shortcut: 'D',
        onSelect: () => onOpenDetails(task, true),
      },
      calendarItem,
      {
        kind: 'item',
        id: 'duplicate',
        label: 'Duplicate task',
        icon: CopyPlus,
        onSelect: () => onDuplicate(task),
      },
      { kind: 'separator', id: 'sep-2' },
      {
        kind: 'item',
        id: 'delete',
        label: 'Delete',
        icon: Trash2,
        shortcut: 'Del',
        danger: true,
        onSelect: () => onDelete(task),
      },
    ];
  }, [
    task,
    onOpenDetails,
    onMoveTo,
    onPushCalendar,
    onOpenGoogleCalendar,
    onDuplicate,
    onDelete,
  ]);

  return (
    <AppContextMenu isCard entries={menuEntries}>
      <article
        ref={setNodeRef}
        id={`task-card-${task.id}`}
        style={style}
        data-task-card="true"
        data-column-tone={task.columnId}
        data-reveal-card
        data-reveal-dragging={isDragging ? 'true' : undefined}
        aria-label={task.title}
        onFocus={() => onFocus(task.id)}
        onMouseEnter={() => {
          if (!isBoardDragging) onFocus(task.id);
        }}
        onClick={() => {
          onFocus(task.id);
          onOpenDetails(task, false);
        }}
        onKeyDown={(event) => {
          if (event.key === 'Enter' && event.target === event.currentTarget) {
            event.preventDefault();
            onOpenDetails(task, false);
          }
        }}
        className={`kanban-card reveal-card touch-none rounded-[7px] select-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--border-focus)] ${
          isDragging ? 'is-placeholder' : ''
        }`}
        {...attributes}
        {...listeners}
      >
        <TaskCardBody
          task={task}
          isFocused={isFocused}
          isPulsing={isPulsing}
          onPushCalendar={onPushCalendar}
          onOpenGoogleCalendar={onOpenGoogleCalendar}
        />
      </article>
    </AppContextMenu>
  );
}
