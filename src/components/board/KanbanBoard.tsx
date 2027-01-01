'use client';

import {
  DndContext,
  DragOverlay,
  KeyboardSensor,
  PointerSensor,
  closestCorners,
  defaultDropAnimationSideEffects,
  useSensor,
  useSensors,
  type DragEndEvent,
  type DragOverEvent,
  type DragStartEvent,
  type DropAnimation,
} from '@dnd-kit/core';
import { sortableKeyboardCoordinates } from '@dnd-kit/sortable';
import { useLiveQuery } from 'dexie-react-hooks';
import {
  Fish,
  MessageSquare,
  Plus,
  Search,
  Settings,
} from 'lucide-react';
import { useRouter, useSearchParams } from 'next/navigation';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { CalendarReconnectBanner } from '@/components/board/CalendarReconnectBanner';
import { KanbanColumn } from '@/components/board/KanbanColumn';
import { TaskCardOverlay } from '@/components/board/TaskCard';
import { TaskInspector } from '@/components/board/TaskInspector';
import {
  BOARD_COLUMNS,
  buildSortColumnUpdates,
  computeColumnInsertUpdates,
  isTaskDueSoonOrOverdue,
  replayCalendarTasks,
  syncTaskWithCalendar,
  type ColumnSortMode,
} from '@/components/board/board-utils';
import { SORT_ORDER_GAP } from '@/components/desk/pin-utils';
import { useWorkspaceOverlays } from '@/components/shell/WorkspaceOverlayContext';
import {
  AppContextMenu,
  type ContextMenuEntry,
} from '@/components/ui/ContextMenu';
import { invalidateRevealGridCache } from '@/components/ui/RevealGrid';
import { db } from '@/lib/db/dexie';
import {
  mutateLocal,
  mutateLocalBatch,
  restoreLocal,
  softDeleteLocal,
  type AnyBatchMutationItem,
} from '@/lib/db/mutations';
import { formatShortcut, useHotkey, useIsMac } from '@/lib/hooks/use-hotkey';
import { useToast } from '@/lib/hooks/use-toast';
import { workspaceBus } from '@/lib/mochi/events';
import type { Task, TaskColumnId } from '@/lib/types';

type BoardFilter = 'all' | 'due' | 'unsynced';

const FILTER_PILLS: Array<{ id: BoardFilter; label: string }> = [
  { id: 'all', label: 'All' },
  { id: 'due', label: 'Due soon' },
  { id: 'unsynced', label: 'Unsynced' },
];

const GCAL_OPEN_URL = 'https://calendar.google.com/calendar/r';

let cachedBoardTasks: Task[] | undefined;
const EMPTY_TASKS: Task[] = [];

const KANBAN_DROP_ANIMATION: DropAnimation = {
  duration: 200,
  easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
  sideEffects: defaultDropAnimationSideEffects({
    styles: {
      active: {
        opacity: '0',
      },
    },
  }),
};

function isColumnId(value: string): value is TaskColumnId {
  return value === 'todo' || value === 'in_progress' || value === 'done';
}

export function applyDragMove(
  draft: Record<TaskColumnId, Task[]>,
  activeId: string,
  overId: string,
  targetColumn: TaskColumnId,
): Record<TaskColumnId, Task[]> {
  let sourceColumn: TaskColumnId | null = null;
  let sourceIndex = -1;
  for (const col of BOARD_COLUMNS) {
    const idx = draft[col.id].findIndex((t) => t.id === activeId);
    if (idx !== -1) {
      sourceColumn = col.id;
      sourceIndex = idx;
      break;
    }
  }
  if (!sourceColumn || sourceIndex === -1) return draft;
  if (sourceColumn === targetColumn && isColumnId(overId)) return draft;

  const movingTask = draft[sourceColumn][sourceIndex];
  const targetList = draft[targetColumn];

  let targetIndex = targetList.length;
  if (!isColumnId(overId)) {
    const overIdx = targetList.findIndex((t) => t.id === overId);
    if (overIdx !== -1) {
      targetIndex = overIdx;
    }
  }

  if (sourceColumn === targetColumn) {
    const clampedSame = Math.min(targetIndex, Math.max(0, targetList.length - 1));
    if (clampedSame === sourceIndex) return draft;
    const reordered = targetList.slice();
    const [removed] = reordered.splice(sourceIndex, 1);
    reordered.splice(clampedSame, 0, removed);
    return {
      ...draft,
      [sourceColumn]: reordered,
    };
  }

  const nextSource = draft[sourceColumn].filter((t) => t.id !== activeId);
  const nextTarget = targetList.slice();
  const clampedTarget = Math.max(0, Math.min(targetIndex, nextTarget.length));
  nextTarget.splice(clampedTarget, 0, { ...movingTask, columnId: targetColumn });

  return {
    ...draft,
    [sourceColumn]: nextSource,
    [targetColumn]: nextTarget,
  };
}

export function KanbanBoard() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const isMac = useIsMac();
  const { toast, undoToast } = useToast();
  const { openCommandPalette } = useWorkspaceOverlays();

  const [filter, setFilter] = useState<BoardFilter>(
    searchParams.get('filter') === 'due' ? 'due' : 'all',
  );
  const [quickAddColumn, setQuickAddColumn] = useState<TaskColumnId | null>(
    searchParams.get('new') === '1' ? 'todo' : null,
  );
  const [focusedTaskId, setFocusedTaskId] = useState<string | null>(null);
  const [pulsingTaskId, setPulsingTaskId] = useState<string | null>(null);
  const [inspectorTaskId, setInspectorTaskId] = useState<string | null>(null);
  const [inspectorFocusDue, setInspectorFocusDue] = useState(false);
  const [activeDragId, setActiveDragId] = useState<string | null>(null);
  const [overColumnId, setOverColumnId] = useState<TaskColumnId | null>(null);
  const [dragDraft, setDragDraft] = useState<Record<TaskColumnId, Task[]> | null>(null);
  const [overlayWidth, setOverlayWidth] = useState<number | null>(null);
  const [isDropping, setIsDropping] = useState(false);
  const [bannerDismissed, setBannerDismissed] = useState(false);
  const [movePickerOpen, setMovePickerOpen] = useState(false);

  const reconnectedHandledRef = useRef(false);
  const newParamHandledRef = useRef(false);
  const focusParamHandledRef = useRef<string | null>(null);
  const dragOriginColumnRef = useRef<TaskColumnId | null>(null);
  const pendingCommitRef = useRef<{
    targetColumn: TaskColumnId;
    sortOrders: Map<string, number>;
  } | null>(null);
  const dropTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const draftFallbackTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const allTasks = useLiveQuery(
    async () => {
      const rows = await db.tasks
        .filter((task) => task.deletedAt === null)
        .toArray();
      rows.sort((a, b) => a.sortOrder - b.sortOrder);
      cachedBoardTasks = rows;
      return rows;
    },
    [],
    cachedBoardTasks,
  );
  const tasksLoaded = allTasks !== undefined;
  const tasks = allTasks ?? EMPTY_TASKS;

  const calendarMeta = useLiveQuery(
    () => db._syncMeta.get('calendarStatus'),
    [],
    undefined,
  );

  const calendarStatus =
    typeof calendarMeta?.value === 'string' ? calendarMeta.value : null;

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(KeyboardSensor, {
      coordinateGetter: sortableKeyboardCoordinates,
    }),
  );

  const matchesBoardFilter = useCallback(
    (task: Task) => {
      if (filter === 'due') return isTaskDueSoonOrOverdue(task);
      if (filter === 'unsynced') {
        return task.dueAt !== null && task.gcalSyncStatus !== 'synced';
      }
      return true;
    },
    [filter],
  );

  const allTasksByColumn = useMemo(() => {
    const grouped: Record<TaskColumnId, Task[]> = {
      todo: [],
      in_progress: [],
      done: [],
    };
    for (const task of tasks) {
      grouped[task.columnId].push(task);
    }
    return grouped;
  }, [tasks]);

  const tasksByColumn = useMemo(() => {
    const source = dragDraft ?? allTasksByColumn;
    return {
      todo: source.todo.filter(matchesBoardFilter),
      in_progress: source.in_progress.filter(matchesBoardFilter),
      done: source.done.filter(matchesBoardFilter),
    };
  }, [dragDraft, allTasksByColumn, matchesBoardFilter]);

  // Clear optimistic dragDraft once Dexie live query confirms committed order.
  useEffect(() => {
    const pending = pendingCommitRef.current;
    if (!pending) return;

    const committed = [...pending.sortOrders.entries()].every(([id, sortOrder]) => {
      const row = tasks.find((task) => task.id === id);
      return (
        row !== undefined &&
        row.columnId === pending.targetColumn &&
        row.sortOrder === sortOrder
      );
    });

    if (committed) {
      pendingCommitRef.current = null;
      if (draftFallbackTimerRef.current) {
        clearTimeout(draftFallbackTimerRef.current);
        draftFallbackTimerRef.current = null;
      }
      queueMicrotask(() => {
        setDragDraft(null);
      });
    }
  }, [tasks]);

  useEffect(() => {
    return () => {
      if (dropTimerRef.current) clearTimeout(dropTimerRef.current);
      if (draftFallbackTimerRef.current) clearTimeout(draftFallbackTimerRef.current);
    };
  }, []);

  const taskMap = useMemo(
    () => new Map(tasks.map((task) => [task.id, task])),
    [tasks],
  );

  const activeDragTask = activeDragId
    ? (taskMap.get(activeDragId) ?? null)
    : null;
  const inspectorTask = inspectorTaskId
    ? (taskMap.get(inspectorTaskId) ?? null)
    : null;
  const focusedTask = focusedTaskId
    ? (taskMap.get(focusedTaskId) ?? null)
    : null;

  const showReconnectBanner =
    !bannerDismissed &&
    (calendarStatus === 'reconnect_needed' ||
      tasks.some((task) => task.gcalSyncStatus === 'reconnect_needed'));

  // Handle ?reconnected=1 replay once after OAuth redirect.
  useEffect(() => {
    if (searchParams.get('reconnected') !== '1') return;
    if (reconnectedHandledRef.current) return;
    reconnectedHandledRef.current = true;

    void replayCalendarTasks().then(({ syncedCount, failedCount }) => {
      if (failedCount === 0) {
        workspaceBus.emit('calendar:reconnect_needed', {
          needsReconnect: false,
        });
      }
      if (syncedCount > 0) {
        toast({
          message: `Google Calendar reconnected. Synced ${syncedCount} ${syncedCount === 1 ? 'task' : 'tasks'}.`,
          tone: 'success',
          durationMs: 4500,
        });
      } else if (failedCount === 0) {
        toast({
          message: 'Google Calendar reconnected.',
          tone: 'success',
          durationMs: 3500,
        });
      }
      router.replace('/board', { scroll: false });
    });
  }, [searchParams, toast, router]);

  // Handle ?new=1
  useEffect(() => {
    if (searchParams.get('new') !== '1') return;
    if (newParamHandledRef.current) return;
    newParamHandledRef.current = true;
    router.replace('/board', { scroll: false });
  }, [searchParams, router]);

  // Handle ?focus=<taskId>
  useEffect(() => {
    const focusId = searchParams.get('focus');
    if (!focusId || focusParamHandledRef.current === focusId) return;
    const match = tasks.find((task) => task.id === focusId);
    if (!match) return;
    focusParamHandledRef.current = focusId;

    const timer = setTimeout(() => {
      setFocusedTaskId(focusId);
      setPulsingTaskId(focusId);
      setInspectorTaskId(focusId);
      setInspectorFocusDue(false);
      document
        .getElementById(`task-card-${focusId}`)
        ?.scrollIntoView({ block: 'center', behavior: 'smooth' });
    }, 0);

    const pulseTimer = setTimeout(() => {
      setPulsingTaskId((prev) => (prev === focusId ? null : prev));
    }, 1500);

    return () => {
      clearTimeout(timer);
      clearTimeout(pulseTimer);
    };
  }, [searchParams, tasks]);

  const handleOpenGoogleCalendar = useCallback(() => {
    window.open(GCAL_OPEN_URL, '_blank', 'noopener,noreferrer');
  }, []);

  const handlePushCalendar = useCallback(
    async (task: Task) => {
      if (task.dueAt === null) {
        setInspectorTaskId(task.id);
        setInspectorFocusDue(true);
        return;
      }

      const attemptPush = async (target: Task): Promise<void> => {
        const updated = await mutateLocal('tasks', target.id, (prev, now) => {
          const base = prev ?? target;
          return {
            ...base,
            syncToCalendar: true,
            gcalSyncStatus: 'pending',
            gcalLastError: null,
            updatedAt: now,
          };
        });

        const result = await syncTaskWithCalendar(updated, 'upsert');
        if (!result.ok && result.status === 'error') {
          toast({
            message:
              'Could not reach Google Calendar. Saved locally; retry when online.',
            tone: 'warn',
            durationMs: 5000,
            actionLabel: 'Retry',
            onAction: () => void attemptPush(updated),
          });
        } else if (!result.ok && result.status === 'reconnect_needed') {
          setBannerDismissed(false);
          workspaceBus.emit('calendar:reconnect_needed', {
            needsReconnect: true,
          });
        }
      };

      await attemptPush(task);
    },
    [toast],
  );

  const handleOpenDetails = useCallback(
    (task: Task, focusDueDate = false) => {
      setFocusedTaskId(task.id);
      setInspectorTaskId(task.id);
      setInspectorFocusDue(focusDueDate);
      setMovePickerOpen(false);
    },
    [],
  );

  const handleCommitQuickAdd = useCallback(
    (columnId: TaskColumnId, title: string) => {
      const colTasks = allTasksByColumn[columnId];
      const maxSort = colTasks.reduce(
        (max, item) => Math.max(max, item.sortOrder),
        0,
      );
      const id = crypto.randomUUID();
      void mutateLocal('tasks', id, (_prev, now) => ({
        id,
        createdAt: now,
        updatedAt: now,
        deletedAt: null,
        title,
        description: null,
        columnId,
        sortOrder: maxSort + SORT_ORDER_GAP,
        priority: 'medium',
        tags: [],
        dueAt: null,
        isAllDay: true,
        syncToCalendar: true,
        gcalEventId: null,
        gcalSyncStatus: 'none',
        gcalLastError: null,
        completedAt: columnId === 'done' ? now : null,
      }));
      workspaceBus.emit('task:created', { taskId: id, title });
      if (columnId === 'done') {
        workspaceBus.emit('task:completed', { taskId: id, title });
      }
    },
    [allTasksByColumn],
  );

  const handleMoveTask = useCallback(
    async (task: Task, targetColumn: TaskColumnId) => {
      if (task.columnId === targetColumn) return;
      const targetTasks = allTasksByColumn[targetColumn];
      const maxSort = targetTasks.reduce(
        (max, item) => Math.max(max, item.sortOrder),
        0,
      );
      const shouldSync = task.dueAt !== null && task.syncToCalendar;

      const updated = await mutateLocal('tasks', task.id, (prev, now) => {
        const base = prev ?? task;
        return {
          ...base,
          columnId: targetColumn,
          sortOrder: maxSort + SORT_ORDER_GAP,
          completedAt: targetColumn === 'done' ? now : null,
          gcalSyncStatus: shouldSync ? 'pending' : base.gcalSyncStatus,
          updatedAt: now,
        };
      });

      if (targetColumn === 'done') {
        workspaceBus.emit('task:completed', {
          taskId: updated.id,
          title: updated.title,
        });
      }

      invalidateRevealGridCache();

      if (shouldSync) {
        const result = await syncTaskWithCalendar(updated, 'upsert');
        if (!result.ok && result.status === 'reconnect_needed') {
          setBannerDismissed(false);
          workspaceBus.emit('calendar:reconnect_needed', {
            needsReconnect: true,
          });
        }
      }
    },
    [allTasksByColumn],
  );

  const handleUpdateTask = useCallback(
    async (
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
    ) => {
      const updated = await mutateLocal('tasks', task.id, (prev, now) => {
        const base = prev ?? task;
        const nextColumn = patch.columnId ?? base.columnId;
        const nextDue = patch.dueAt !== undefined ? patch.dueAt : base.dueAt;
        const nextSyncFlag = patch.syncToCalendar ?? base.syncToCalendar;
        const willSync =
          Boolean(options?.syncCalendar) && nextDue !== null && nextSyncFlag;

        return {
          ...base,
          ...patch,
          completedAt:
            nextColumn === 'done'
              ? (base.completedAt ?? now)
              : patch.columnId
                ? null
                : base.completedAt,
          gcalSyncStatus: willSync
            ? 'pending'
            : nextDue === null
              ? 'none'
              : base.gcalSyncStatus,
          updatedAt: now,
        };
      });

      if (task.columnId !== 'done' && updated.columnId === 'done') {
        workspaceBus.emit('task:completed', {
          taskId: updated.id,
          title: updated.title,
        });
      }

      if (options?.unsyncCalendar && task.gcalEventId) {
        await syncTaskWithCalendar(
          { ...updated, gcalEventId: task.gcalEventId },
          'delete',
        );
      } else if (
        options?.syncCalendar &&
        updated.dueAt !== null &&
        updated.syncToCalendar
      ) {
        const result = await syncTaskWithCalendar(updated, 'upsert');
        if (!result.ok && result.status === 'reconnect_needed') {
          setBannerDismissed(false);
        } else if (!result.ok && result.status === 'error') {
          toast({
            message:
              'Could not reach Google Calendar. Saved locally; retry when online.',
            tone: 'warn',
            durationMs: 5000,
            actionLabel: 'Retry',
            onAction: () => void handlePushCalendar(updated),
          });
        }
      }
    },
    [toast, handlePushCalendar],
  );

  const handleDuplicateTask = useCallback(
    (task: Task) => {
      const colTasks = allTasksByColumn[task.columnId];
      const maxSort = colTasks.reduce(
        (max, item) => Math.max(max, item.sortOrder),
        0,
      );
      const id = crypto.randomUUID();
      void mutateLocal('tasks', id, (_prev, now) => ({
        ...task,
        id,
        title: `${task.title} (copy)`,
        sortOrder: maxSort + SORT_ORDER_GAP,
        gcalEventId: null,
        gcalSyncStatus: 'none',
        gcalLastError: null,
        createdAt: now,
        updatedAt: now,
        deletedAt: null,
      }));
    },
    [allTasksByColumn],
  );

  const handleDeleteTask = useCallback(
    (task: Task) => {
      const hadCalendarEvent = Boolean(task.gcalEventId);
      if (inspectorTaskId === task.id) {
        setInspectorTaskId(null);
      }
      if (focusedTaskId === task.id) {
        setFocusedTaskId(null);
      }

      void softDeleteLocal('tasks', task.id);
      if (hadCalendarEvent) {
        void syncTaskWithCalendar(task, 'delete');
      }

      undoToast(`Removed "${task.title}".`, () => {
        void restoreLocal('tasks', task.id).then((restored) => {
          if (restored && restored.dueAt !== null && restored.syncToCalendar) {
            void syncTaskWithCalendar(restored, 'upsert');
          }
        });
      });
    },
    [inspectorTaskId, focusedTaskId, undoToast],
  );

  const handleSortColumn = useCallback(
    (columnId: TaskColumnId, mode: ColumnSortMode) => {
      const updates = buildSortColumnUpdates(allTasksByColumn[columnId], mode);
      if (updates.length === 0) return;
      const batchItems: AnyBatchMutationItem[] = updates.map((update) => ({
        entity: 'tasks',
        id: update.id,
        op: 'upsert',
        updater: (prev, now) => {
          if (!prev) {
            throw new Error(`Task ${update.id} missing during sort`);
          }
          return { ...prev, sortOrder: update.sortOrder, updatedAt: now };
        },
      }));
      void mutateLocalBatch(batchItems);
    },
    [allTasksByColumn],
  );

  const handleSyncDatedInColumn = useCallback(
    async (columnId: TaskColumnId) => {
      const datedUnsynced = allTasksByColumn[columnId].filter(
        (task) => task.dueAt !== null && task.gcalSyncStatus !== 'synced',
      );
      if (datedUnsynced.length === 0) {
        toast({
          message: 'All dated tasks in this column are synced.',
          durationMs: 3000,
        });
        return;
      }

      let synced = 0;
      for (const task of datedUnsynced) {
        const result = await syncTaskWithCalendar(
          { ...task, syncToCalendar: true },
          'upsert',
        );
        if (result.ok && result.status === 'synced') synced += 1;
        if (!result.ok && result.status === 'reconnect_needed') {
          setBannerDismissed(false);
          return;
        }
      }

      toast({
        message: `Synced ${synced} ${synced === 1 ? 'task' : 'tasks'} to Google Calendar.`,
        tone: synced > 0 ? 'success' : 'warn',
        durationMs: 3500,
      });
    },
    [allTasksByColumn, toast],
  );

  const handleClearDone = useCallback(() => {
    const doneTasks = allTasksByColumn.done.slice();
    if (doneTasks.length === 0) return;

    for (const task of doneTasks) {
      void softDeleteLocal('tasks', task.id);
      if (task.gcalEventId) {
        void syncTaskWithCalendar(task, 'delete');
      }
    }

    if (inspectorTaskId && doneTasks.some((t) => t.id === inspectorTaskId)) {
      setInspectorTaskId(null);
    }

    undoToast(
      `Archived ${doneTasks.length} completed ${doneTasks.length === 1 ? 'task' : 'tasks'}.`,
      () => {
        for (const task of doneTasks) {
          void restoreLocal('tasks', task.id).then((restored) => {
            if (restored && restored.dueAt !== null && restored.syncToCalendar) {
              void syncTaskWithCalendar(restored, 'upsert');
            }
          });
        }
      },
    );
  }, [allTasksByColumn.done, inspectorTaskId, undoToast]);

  // Board-level keyboard shortcuts (§9.2)
  useHotkey('n', () => setQuickAddColumn('todo'));
  useHotkey('alt+n', () => setQuickAddColumn('todo'), { allowInInput: true });

  useHotkey(
    'm',
    () => {
      if (!focusedTask) return;
      setMovePickerOpen((prev) => !prev);
    },
    { enabled: Boolean(focusedTask) },
  );

  useHotkey(
    'd',
    () => {
      if (!focusedTask) return;
      handleOpenDetails(focusedTask, true);
    },
    { enabled: Boolean(focusedTask) },
  );

  useHotkey(
    'delete',
    () => {
      if (!focusedTask) return;
      handleDeleteTask(focusedTask);
    },
    { enabled: Boolean(focusedTask) },
  );

  useHotkey(
    'backspace',
    () => {
      if (!focusedTask) return;
      handleDeleteTask(focusedTask);
    },
    { enabled: Boolean(focusedTask) },
  );

  useHotkey(
    'escape',
    () => {
      if (movePickerOpen) {
        setMovePickerOpen(false);
        return;
      }
      if (inspectorTaskId) {
        setInspectorTaskId(null);
        return;
      }
      if (quickAddColumn) {
        setQuickAddColumn(null);
      }
    },
    {
      enabled: Boolean(movePickerOpen || inspectorTaskId || quickAddColumn),
      allowInInput: true,
    },
  );

  const resolveColumnIdFromOver = useCallback(
    (overId: string, draft?: Record<TaskColumnId, Task[]> | null): TaskColumnId | null => {
      if (isColumnId(overId)) return overId;
      if (draft) {
        for (const col of BOARD_COLUMNS) {
          if (draft[col.id].some((task) => task.id === overId)) {
            return col.id;
          }
        }
      }
      const overTask = taskMap.get(overId);
      return overTask ? overTask.columnId : null;
    },
    [taskMap],
  );

  const handleDragStart = useCallback(
    (event: DragStartEvent) => {
      const id = String(event.active.id);
      const task = taskMap.get(id);
      if (dropTimerRef.current) {
        clearTimeout(dropTimerRef.current);
        dropTimerRef.current = null;
      }
      if (draftFallbackTimerRef.current) {
        clearTimeout(draftFallbackTimerRef.current);
        draftFallbackTimerRef.current = null;
      }
      pendingCommitRef.current = null;
      setIsDropping(false);
      setActiveDragId(id);
      setFocusedTaskId(id);
      setOverColumnId(task ? task.columnId : null);
      dragOriginColumnRef.current = task ? task.columnId : null;
      setOverlayWidth(event.active.rect.current.initial?.width ?? null);
      setDragDraft({
        todo: allTasksByColumn.todo.slice(),
        in_progress: allTasksByColumn.in_progress.slice(),
        done: allTasksByColumn.done.slice(),
      });
    },
    [taskMap, allTasksByColumn],
  );

  const handleDragOver = useCallback(
    (event: DragOverEvent) => {
      const over = event.over;
      if (!over) {
        setOverColumnId(null);
        return;
      }
      const activeId = String(event.active.id);
      const overId = String(over.id);
      const targetColumn = resolveColumnIdFromOver(overId, dragDraft);
      setOverColumnId(targetColumn);
      if (!targetColumn) return;

      setDragDraft((prev) => {
        if (!prev) return prev;
        const resolved = resolveColumnIdFromOver(overId, prev);
        if (!resolved) return prev;
        return applyDragMove(prev, activeId, overId, resolved);
      });
    },
    [resolveColumnIdFromOver, dragDraft],
  );

  const handleDragEnd = useCallback(
    async (event: DragEndEvent) => {
      const { active, over } = event;
      setActiveDragId(null);
      setOverColumnId(null);
      setIsDropping(true);

      if (dropTimerRef.current) clearTimeout(dropTimerRef.current);
      dropTimerRef.current = setTimeout(() => {
        setIsDropping(false);
        setOverlayWidth(null);
        dropTimerRef.current = null;
      }, 220);

      const originColumn = dragOriginColumnRef.current;
      dragOriginColumnRef.current = null;

      if (!over) {
        pendingCommitRef.current = null;
        setDragDraft(null);
        invalidateRevealGridCache();
        return;
      }

      const movedId = String(active.id);
      const overId = String(over.id);
      const movedTask = taskMap.get(movedId);
      if (!movedTask) {
        pendingCommitRef.current = null;
        setDragDraft(null);
        invalidateRevealGridCache();
        return;
      }

      const baseDraft = dragDraft ?? allTasksByColumn;
      const targetColumn = resolveColumnIdFromOver(overId, baseDraft);
      if (!targetColumn) {
        pendingCommitRef.current = null;
        setDragDraft(null);
        invalidateRevealGridCache();
        return;
      }

      const finalDraft = applyDragMove(baseDraft, movedId, overId, targetColumn);
      if (finalDraft !== baseDraft) {
        setDragDraft(finalDraft);
      }

      const targetColTasks = finalDraft[targetColumn];
      const insertIndex = Math.max(
        0,
        targetColTasks.findIndex((item) => item.id === movedId),
      );
      const updates = computeColumnInsertUpdates(
        targetColTasks,
        movedId,
        insertIndex,
      );
      const columnChanged =
        originColumn !== null
          ? originColumn !== targetColumn
          : movedTask.columnId !== targetColumn;
      const shouldSync =
        columnChanged && movedTask.dueAt !== null && movedTask.syncToCalendar;

      pendingCommitRef.current = {
        targetColumn,
        sortOrders: new Map(updates.map((u) => [u.id, u.sortOrder])),
      };

      const batchItems: AnyBatchMutationItem[] = updates.map((update) => ({
        entity: 'tasks',
        id: update.id,
        op: 'upsert',
        updater: (prev, now) => {
          if (!prev) {
            throw new Error(`Task ${update.id} missing during drop`);
          }
          if (update.id === movedId) {
            return {
              ...prev,
              columnId: targetColumn,
              sortOrder: update.sortOrder,
              completedAt:
                targetColumn === 'done'
                  ? (prev.completedAt ?? now)
                  : columnChanged
                    ? null
                    : prev.completedAt,
              gcalSyncStatus: shouldSync ? 'pending' : prev.gcalSyncStatus,
              updatedAt: now,
            };
          }
          return {
            ...prev,
            sortOrder: update.sortOrder,
            updatedAt: now,
          };
        },
      }));

      const savedList = (await mutateLocalBatch(batchItems)) as Task[];
      const latestMoved =
        savedList.find((item) => item.id === movedId) ?? movedTask;

      // Fallback clear so dragDraft can never stay stuck if live query already settled.
      if (draftFallbackTimerRef.current) {
        clearTimeout(draftFallbackTimerRef.current);
      }
      draftFallbackTimerRef.current = setTimeout(() => {
        pendingCommitRef.current = null;
        setDragDraft(null);
        draftFallbackTimerRef.current = null;
      }, 150);

      if (columnChanged && targetColumn === 'done') {
        workspaceBus.emit('task:completed', {
          taskId: latestMoved.id,
          title: latestMoved.title,
        });
      }

      invalidateRevealGridCache();

      if (shouldSync) {
        const result = await syncTaskWithCalendar(latestMoved, 'upsert');
        if (!result.ok && result.status === 'reconnect_needed') {
          setBannerDismissed(false);
          workspaceBus.emit('calendar:reconnect_needed', {
            needsReconnect: true,
          });
        }
      }
    },
    [taskMap, dragDraft, allTasksByColumn, resolveColumnIdFromOver],
  );

  const canvasMenuEntries: ContextMenuEntry[] = useMemo(
    () => [
      {
        kind: 'item',
        id: 'new-task',
        label: 'New task',
        icon: Plus,
        shortcut: 'N',
        onSelect: () => setQuickAddColumn('todo'),
      },
      {
        kind: 'item',
        id: 'open-palette',
        label: 'Open command palette',
        icon: Search,
        shortcut: formatShortcut('mod+k', isMac),
        onSelect: openCommandPalette,
      },
      {
        kind: 'item',
        id: 'open-mochi',
        label: 'Open Mochi chat',
        icon: MessageSquare,
        shortcut: formatShortcut('mod+j', isMac),
        onSelect: () => {
          workspaceBus.emit('mochi:toggle-chat', {
            open: true,
            source: 'context-menu',
          });
        },
      },
      { kind: 'separator', id: 'sep-board-1' },
      {
        kind: 'item',
        id: 'drop-treat',
        label: 'Drop treat for Mochi',
        icon: Fish,
        onSelect: () => {
          workspaceBus.emit('mochi:feed-treat', { source: 'canvas-menu' });
        },
      },
      {
        kind: 'item',
        id: 'settings',
        label: 'Desk settings',
        icon: Settings,
        shortcut: formatShortcut('mod+,', isMac),
        onSelect: () => router.push('/settings'),
      },
    ],
    [isMac, openCommandPalette, router],
  );

  return (
    <AppContextMenu
      ignoreEditableAndProse
      entries={canvasMenuEntries}
      className="min-h-[calc(100dvh-var(--utility-height)-var(--ledge-height)-24px)]"
    >
      <div className="mx-auto w-full max-w-[1040px] space-y-4">
        {/* Header Row */}
        <header className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-baseline gap-3">
            <h1 className="font-pixel text-[20px] leading-[1.2] font-normal tracking-[0.02em] text-[var(--ink-primary)]">
              Study board
            </h1>
            {tasksLoaded ? (
              <span className="tnum font-mono text-[11.5px] text-[var(--ink-muted)]">
                {tasks.length} {tasks.length === 1 ? 'task' : 'tasks'}
              </span>
            ) : null}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div
              role="group"
              aria-label="Filter board tasks"
              className="flex items-center gap-1 rounded-[7px] border border-[var(--border-subtle)] bg-[var(--bg-inset)] p-0.5"
            >
              {FILTER_PILLS.map((pill) => {
                const active = filter === pill.id;
                return (
                  <button
                    key={pill.id}
                    type="button"
                    aria-pressed={active}
                    onClick={() => setFilter(pill.id)}
                    className={`h-6 cursor-pointer rounded-[5px] px-2.5 text-[12px] font-medium transition-colors duration-150 active:scale-[0.97] ${
                      active
                        ? 'bg-[var(--bg-surface)] text-[var(--ink-primary)]'
                        : 'text-[var(--ink-muted)] hover:text-[var(--ink-secondary)]'
                    }`}
                  >
                    {pill.label}
                  </button>
                );
              })}
            </div>

            <button
              type="button"
              onClick={() => setQuickAddColumn('todo')}
              className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-[7px] bg-[var(--accent-lamp)] px-3 text-[13px] font-semibold text-[var(--ink-on-lamp)] transition-colors duration-150 hover:bg-[var(--accent-lamp-hover)] active:scale-[0.97]"
            >
              <Plus size={15} strokeWidth={2} aria-hidden="true" />
              <span>Add task</span>
            </button>
          </div>
        </header>

        {/* Conditional Google Calendar Reconnect Banner */}
        {showReconnectBanner ? (
          <CalendarReconnectBanner
            onDismiss={() => setBannerDismissed(true)}
          />
        ) : null}

        {/* Keyboard Move Picker Bar (when pressing M on focused task) */}
        {movePickerOpen && focusedTask ? (
          <div
            role="group"
            aria-label="Move focused task"
            className="flex flex-wrap items-center gap-2 rounded-[8px] border border-[var(--border-warm)] bg-[var(--bg-elevated)] px-3 py-2 text-[12.5px]"
          >
            <span className="truncate text-[var(--ink-secondary)]">
              Move &ldquo;{focusedTask.title}&rdquo; to:
            </span>
            {BOARD_COLUMNS.map((col) => (
              <button
                key={col.id}
                type="button"
                onClick={() => {
                  void handleMoveTask(focusedTask, col.id);
                  setMovePickerOpen(false);
                }}
                className={`h-6 cursor-pointer rounded-[5px] px-2 font-medium transition-colors duration-150 active:scale-[0.97] ${
                  focusedTask.columnId === col.id
                    ? 'bg-[var(--accent-lamp-soft)] text-[var(--accent-lamp)]'
                    : 'bg-[var(--bg-surface)] text-[var(--ink-primary)] hover:border-[var(--border-warm)]'
                }`}
              >
                {col.titleCase}
              </button>
            ))}
          </div>
        ) : null}

        {/* 3-Column Kanban Grid */}
        <DndContext
          sensors={sensors}
          collisionDetection={closestCorners}
          onDragStart={handleDragStart}
          onDragOver={handleDragOver}
          onDragEnd={(event) => void handleDragEnd(event)}
          onDragCancel={() => {
            pendingCommitRef.current = null;
            dragOriginColumnRef.current = null;
            setDragDraft(null);
            setActiveDragId(null);
            setOverColumnId(null);
            setOverlayWidth(null);
            invalidateRevealGridCache();
          }}
        >
          <div
            data-lenis-prevent
            data-board-sorting={activeDragId ? 'true' : undefined}
            data-board-dropping={isDropping ? 'true' : undefined}
            className="flex snap-x snap-mandatory gap-4 overflow-x-auto pb-2 lg:grid lg:grid-cols-3 lg:overflow-x-visible"
          >
            {BOARD_COLUMNS.map((col) => (
              <KanbanColumn
                key={col.id}
                columnId={col.id}
                label={col.label}
                tasks={tasksByColumn[col.id]}
                isLoaded={tasksLoaded}
                isDropTarget={overColumnId === col.id && activeDragId !== null}
                isBoardDragging={activeDragId !== null}
                isQuickAddOpen={quickAddColumn === col.id}
                focusedTaskId={focusedTaskId}
                pulsingTaskId={pulsingTaskId}
                onOpenQuickAdd={(targetCol) => setQuickAddColumn(targetCol)}
                onCloseQuickAdd={() => setQuickAddColumn(null)}
                onCommitQuickAdd={handleCommitQuickAdd}
                onSortColumn={handleSortColumn}
                onSyncDatedInColumn={(targetCol) =>
                  void handleSyncDatedInColumn(targetCol)
                }
                onClearDone={handleClearDone}
                onFocusTask={(id) => setFocusedTaskId(id)}
                onOpenDetails={handleOpenDetails}
                onMoveTask={(task, targetCol) =>
                  void handleMoveTask(task, targetCol)
                }
                onPushCalendar={(task) => void handlePushCalendar(task)}
                onOpenGoogleCalendar={handleOpenGoogleCalendar}
                onDuplicateTask={handleDuplicateTask}
                onDeleteTask={handleDeleteTask}
              />
            ))}
          </div>

          <DragOverlay dropAnimation={KANBAN_DROP_ANIMATION}>
            {activeDragTask ? (
              <TaskCardOverlay task={activeDragTask} width={overlayWidth} />
            ) : null}
          </DragOverlay>
        </DndContext>
      </div>

      {/* Non-blocking right-anchored Task Inspector Drawer */}
      <TaskInspector
        key={inspectorTask?.id ?? 'none'}
        task={inspectorTask}
        focusDueDate={inspectorFocusDue}
        onClose={() => setInspectorTaskId(null)}
        onUpdate={(task, patch, options) =>
          void handleUpdateTask(task, patch, options)
        }
        onPushCalendar={(task) => void handlePushCalendar(task)}
        onOpenGoogleCalendar={handleOpenGoogleCalendar}
        onDelete={handleDeleteTask}
      />
    </AppContextMenu>
  );
}
